#!/usr/bin/env python3
"""Read-only Android emulator readiness; never dismiss dialogs or pass a failed test."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import struct


def inspect(window: str, power: str) -> dict:
    focus = re.search(r"^\s*mCurrentFocus=(.+)$", window, re.MULTILINE)
    focus = focus.group(1).strip() if focus else None
    result = {"schema": "hps-android-environment/1", "status": "not_ready", "reason": "unobserved_state", "focus": focus}
    if focus and "Application Not Responding:" in focus:
        # Diagnose the actual foreground owner, not every background log mention.
        package = focus.split("Application Not Responding:", 1)[1].rstrip("}").strip()
        result["reason"] = "studio_anr" if package in ("ai.hypeproof.studio.mobile", "ai.hypeproof.studio.mobile.preview") else "foreign_anr"
        return result
    awake = re.search(r"^\s*mWakefulness=(\w+)\s*$", power, re.MULTILINE)
    locked = re.search(r"^\s*isKeyguardShowing=(true|false)\s*$", window, re.MULTILINE)
    if not awake or not locked or not focus or not re.fullmatch(r"Window\{[^\r\n]{1,1024}\}", focus):
        return result
    if awake.group(1) != "Awake":
        result["reason"] = "display_not_awake"
    elif locked.group(1) != "false":
        result["reason"] = "keyguard_showing"
    elif "Application Error:" in focus:
        result["reason"] = "foreground_error_dialog"
    else:
        result.update(status="ready", reason="awake_unlocked_focus_observed")
    return result


FOCUS_LOST = "device focus lost (device state, not a product result)"
# AndroidJUnitRunner per-test result codes: -1 error, -2 failure. -3 (ignored) and
# -4 (assumption failure) are not failures.
FAILED_CODES = (-1, -2)


def instrumentation_results(log: str, stack_lines=None, tick=None) -> list:
    """Finished tests from `am instrument -r` output, in run order, with their stack.

    A stack is collected as a list of lines and joined once, so a long stack costs
    linear time. `stack_lines` keeps at most that many lines of each stack. `tick` is
    called every 4096 lines; the failure summary passes one that raises at its budget.
    """
    results, status, stack, key = [], {}, [], None
    for number, line in enumerate(log.splitlines()):
        if tick and not number % 4096:
            tick()
        field = re.match(r"INSTRUMENTATION_STATUS: (\w+)=(.*)$", line)
        if field:
            key = field.group(1)
            if key == "stack":
                stack = [field.group(2)]
            else:
                status[key] = field.group(2)
            continue
        code = re.match(r"INSTRUMENTATION_STATUS_CODE: (-?\d+)$", line)
        if code:
            if int(code.group(1)) != 1:  # 1 marks a test start
                results.append({"class": status.get("class", ""), "test": status.get("test", ""),
                                "code": int(code.group(1)), "stack": "\n".join(stack)})
            status, stack, key = {}, [], None
        elif key == "stack" and (stack_lines is None or len(stack) < stack_lines):
            stack.append(line)
    return results


def lost_compositing(stack: str):
    """The focused app window is NOT_VISIBLE with alpha 0 at the failing lookup.

    UiSync writes one DeviceFocusLost line with window manager focus, the focus
    request result and the app input windows. Window manager focus on an app window
    that input reports as NOT_VISIBLE, alpha=0 is a window that is not composited.
    In run 45814588860 every task window (launcher, wallpaper, other packages) was in
    that state, and it lasted until the end of the run.
    """
    first = stack.split("\n", 1)[0]
    if FOCUS_LOST not in first:
        return None
    focus = re.search(r"WM mCurrentFocus=Window\{([0-9a-f]+) u\d+ ([^}\s]+)\}", first)
    if not focus or not re.search(r"FocusRequests: [^|]*result='NOT_VISIBLE'", first):
        return None
    windows = first.split("app input windows: ", 1)
    if len(windows) < 2:
        return None
    for row in windows[1].split("; "):
        window = re.match(r"\d+: name=([0-9a-f]+) (\S+?), .*\binputConfig=([^,]*), alpha=([0-9.]+)", row.strip())
        if (window and window.group(1) == focus.group(1) and float(window.group(4)) == 0
                and "NOT_VISIBLE" in [flag.strip() for flag in window.group(3).split("|")]):
            return {"window": focus.group(2)}
    return None


def compositing_loss(log: str) -> dict:
    """Group failures that share a lost-compositing snapshot. Reporting only: it never
    turns a failure into a pass, and a failure without that snapshot stays separate."""
    failed = [result for result in instrumentation_results(log) if result["code"] in FAILED_CODES]
    onset, same, other = None, [], []
    for result in failed:
        name = result["class"].rsplit(".", 1)[-1] + "#" + result["test"]
        lost = lost_compositing(result["stack"])
        if lost:
            onset = onset or {"test": name, "window": lost["window"]}
            same.append(name)
        else:
            other.append(name)
    return {"schema": "hps-android-compositing/1", "state": "observed" if onset else "not_observed",
            "onset": onset, "failed_tests": len(failed), "same_cause_tests": same, "other_failed_tests": other}


def exception_class(stack: str) -> str:
    """The simple class name that a stack's first line names: `a.b.UiSync$DeviceFocusLost: x` -> `UiSync$DeviceFocusLost`."""
    first = stack.split("\n", 1)[0].strip()
    if not first:
        return "no stack"
    name = first.split(":", 1)[0].split()
    return name[0].rsplit(".", 1)[-1] if name else "unknown"


