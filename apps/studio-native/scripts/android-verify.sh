#!/usr/bin/env bash
set -euo pipefail
native_root="$(cd "$(dirname "$0")/.." && pwd)"
evidence="$native_root/evidence/android"
mkdir -p "$evidence"
cd "$native_root/android"
# Phases: all (default) builds then tests on the device; build only builds; device only
# tests prebuilt APKs. CI builds before the emulator boots so Gradle never shares the
# runner's CPUs with a booting emulator. device and all write verification.json so a
# receipt failure cannot be mistaken for an earlier build PASS. build alone does not
# write that file: the later device phase creates it once.
mode="${1:-all}"
case "$mode" in
  all|build|device) ;;
  *) echo "Unknown phase: $mode (expected all, build or device)." >&2; exit 2 ;;
esac

receipt_phase=build
build=NOT_RUN
readiness=NOT_RUN
instrumentation=NOT_RUN
artifacts=NOT_RUN
device_verified=0
write_receipt=0
if [[ "$mode" != build ]]; then
  write_receipt=1
fi

finish() {
  status=$?
  trap - EXIT
  if [[ "$status" != 0 && "$device_verified" == 1 ]]; then
    # These files were captured by Espresso before ActivityScenario teardown.
    # Keep the original failure even if pulling diagnostics also fails.
    adb -s "$ANDROID_SERIAL" pull /sdcard/Android/data/ai.hypeproof.studio.mobile.preview/files/evidence/failures "$evidence/before-teardown" > "$evidence/before-teardown-pull.log" 2>&1 || true
    # Espresso's own view-op-error files are written outside the app's evidence folder.
    adb -s "$ANDROID_SERIAL" pull /sdcard/Android/media/ai.hypeproof.studio.mobile.preview/additionalTestOutputDir "$evidence/espresso-output" > "$evidence/espresso-output-pull.log" 2>&1 || true
    adb -s "$ANDROID_SERIAL" shell dumpsys window > "$evidence/failure-window.txt" 2>&1 || true
    adb -s "$ANDROID_SERIAL" shell dumpsys power > "$evidence/failure-power.txt" 2>&1 || true
    adb -s "$ANDROID_SERIAL" exec-out screencap -p > "$evidence/failure-screen.png" 2>/dev/null || true
    python3 "$native_root/scripts/android-environment.py" --window "$evidence/failure-window.txt" --power "$evidence/failure-power.txt" --output "$evidence/failure-environment.json" || true
  fi
  if [[ "$write_receipt" == 1 ]]; then
    # Exclusive create: a second run must not overwrite a failed receipt.
    # A failed receipt write after a zero exit is itself a failure.
    python3 - "$evidence/verification.json" "$status" "$receipt_phase" "$build" "$readiness" "$instrumentation" "$artifacts" <<'PY' || { if [[ "$status" == 0 ]]; then status=2; fi; }
import json,sys
path,status,phase,*states=sys.argv[1:]
phases=dict(zip(('build','readiness','instrumentation','artifacts'),states))
if int(status): phases[phase]='FAIL'
with open(path,'x') as stream:
    json.dump({'schema':'hps-android-verification/1','exit_code':int(status),'phases':phases},stream,indent=2)
    stream.write('\n')
PY
  fi
  exit "$status"
}
if [[ "$write_receipt" == 1 ]]; then
  trap finish EXIT
  trap 'exit 143' TERM
  trap 'exit 130' INT
fi

if [[ "$mode" != device ]]; then
  gradle --no-daemon --max-workers=2 --console=plain :app:testDebugUnitTest :app:assembleDebug :app:lintDebug :app:assembleDebugAndroidTest > "$evidence/build.log" 2>&1
  build=PASS
fi
if [[ "$mode" == build ]]; then
  echo "Android build and unit tests passed; evidence: $evidence/build.log"
  exit 0
fi
if [[ "$mode" == device ]]; then
  # Never test APKs whose build evidence is missing.
  if [[ ! -f "$evidence/build.log" ]]; then
    echo "Prebuilt input missing: $evidence/build.log. Run android-verify.sh build first." >&2
    exit 2
  fi
  for required in app/build/outputs/apk/debug/app-debug.apk app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk; do
    if [[ ! -s "$required" ]]; then
      echo "Prebuilt input missing: $required. Run android-verify.sh build first." >&2
      exit 2
    fi
  done
  build=PASS
fi
receipt_phase=readiness
if [[ -z "${ANDROID_SERIAL:-}" || "$ANDROID_SERIAL" != emulator-* ]]; then
  echo 'Android UI tests require ANDROID_SERIAL pointing to a disposable emulator.' >&2
  exit 2