def failed_tests(log: str, tick=None) -> dict:
    """Finished and failed tests in run order, each failure with its exception class.
    Only the first line of each stack is kept: that line names the exception."""
    results = instrumentation_results(log, stack_lines=1, tick=tick)
    failed = [{"test": result["class"].rsplit(".", 1)[-1] + "#" + result["test"],
               "exception": exception_class(result["stack"])}
              for result in results if result["code"] in FAILED_CODES]
    return {"finished": len(results), "failed": failed}


# In run 49941788468 (attempt 1) every failure from the third UI test on carried the
# lost-compositing snapshot (43 of 43). Tests that need no window still passed in between
# (clipboard, cache, keystore), so "every test after the onset failed" never holds.
# Five losses in a row with no other failure is the persistence the runner acts on.
PERSISTENT_LOSS_STREAK = 5


def instrumentation_end(log: str) -> dict:
    """How `am instrument -w -r` ended: running (no result yet), completed, or abnormal.

    AndroidJUnitRunner ends a normal run with one INSTRUMENTATION_RESULT holding only the
    `stream` summary, then INSTRUMENTATION_CODE: -1. A crashed test process ends with
    shortMsg/longMsg ("Process crashed.") and another code, and INSTRUMENTATION_FAILED means
    the run never started. Anything but a normal end is abnormal.
    """
    keys, codes = [], []
    for line in log.splitlines():
        result = re.match(r"INSTRUMENTATION_RESULT: (\w+)=", line)
        if result:
            keys.append(result.group(1))
        code = re.match(r"INSTRUMENTATION_CODE: (-?\d+)\s*$", line)
        if code:
            codes.append(int(code.group(1)))
        if line.startswith("INSTRUMENTATION_FAILED"):
            return {"state": "abnormal", "reason": "instrumentation_failed"}
    if "Process crashed" in log:
        return {"state": "abnormal", "reason": "process_crashed"}
    if [key for key in keys if key != "stream"] or len(keys) > 1:
        return {"state": "abnormal", "reason": "result_" + "_".join(key for key in keys if key != "stream")[:80]}
    if [code for code in codes if code != -1] or len(codes) > 1:
        return {"state": "abnormal", "reason": "code_" + "_".join(str(code) for code in codes)[:80]}
    return {"state": "completed"} if codes else {"state": "running"}


def persistent_loss(log: str, streak: int = PERSISTENT_LOSS_STREAK):
    """The only failures so far are a compositing loss that persists: the runner may retry once.

    None unless every failed test carries the lost-compositing snapshot, the last `streak`
    finished tests all failed, and the instrumentation has not ended abnormally. A single
    failure with another cause, fewer losses in a row, or a crashed or failed instrumentation
    run keeps the run as it is: a crash after the losses is not a device that stopped
    compositing (review g194).
    """
    if instrumentation_end(log)["state"] == "abnormal":
        return None
    results = instrumentation_results(log)
    failed = [result for result in results if result["code"] in FAILED_CODES]
    if not failed or not all(lost_compositing(result["stack"]) for result in failed):
        return None
    run = 0
    for result in reversed(results):
        if result["code"] not in FAILED_CODES:
            break
        run += 1
    if run < streak:
        return None
    first = failed[0]
    return {"onset": first["class"].rsplit(".", 1)[-1] + "#" + first["test"], "streak": run,
            "failed_tests": len(failed), "finished_tests": len(results)}


# Raw `adb exec-out screencap` (no -p): width, height and pixel format as little-endian u32,
# a dataspace u32 on current images, then the rows. Formats 1 and 2 are RGBA_8888, RGBX_8888.
RAW_FORMATS = (1, 2)
DARK_LEVEL = 16
DARK_VALUES = bytes(range(DARK_LEVEL + 1))
# A screen that lost compositing keeps the gesture-navigation handle lit: in run 49941788468
# only rows 2364-2373 of 2400 had a value above 16. The bottom 5 % is not checked.
NAVIGATION_SHARE = 0.05


def dark_screen(raw: bytes) -> dict:
    """Whether a raw screencap is black above the navigation bar. Unreadable is not dark."""
    if len(raw) < 12:
        return {"state": "unreadable", "bytes": len(raw)}
    width, height, pixel_format = struct.unpack_from("<III", raw)
    header = len(raw) - width * height * 4
    if not width or not height or pixel_format not in RAW_FORMATS or header not in (12, 16):
        return {"state": "unreadable", "bytes": len(raw), "width": width, "height": height, "format": pixel_format}
    rows = height - math.ceil(height * NAVIGATION_SHARE)
    end = header + rows * width * 4
    # Colour channels only; the fourth byte is alpha or padding.
    lit = [raw[header + channel:end:4].translate(None, DARK_VALUES) for channel in range(3)]
    return {"state": "lit" if any(lit) else "dark", "width": width, "height": height, "rows_checked": rows,
            "lit_values": sum(len(values) for values in lit), "brightest": max((max(v) for v in lit if v), default=0)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--window", type=Path, required=True)
    parser.add_argument("--power", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    window, power = args.window.read_bytes(), args.power.read_bytes()
    result = inspect(window.decode("utf-8", errors="strict"), power.decode("utf-8", errors="strict"))
    result["inputs"] = {"window_sha256": hashlib.sha256(window).hexdigest(), "power_sha256": hashlib.sha256(power).hexdigest()}
    args.output.write_text(json.dumps(result, indent=2) + "\n")
    print("Android environment: " + result["status"] + " (" + result["reason"] + ")")
    return 0 if result["status"] == "ready" else 2


if __name__ == "__main__":
    raise SystemExit(main())