fi
if [[ "$(adb -s "$ANDROID_SERIAL" shell getprop ro.kernel.qemu | tr -d '\r')" != 1 ]]; then
  echo 'Refusing to replace records on a physical device.' >&2
  exit 2
fi
device_verified=1
# Gradle may leave a freshly booted emulator asleep or behind its keyguard.
# Only the disposable emulator verified above may be prepared this way.
adb -s "$ANDROID_SERIAL" shell input keyevent KEYCODE_WAKEUP
adb -s "$ANDROID_SERIAL" shell wm dismiss-keyguard
adb -s "$ANDROID_SERIAL" shell settings put system screen_off_timeout 1800000
{
  git -C "$native_root" rev-parse HEAD
  git -C "$native_root" diff --name-only
  hostname
  adb -s "$ANDROID_SERIAL" shell getprop ro.build.version.release
  adb -s "$ANDROID_SERIAL" shell getprop ro.build.fingerprint
  sha256sum app/build/outputs/apk/debug/app-debug.apk
} > "$evidence/identity.txt"
adb -s "$ANDROID_SERIAL" install -r app/build/outputs/apk/debug/app-debug.apk > "$evidence/install.log"
adb -s "$ANDROID_SERIAL" install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk >> "$evidence/install.log"
# Observe readiness after installs and before instrumentation. A booted emulator
# can still have a foreign ANR dialog stealing focus. Preserve each observation;
# never dismiss a dialog, retry a failed test, or turn a failed run into PASS.
ready=0
for attempt in 1 2 3 4 5 6; do
  adb -s "$ANDROID_SERIAL" shell dumpsys window > "$evidence/readiness-$attempt-window.txt"
  adb -s "$ANDROID_SERIAL" shell dumpsys power > "$evidence/readiness-$attempt-power.txt"
  if python3 "$native_root/scripts/android-environment.py" --window "$evidence/readiness-$attempt-window.txt" --power "$evidence/readiness-$attempt-power.txt" --output "$evidence/readiness-$attempt.json"; then
    ready=1
    break
  fi
  if [[ "$attempt" != 6 ]]; then sleep 2; fi
done
if [[ "$ready" != 1 ]]; then
  echo 'Disposable emulator is not ready; instrumentation was not started. Inspect the retained readiness and failure evidence.' >&2
  exit 2
fi
readiness=PASS
receipt_phase=instrumentation
# The guarded expansion keeps an empty array valid under set -u on bash 3.2 (macOS).
instrumentation_args=()
if [[ -n "${HPS_ANDROID_FAILURE_PROBE:-}" ]]; then
  if [[ "$HPS_ANDROID_FAILURE_PROBE" != before-teardown ]]; then
    echo 'Unknown Android failure evidence probe.' >&2
    exit 2
  fi
  instrumentation_args=(-e class ai.hypeproof.studio.StudioJourneyTest#reflectionIsOptionalPersistentAndExcludedFromAIContext -e hpsFailureProbe before-teardown)
fi
instrumentation_args=(-e class ai.hypeproof.studio.DialogFocusTest,ai.hypeproof.studio.ConversationHistoryTest#latestPressDuringAGlideStaysAtTheLatestMessage,ai.hypeproof.studio.ConversationHistoryTest#measureGlidePresses,ai.hypeproof.studio.ConversationHistoryTest#measurePressAroundARead,ai.hypeproof.studio.StudioJourneyTest#failedReflectionSaveKeepsVisibleAndExportableTextUntilNextSave)
adb -s "$ANDROID_SERIAL" shell am instrument -w -r ${instrumentation_args[@]+"${instrumentation_args[@]}"} ai.hypeproof.studio.mobile.preview.test/androidx.test.runner.AndroidJUnitRunner > "$evidence/native-ui.log" 2>&1
python3 - "$evidence/native-ui.log" <<'PY'
import re,sys
log=open(sys.argv[1]).read()
result=re.search(r'OK \((\d+) tests?\)',log)
if not result or int(result.group(1))==0 or re.search(r'INSTRUMENTATION_STATUS_CODE: -\d+',log):
    print(log[-12000:]);sys.exit('Native Android tests did not all execute successfully')
print(result.group(0))
PY
instrumentation=PASS
receipt_phase=artifacts
adb -s "$ANDROID_SERIAL" pull /sdcard/Android/data/ai.hypeproof.studio.mobile.preview/files/evidence "$evidence/screenshots"
artifacts=PASS
echo "Android native checks passed; evidence: $evidence"
