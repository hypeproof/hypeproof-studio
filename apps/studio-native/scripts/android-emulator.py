#!/usr/bin/env python3
"""One owned CI emulator, no MENU input, and no retry of a failed native journey but one.

The one: when the device stops compositing, the instrumentation is rerun once on a freshly
booted emulator. That needs every failure so far to carry the lost-compositing snapshot, the
last five finished tests to have failed with it, and the runner's own screencap to be black
above the navigation bar. Reason: a lost device fails every test that needs a window to the
end of the run (runs 45814588860 and 49941788468), which is the emulator, not the product.
After it stops the instrumentation, the runner reads the complete first-attempt log again and
retries only if that log still meets the rule. A partial loss, a failure with another cause,
a crashed or failed instrumentation run, or a second loss is never retried.
"""
import argparse
import errno
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time

NATIVE = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("android_environment", NATIVE / "scripts/android-environment.py")
ENVIRONMENT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ENVIRONMENT)


class Stopped(Exception):
    def __init__(self, reason, code=2):
        self.reason, self.code = reason, code


def stop_owned(process):
    """Only process groups created by this invocation; never adb emu kill/pkill."""
    if process is None:
        return
    def signal_group(sig):
        # No live member: ESRCH, or EPERM on macOS when only the unreaped leader is left.
        try:
            os.killpg(process.pid, sig)
            return True
        except (ProcessLookupError, PermissionError):
            return False
    # A shell/launcher can exit while its children remain in the owned group.
    # Waiting for only the leader would leave those children running indefinitely.
    signal_group(signal.SIGTERM)
    deadline = time.monotonic() + 5
    while signal_group(0) and time.monotonic() < deadline:
        process.poll()
        time.sleep(.05)
    signal_group(signal.SIGKILL)
    process.wait(timeout=5)


def adb_listener(pid, port):
    """Linux runner proof: the exact foreground PID owns the only loopback listener.

    A successful TCP connection alone could belong to a peer that won the bind
    race. Fail closed when procfs ownership evidence is unavailable.
    """
    listeners = []
    for family in ("tcp", "tcp6"):
        for line in Path("/proc/net", family).read_text().splitlines()[1:]:
            fields = line.split()
            address, local_port = fields[1].split(":")
            if fields[3] == "0A" and int(local_port, 16) == port:
                listeners.append((family, address, fields[9]))
    if not listeners:
        return None
    # Prove ownership after observing the listener: the server may create its
    # socket between procfs reads. An earlier FD snapshot can falsely reject it.
    sockets = set()
    for path in Path(f"/proc/{pid}/fd").iterdir():
        try:
            sockets.add(path.readlink().as_posix())
        except FileNotFoundError:
            pass  # The owned server can close an unrelated FD while inspected.
    if len(listeners) != 1 or listeners[0][:2] != ("tcp", "0100007F") or f"socket:[{listeners[0][2]}]" not in sockets:
        raise Stopped("adb_listener_not_owned_loopback")
    return {"address": "127.0.0.1", "port": port, "pid": pid, "socket_inode": listeners[0][2]}


def port_holders(port):
    """TCP states of the sockets on a local port (Linux procfs). Diagnostics only."""
    names = {"01": "ESTABLISHED", "04": "FIN_WAIT1", "05": "FIN_WAIT2", "06": "TIME_WAIT", "08": "CLOSE_WAIT",
             "0A": "LISTEN"}
    states = set()
    for family in ("tcp", "tcp6"):
        try:
            lines = Path("/proc/net", family).read_text().splitlines()[1:]
        except OSError:
            continue
        for line in lines:
            fields = line.split()
            if int(fields[1].rsplit(":", 1)[1], 16) == port:
                states.add(names.get(fields[3], fields[3]))
    return sorted(states)


class Bootstrap:
    def __init__(self, args):
        self.args = args
        self.sdk = args.sdk_root.resolve()
        self.evidence = NATIVE / "evidence/android/bootstrap"
        # Refuse reuse rather than overwrite a failed invocation's diagnostics.
        self.evidence.mkdir(parents=True, exist_ok=False)
        args.work_dir.mkdir(parents=True, exist_ok=True)
        self.work = Path(tempfile.mkdtemp(prefix="studio-android-", dir=args.work_dir))
        self.name = self.work.name
        self.serial = "emulator-" + str(args.port)
        self.env = dict(os.environ, ANDROID_AVD_HOME=str(self.work / "avd"),
                        ANDROID_EMULATOR_HOME=str(self.work / "emulator"), ANDROID_SERIAL=self.serial,
                        ANDROID_USER_HOME=str(self.work / "android-user"),
                        ANDROID_HOME=str(self.sdk), ANDROID_SDK_ROOT=str(self.sdk),
                        PATH=str(self.sdk / "platform-tools") + os.pathsep + os.environ.get("PATH", ""))
        Path(self.env["ANDROID_AVD_HOME"]).mkdir()
        Path(self.env["ANDROID_EMULATOR_HOME"]).mkdir()
        Path(self.env["ANDROID_USER_HOME"]).mkdir()
        self.emulator = None
        self.adb_server = None
        self.verifier = None
        self.owned_device = False
        self.before_device = None  # bootstrap evidence names written before the first boot
        self.receipt = {"schema": "hps-android-bootstrap/1", "state": "starting", "serial": self.serial,
                        "avd": self.name, "work_dir": str(self.work), "verification_started": False,
                        "phases": {key: "NOT_RUN" for key in ("adb", "bootstrap", "verification", "cleanup")},
                        "source_sha": os.environ.get("GITHUB_SHA"), "commands": [],
                        "recipe": {"api": 35, "target": "google_apis", "arch": "x86_64", "profile": "pixel_6"}}
        self.receipt["recipe_inputs"] = {name: hashlib.sha256((NATIVE / "scripts" / name).read_bytes()).hexdigest()
                                         for name in ("android-emulator.py", "android-verify.sh", "android-environment.py")}

    def command(self, argv, timeout=10, data=None):
        self.receipt["commands"].append([str(v) for v in argv])
        process = subprocess.Popen(argv, env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, start_new_session=True)
        try:
            output, _ = process.communicate(data, timeout=timeout)
            return process.returncode, output
        except subprocess.TimeoutExpired as error:
            (self.evidence / f"command-timeout-{len(self.receipt['commands'])}.log").write_bytes(error.output or b"")
            raise Stopped("command_timeout: " + str(argv[0]), 124)
        finally:
            stop_owned(process)

    def alive(self):
        if self.adb_server is None or self.adb_server.poll() is not None:
            raise Stopped("adb_server_exited")
        if self.emulator is not None and self.emulator.poll() is not None:
            raise Stopped("emulator_exited: " + str(self.emulator.returncode))

    def start_adb(self):
        port = self.args.adb_port
        # Refuse conflicting routing rather than silently dropping a caller's
        # route. Numeric loopback clients do not auto-start a missing server.
        if "ANDROID_ADB_SERVER_ADDRESS" in self.env:
            raise Stopped("unsupported_adb_server_address")
        socket_value = self.env.get("ADB_SERVER_SOCKET")
        if socket_value is not None and socket_value != f"tcp:127.0.0.1:{port}":
            raise Stopped("conflicting_adb_server_socket")
        port_value = self.env.get("ANDROID_ADB_SERVER_PORT")
        if port_value is not None and port_value != str(port):
            raise Stopped("conflicting_adb_server_port")
        self.env.update(ADB_SERVER_SOCKET=f"tcp:127.0.0.1:{port}", ANDROID_ADB_SERVER_PORT=str(port))
        self.receipt["adb_environment"] = {key: self.env[key] for key in ("ADB_SERVER_SOCKET", "ANDROID_ADB_SERVER_PORT")}
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", port))
        tools = {}
        for name, relative, flag in (("adb", "platform-tools/adb", "version"), ("emulator", "emulator/emulator", "-version")):
            path = self.sdk / relative
            code, output = self.command([str(path), flag])
            (self.evidence / (name + "-version.txt")).write_bytes(output)
            if code:
                # Keep the probe's own last line. A missing libpulse.so.0 exits 2
                # here; installing the library belongs to the runner, not this script.
                detail = output.decode(errors="replace").strip().splitlines()
                raise Stopped(name + "_version_failed: " + (detail[-1] if detail else "no output")[:240])
            tools[name] = {"path": str(path), "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
        self.receipt["tools"] = tools
        argv = [str(self.sdk / "platform-tools/adb"), "-L", f"tcp:{port}", "nodaemon", "server"]
        self.receipt["commands"].append(argv)
        with (self.evidence / "adb-server.log").open("wb") as log:
            self.adb_server = subprocess.Popen(argv, env=self.env, stdout=log, stderr=subprocess.STDOUT,
                                               start_new_session=True)
        self.receipt["adb_server_pid"] = self.adb_server.pid
        deadline = time.monotonic() + 10
        while True:
            self.alive()
            listener = adb_listener(self.adb_server.pid, port)
            if listener:
                self.receipt["adb_listener"] = listener
                return
            if time.monotonic() >= deadline:
                raise Stopped("adb_listener_timeout", 124)
            time.sleep(.05)

    def prebuilt(self):
        evidence = NATIVE / "evidence/android"
        apks = [NATIVE / "android/app/build/outputs/apk/debug/app-debug.apk",
                NATIVE / "android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"]
        return (evidence / "build.log").is_file() and all(path.is_file() and path.stat().st_size for path in apks)

    def ensure_build(self):
        """Build before the emulator exists when CI has not already built."""
        if self.prebuilt():
            self.receipt["build"] = "prebuilt"
            return
        argv = ["bash", str(NATIVE / "scripts/android-verify.sh"), "build"]
        self.receipt["commands"].append(argv)
        with (self.evidence / "preboot-build.log").open("wb") as log:
            process = subprocess.Popen(argv, env=self.env, stdout=log, stderr=subprocess.STDOUT,
                                       start_new_session=True)
            try:
                try:
                    code = process.wait(timeout=min(self.args.test_timeout, BUILD_TIMEOUT))
                except subprocess.TimeoutExpired:
                    raise Stopped("android_build_timeout", 124)
            finally:
                if process.poll() is None:
                    stop_owned(process)
        if code:
            raise Stopped("android_build_failed", code if 0 < code <= 255 else 2)
        self.receipt["build"] = "PASS"

    def adb(self, *argv, timeout=5):
        self.alive()
        result = self.command([str(self.sdk / "platform-tools/adb"), "-s", self.serial, *argv], timeout)
        self.alive()
        return result

    def remaining(self, deadline):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise Stopped("boot_or_focus_timeout", 124)
        return min(5, remaining)

    def observe(self, number, deadline):
        inputs = {}
        for kind in ("window", "power"):
            code, output = self.adb("shell", "dumpsys", kind, timeout=self.remaining(deadline))
            (self.evidence / f"readiness-{number}-{kind}.txt").write_bytes(output)
            if code:
                raise Stopped("readiness_command_failed: " + kind)
            inputs[kind] = output
        result = ENVIRONMENT.inspect(inputs["window"].decode(), inputs["power"].decode())
        result["inputs"] = {key + "_sha256": hashlib.sha256(value).hexdigest() for key, value in inputs.items()}
        (self.evidence / f"readiness-{number}.json").write_text(json.dumps(result, indent=2) + "\n")
        if result["reason"] in ("foreign_anr", "studio_anr", "foreground_error_dialog"):
            raise Stopped(result["reason"])
        return result

    # Google Messages raised a foreign ANR after boot on this image (run 44374245152).
    # The journeys never use it. The AOSP image has no Google apps, but the tests'
    # disposable-emulator guard accepts only sdk_gphone/generic builds (run 44857179737).
    DISABLED_PACKAGES = ("com.google.android.apps.messaging",)

    def disable_background_apps(self, deadline):
        """Record every result; a failed disable is kept visible, never retried or hidden."""
        results = self.receipt["disabled_packages"] = []
        for package in self.DISABLED_PACKAGES:
            code, output = self.adb("shell", "pm", "disable-user", "--user", "0", package,
                                    timeout=self.remaining(deadline))
            text = output.decode(errors="replace").strip()
            if code == 0 and "new state: disabled-user" in text:
                result = "disabled"
            elif "Unknown package" in text or "not found" in text.lower():
                result = "not_installed"
            else:
                result = "failed"
            results.append({"package": package, "result": result, "exit_code": code, "output": text[-500:]})

    def freeze_device_config(self, deadline):
        """Stop server flag pushes for the rest of this disposable boot, and prove it.

        A DeviceConfig update to the launcher namespace relaunches NexusLauncherActivity.
        In run 44938132069 that relaunch ("Set visible without transition") came at the
        end of test 20, and every later test found no focused window. The setting only
        blocks DeviceConfig writes from outside the shell; it changes no test.
        """
        code, _ = self.adb("shell", "device_config", "set_sync_disabled_for_tests", "persistent",
                           timeout=self.remaining(deadline))
        if code:
            raise Stopped("device_preparation_failed")
        code, mode = self.adb("shell", "device_config", "get_sync_disabled_for_tests",
                              timeout=self.remaining(deadline))
        mode = mode.decode(errors="replace").strip()
        self.receipt["device_config_sync_disabled"] = mode
        if code or mode != "persistent":
            raise Stopped("device_config_sync_not_disabled")

    def reserve_ports(self, wait):
        """Fail if either emulator port is occupied, after at most `wait` seconds.

        The first emulator gets no wait: a busy port belongs to somebody else. The second one
        follows an emulator this run has just stopped, whose port can stay taken for a while
        (Linux keeps a closed connection for 60 s). A port is never taken over.
        """
        began = time.monotonic()
        busy = {}
        while True:
            sockets = []
            try:
                for port in (self.args.port, self.args.port + 1):
                    sock = socket.socket(); sockets.append(sock)
                    sock.bind(("127.0.0.1", port))
                break
            except OSError as error:
                if error.errno != errno.EADDRINUSE:
                    raise
                busy.setdefault(str(port), port_holders(port))
                if time.monotonic() - began >= wait:
                    self.receipt["busy_ports"] = busy
                    raise Stopped(f"emulator_port_{port}_busy_after_{wait:g}_s")
            finally:
                for sock in sockets:
                    sock.close()
            time.sleep(.25)
        if busy:
            seconds = round(time.monotonic() - began, 1)
            self.receipt["infra_retry"]["port_wait"] = {"seconds": seconds, "busy_ports": busy}
            print(f"android infra retry: waited {seconds} s for the first emulator's port: {json.dumps(busy)}", flush=True)

    def start(self, port_wait=0):
        if self.before_device is None:
            self.before_device = {path.name for path in self.evidence.iterdir()}
        avdmanager = self.sdk / "cmdline-tools/latest/bin/avdmanager"
        code, output = self.command([str(avdmanager), "create", "avd", "--name", self.name,
                                     "--package", "system-images;android-35;google_apis;x86_64",
                                     "--device", "pixel_6"], timeout=60, data=b"no\n")
        (self.evidence / "avd-create.log").write_bytes(output)
        if code:
            raise Stopped("avd_creation_failed")
        config = Path(self.env["ANDROID_AVD_HOME"]) / (self.name + ".avd/config.ini")
        with config.open("a") as stream:
            stream.write("\nhw.cpu.ncore=2\nhw.ramSize=2560\n")
        (self.evidence / "avd-config.ini").write_bytes(config.read_bytes())
        # Fail if either port is occupied. AVD-name verification also fences the
        # small race between releasing these reservations and emulator binding.
        self.reserve_ports(port_wait)
        argv = [str(self.sdk / "emulator/emulator"), "-avd", self.name, "-port", str(self.args.port),
                "-no-window", "-gpu", "swiftshader_indirect", "-no-snapshot", "-noaudio", "-no-boot-anim"]
        self.receipt["commands"].append(argv)
        with (self.evidence / "emulator.log").open("wb") as log:
            self.emulator = subprocess.Popen(argv, env=self.env, stdout=log, stderr=subprocess.STDOUT,
                                             start_new_session=True)
        self.receipt["emulator_pid"] = self.emulator.pid
        deadline = time.monotonic() + self.args.boot_timeout
        while True:
            code, name = self.adb("emu", "avd", "name", timeout=self.remaining(deadline))
            if code == 0 and name.decode().splitlines()[:1] == [self.name]:
                code, qemu = self.adb("shell", "getprop", "ro.kernel.qemu", timeout=self.remaining(deadline))
                if code == 0 and qemu.strip() == b"1":
                    self.owned_device = True
                    break
            elif code == 0 and name.strip():
                raise Stopped("serial_owned_by_another_avd")
            time.sleep(min(self.args.poll_interval, self.remaining(deadline)))
        while True:
            code, boot = self.adb("shell", "getprop", "sys.boot_completed", timeout=self.remaining(deadline))
            if code == 0 and boot.strip() == b"1":
                break
            time.sleep(min(self.args.poll_interval, self.remaining(deadline)))
        code, properties = self.adb("shell", "getprop", timeout=self.remaining(deadline))
        (self.evidence / "device-properties.txt").write_bytes(properties)
        if code:
            raise Stopped("device_properties_unavailable")
        # Read before preparation as well: never conceal an existing error dialog.
        self.observe(0, deadline)
        self.disable_background_apps(deadline)
        for command in [("shell", "input", "keyevent", "KEYCODE_WAKEUP"),
                        ("shell", "wm", "dismiss-keyguard"),
                        ("shell", "settings", "put", "global", "window_animation_scale", "0.0"),
                        ("shell", "settings", "put", "global", "transition_animation_scale", "0.0"),
                        ("shell", "settings", "put", "global", "animator_duration_scale", "0.0")]:
            code, _ = self.adb(*command, timeout=self.remaining(deadline))
            if code:
                raise Stopped("device_preparation_failed")
        self.freeze_device_config(deadline)
        stable, previous, number = 0, None, 0
        while stable < 3:
            number += 1
            result = self.observe(number, deadline)
            focus = result["focus"] if result["status"] == "ready" else None
            stable = stable + 1 if focus and focus == previous else (1 if focus else 0)
            previous = focus
            if stable < 3:
                time.sleep(min(self.args.poll_interval, self.remaining(deadline)))
        self.receipt["stable_focus_observations"] = stable

    def verify(self):
        loss = self.run_verifier(watch=True)
        if not isinstance(loss, dict):
            return loss
        self.restart_after_loss(loss)
        # The second attempt is not watched: a second loss fails the run.
        return self.run_verifier(watch=False)

    def run_verifier(self, watch):
        """The verifier's exit code, or the persistent loss that stopped the watched attempt."""
        self.alive()
        self.receipt["verification_started"] = True
        android = NATIVE / "evidence/android"
        self.before_verification = {path.name for path in android.iterdir()}
        self.loss_check = {"next": 0.0, "size": -1, "screen": None}
        log = (self.evidence / "verification.log").open("wb")
        stream = (self.evidence / "logcat-stream.txt").open("wb")
        logcat = started = None
        try:
            # Keep every logcat line from before instrumentation to the end of the run.
            # In runs 44994131331 and 45814588860 the on-device ring buffer had already
            # dropped the lines around the moment the device stopped compositing.
            logcat = self.stream_logcat(stream)
            # Outer cleanup reaps this process. Reaping it here would let a cleanup
            # error replace the exit status this method is about to record.
            self.verifier = subprocess.Popen(["bash", str(NATIVE / "scripts/android-verify.sh"), "device"],
                                             env=self.env, stdout=log, stderr=subprocess.STDOUT,
                                             start_new_session=True)
            started = time.monotonic()
            deadline = started + self.args.test_timeout
            loss = None
            while self.verifier.poll() is None:
                self.alive()
                loss = self.persistent_loss() if watch else None
                if loss:
                    # Stop now rather than spend the rest of the timeout on a lost device.
                    loss["stopped_running_verifier"] = True
                    self.stop_verifier()
                    break
                if time.monotonic() >= deadline:
                    raise Stopped("native_verification_timeout", 124)
                time.sleep(0.1)
            if not loss and watch and self.verifier.returncode:
                loss = self.persistent_loss(final=True)
                if loss:
                    loss["stopped_running_verifier"] = False
            if loss:
                confirmed = self.confirm_loss(loss)
                if confirmed:
                    return confirmed
            # A verifier this runner stopped exits by signal; the tests it ran did fail.
            code = 1 if loss and loss["stopped_running_verifier"] else self.verifier.returncode
            self.receipt["verification_exit_code"] = code
            # Record the verifier status before this check. A zero is not kept when
            # the owned ADB server or emulator has already exited.
            self.alive()
            return code
        finally:
            if started is not None:
                self.receipt["verification_seconds"] = round(time.monotonic() - started, 1)
            if logcat is not None:
                self.stop_logcat(logcat, stream)
            log.close()
            stream.close()

    def persistent_loss(self, final=False):
        """At most once a second, and only when the log grew: the persistent loss, with a dark screen.

        The screen is read once per attempt. A lit or unreadable screen keeps the run as it is.
        """
        check = self.loss_check
        now = time.monotonic()
        if check["screen"] is not None or (not final and now < check["next"]):
            return None
        check["next"] = now + 1
        path = NATIVE / "evidence/android/native-ui.log"
        if not path.is_file() or (path.stat().st_size == check["size"] and not final):
            return None
        check["size"] = path.stat().st_size
        loss = ENVIRONMENT.persistent_loss(path.read_text(errors="replace"))
        if not loss:
            return None
        try:
            code, raw = self.command([str(self.sdk / "platform-tools/adb"), "-s", self.serial,
                                      "exec-out", "screencap"], timeout=10)
            screen = ENVIRONMENT.dark_screen(raw) if code == 0 else {"state": "unreadable", "exit_code": code}
        except (Stopped, OSError) as error:  # a diagnostic never replaces the verification result
            screen = {"state": "unreadable", "error": error.reason if isinstance(error, Stopped) else str(error)}
        check["screen"] = screen
        loss["screen"] = screen
        self.receipt["compositing_retry_check"] = loss
        return loss if screen["state"] == "dark" else None

    def confirm_loss(self, loss):
        """The loss, decided again on the complete attempt-1 log once the verifier has stopped.

        The watch decided on a log read before a screencap that can take 10 s. A failure of
        another cause, or a crash, written in that time must keep the run red instead of being
        hidden by a passing retry (review g194). None when the complete log fails the rule.
        """
        path = NATIVE / "evidence/android/native-ui.log"
        text = path.read_text(errors="replace") if path.is_file() else ""
        final = ENVIRONMENT.persistent_loss(text)
        loss["complete_log"] = {"loss": final, "end": ENVIRONMENT.instrumentation_end(text)}
        if not final:
            loss["declined"] = "the complete attempt-1 log does not meet the retry rule"
            return None
        return dict(loss, **final)

    def stop_verifier(self):
        """TERM first: android-verify.sh's EXIT trap keeps its failure evidence. Bounded."""
        try:
            os.killpg(self.verifier.pid, signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            pass
        try:
            self.verifier.wait(timeout=60)
        except subprocess.TimeoutExpired:
            pass
        stop_owned(self.verifier)

    def restart_after_loss(self, loss):
        """Keep the first attempt's evidence, then boot a fresh emulator. Once per run."""
        android = NATIVE / "evidence/android"
        kept = android / "infra-retry-1"
        kept.mkdir()  # exists already: never a second retry
        first = {"verification_exit_code": self.verifier.returncode, "emulator_pid": self.receipt.get("emulator_pid"),
                 "logcat_stream": self.receipt.pop("logcat_stream", None), "evidence": "evidence/android/infra-retry-1"}
        self.receipt["infra_retry"] = dict(loss, reason="device_compositing_lost", first_attempt=first)
        onset = "".join(c for c in loss["onset"] if c.isascii() and (c.isalnum() or c in "#_"))[:200]
        print("::warning title=android infra retry::Device compositing lost from " + onset + " ("
              + str(loss["streak"]) + " failed tests in a row and a dark screen). Rerunning the instrumentation once"
              " on a new emulator. A second loss fails the run.", flush=True)
        stop_owned(self.emulator)
        self.owned_device = False
        for path in android.iterdir():
            if path.name not in self.before_verification and path != kept:
                path.rename(kept / path.name)
        (kept / "bootstrap").mkdir()
        for path in self.evidence.iterdir():
            if path.name not in self.before_device:
                path.rename(kept / "bootstrap" / path.name)
        # A fresh AVD: the restarted device boots with none of the first attempt's data.
        avd = Path(self.env["ANDROID_AVD_HOME"])
        shutil.rmtree(avd)
        avd.mkdir()
        self.start(port_wait=PORT_WAIT)

    def stream_logcat(self, stream):
        argv = [str(self.sdk / "platform-tools/adb"), "-s", self.serial, "logcat", "-v", "threadtime",
                "-b", "main", "-b", "system", "-b", "crash"]
        self.receipt["commands"].append(argv)
        process = subprocess.Popen(argv, env=self.env, stdin=subprocess.DEVNULL, stdout=stream,
                                   stderr=subprocess.STDOUT, start_new_session=True)
        self.receipt["logcat_stream"] = {"file": "logcat-stream.txt", "pid": process.pid}
        return process

    def stop_logcat(self, process, stream):
        """Record whether the stream ran for the whole verification. Diagnostics only."""
        record = self.receipt["logcat_stream"]
        record["exited_before_end"] = process.poll() is not None
        if record["exited_before_end"]:
            record["exit_code"] = process.returncode
        stop_owned(process)
        stream.flush()
        record["bytes"] = (self.evidence / "logcat-stream.txt").stat().st_size

    def report_suite_time(self):
        """Say in the job log when the tests come close to their time limit.

        The suite grows with every feature. At the old limit nothing said so until run 52518038111
        was stopped with 96 of 102 tests finished and none failed. Reporting only.
        """
        seconds, limit = self.receipt.get("verification_seconds"), self.args.test_timeout
        if seconds is not None and seconds >= SUITE_WARNING * limit:
            print("::warning title=android suite time::The Android tests took " + str(round(seconds)) + " of "
                  + str(round(limit)) + " seconds. Split the suite or make it faster before it reaches the limit.",
                  flush=True)

    def report_tap_retries(self):
        """Print each test tap retry (TapRetry.java, logcat tag StudioTapRetry) as a job-log warning.

        A retry hides a stretched tap, so a passing run still shows it. Reporting only: the exit
        code and state stay those of the verification.
        """
        path = self.evidence / "logcat-stream.txt"
        if not path.is_file():
            return
        marker = " StudioTapRetry: "
        lines = []
        for line in path.read_text(errors="replace").splitlines():
            at = line.find(marker)
            if at >= 0:
                # Workflow-command safe: no ':' or '%', ASCII letters, digits and " _=.-" only.
                text = line[at + len(marker):]
                lines.append("".join(c for c in text if c.isascii() and (c.isalnum() or c in " _=.-"))[:200])
        if lines:
            self.receipt["tap_retries"] = lines[:20]
            for line in lines[:20]:
                print("::warning title=android tap retry::" + line, flush=True)

    def classify_failures(self):
        """Group failures that share a lost-compositing snapshot in the receipt.

        Reporting only: the exit code and state stay those of the failed verification.
        """
        log = NATIVE / "evidence/android/native-ui.log"
        if not log.is_file():
            return
        result = ENVIRONMENT.compositing_loss(log.read_text(errors="replace"))
        (self.evidence / "device-compositing.json").write_text(json.dumps(result, indent=2) + "\n")
        self.receipt["device_compositing"] = {key: result[key] for key in ("state", "onset", "failed_tests")}
        self.receipt["device_compositing"]["same_cause_tests"] = len(result["same_cause_tests"])
        self.receipt["device_compositing"]["other_failed_tests"] = result["other_failed_tests"]
        if result["onset"]:
            print("Device compositing lost from " + result["onset"]["test"] + ": "
                  + str(len(result["same_cause_tests"])) + " of " + str(result["failed_tests"])
                  + " failed tests share it (device state). The run still fails.", file=sys.stderr)

    def capture_failure(self):
        if (not self.owned_device or self.emulator is None or self.emulator.poll() is not None
                or self.adb_server is None or self.adb_server.poll() is not None):
            return
        # One deadline for the whole capture. A hung diagnostic must not become
        # another unbounded wait, and it must not replace the verification result.
        deadline = time.monotonic() + 5
        code, name = self.adb("emu", "avd", "name", timeout=self.remaining(deadline))
        if code or name.decode().splitlines()[:1] != [self.name]:
            return
        for label, command in [("window", ["shell", "dumpsys", "window"]),
                               ("activity", ["shell", "dumpsys", "activity", "lastanr"]),
                               ("input", ["shell", "dumpsys", "input"]),
                               ("logcat", ["logcat", "-d", "-b", "main", "-b", "system", "-b", "crash", "-t", "1000"]),
                               ("screen.png", ["exec-out", "screencap", "-p"])]:
            try:
                code, output = self.adb(*command, timeout=self.remaining(deadline))
                (self.evidence / ("failure-" + label)).write_bytes(output)
            except (Stopped, OSError) as error:
                self.receipt.setdefault("diagnostic_errors", []).append(str(error))
                break


TEST_TIMEOUT = 900  # seconds for one attempt; 102 tests took 529 s in run 52490007272, longer on a slower runner
SUITE_WARNING = 0.75  # the part of TEST_TIMEOUT from which the job log warns
BUILD_TIMEOUT = 600
PORT_WAIT = 90  # seconds the second emulator waits for the first one's ports; runs 52684345240 and 52939377339 did not wait


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sdk-root", type=Path, required=True)
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument("--port", type=int, default=5554)
    parser.add_argument("--adb-port", type=int, default=5047)
    parser.add_argument("--boot-timeout", type=float, default=180)
    parser.add_argument("--test-timeout", type=float, default=TEST_TIMEOUT)
    parser.add_argument("--poll-interval", type=float, default=1)
    args = parser.parse_args()
    if not (1024 <= args.port <= 5682 and args.port % 2 == 0
            and 1024 <= args.adb_port <= 65535 and args.adb_port not in (5037, args.port, args.port + 1)
            and 0 < args.boot_timeout <= 600
            and 0 < args.test_timeout <= TEST_TIMEOUT and 0 < args.poll_interval <= 5):
        parser.error("invalid bounded emulator settings")
    bootstrap = Bootstrap(args)
    def interrupted(signum, _frame):
        raise Stopped("signal_" + str(signum), 128 + signum)
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, interrupted)
    code = 2
    phase = "adb"
    try:
        bootstrap.receipt["phases"][phase] = "RUNNING"
        bootstrap.start_adb()
        bootstrap.receipt["phases"][phase] = "PASS"
        phase = "bootstrap"
        bootstrap.receipt["phases"][phase] = "RUNNING"
        bootstrap.ensure_build()
        bootstrap.start()
        bootstrap.receipt["phases"][phase] = "PASS"
        phase = "verification"
        bootstrap.receipt["phases"][phase] = "RUNNING"
        code = bootstrap.verify()
        if code < 0:
            code = 128 - code
        bootstrap.receipt["phases"][phase] = "PASS" if code == 0 else "FAIL"
        bootstrap.receipt["state"] = "verified" if code == 0 else "native_verification_failed"
        if code:
            try:
                bootstrap.classify_failures()
            except (OSError, ValueError) as error:  # never replace the verification result
                bootstrap.receipt["classification_error"] = str(error)
        try:
            bootstrap.report_tap_retries()
        except (OSError, ValueError) as error:  # never replace the verification result
            bootstrap.receipt["tap_retry_report_error"] = str(error)
    except Exception as error:
        native_code = bootstrap.receipt.get("verification_exit_code")
        # A verifier exit of 0 is not a result once a later owned-process check
        # fails. `native_code if native_code` drops that 0 so the Stopped code
        # wins: a dead ADB server after a zero exit is still a failure.
        code = native_code if native_code else (error.code if isinstance(error, Stopped) else 2)
        if code < 0:
            code = 128 - code
        bootstrap.receipt["phases"][phase] = "FAIL"
        bootstrap.receipt.update(state="failed", reason=error.reason if isinstance(error, Stopped) else str(error))
    finally:
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, signal.SIG_IGN)
        bootstrap.receipt["phases"]["cleanup"] = "PASS"
        def cleanup(name, process):
            nonlocal code
            try:
                stop_owned(process)
            except Exception as error:
                code = code or 2
                bootstrap.receipt["phases"]["cleanup"] = "FAIL"
                bootstrap.receipt.setdefault("cleanup_errors", {})[name] = str(error)
                bootstrap.receipt["state"] = "cleanup_failed"
            bootstrap.receipt[name + "_reaped"] = process is None or process.poll() is not None
        cleanup("verifier", bootstrap.verifier)
        try:
            # Cancellation spends its budget reaping owned groups, not issuing
            # new ADB diagnostics. Normal failure capture has one five-second deadline.
            if code and code not in (124, 130, 143):
                bootstrap.capture_failure()
        except Exception as error:
            bootstrap.receipt["capture_error"] = str(error)
        finally:
            for name, process in (("emulator", bootstrap.emulator), ("adb_server", bootstrap.adb_server)):
                cleanup(name, process)
            if code == 0:
                bootstrap.receipt["state"] = "passed"
            bootstrap.receipt["exit_code"] = code
            report(bootstrap.receipt, code, bootstrap.evidence)
            try:
                bootstrap.report_suite_time()
            except OSError:
                pass  # a closed log cannot change the result
    return code


SUMMARY_TESTS = 5
SUMMARY_BYTES = 8 * 1024 * 1024  # the summary reads at most the log's last 8 MiB
SUMMARY_SECONDS = 10
SUMMARY_TITLE = "Android failure summary (the job log survives a rerun; the artifact does not)"


class SummaryBudget(Exception):
    """The failure summary ran past SUMMARY_SECONDS."""


def report(receipt, code, evidence):
    """Write the receipt, then add the failure summary to the job log.

    Cleanup ignores TERM and INT, so nothing after the receipt may decide the result.
    The receipt and the exit code are on disk before the summary starts. A summary that
    fails or runs past its budget only says so in the log.
    """
    (evidence / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
    if not code:
        return
    try:
        print(receipt.get("reason") or receipt.get("state") or "failed", file=sys.stderr)
        try:
            lines = failure_summary(receipt, code)
        except SummaryBudget:
            lines = [SUMMARY_TITLE, "  summary skipped: budget"]
        except Exception as error:  # the receipt is written; the summary only adds to the log
            lines = [SUMMARY_TITLE, "  summary skipped: " + plain(type(error).__name__, 60)]
        print("\n".join(lines), file=sys.stderr, flush=True)
    except OSError:
        pass  # a closed log cannot change the result either


def log_tail(path, limit):
    """At most the last `limit` bytes of a file, from its first whole line, and whether it was cut."""
    with open(path, "rb") as handle:
        size = handle.seek(0, os.SEEK_END)
        handle.seek(max(0, size - limit))
        data = handle.read(limit)
    if size <= limit:
        return data.decode(errors="replace"), False
    return data.partition(b"\n")[2].decode(errors="replace"), True


def plain(text, limit=160):
    """Job-log safe: names and paths only, no line break, no `%` escape and no `::`, so
    device text cannot form a workflow command."""
    text = "".join(c for c in str(text)[:4096] if c.isascii() and (c.isalnum() or c in "#$_.-:/"))
    while "::" in text:
        text = text.replace("::", ":")
    return text.strip()[:limit] or "?"


def failure_summary(receipt, code, clock=time.monotonic):
    """The failure in a few log lines. A full rerun deletes the attempt's artifacts (run
    49950879838), so the job log is the only record that survives it. It reads at most
    SUMMARY_BYTES of the log and raises SummaryBudget after SUMMARY_SECONDS."""
    deadline = clock() + SUMMARY_SECONDS
    def tick():
        if clock() >= deadline:
            raise SummaryBudget()
    lines = [SUMMARY_TITLE,
             "  reason " + plain(receipt.get("reason") or receipt.get("state") or "failed", 120)
             + " exit " + str(code)]
    retry = receipt.get("infra_retry")
    if retry:
        lines.append("  infra retry after device compositing lost from " + plain(retry.get("onset"))
                     + " on the first attempt; this is the second attempt")
    check = receipt.get("compositing_retry_check")
    if check and not retry:
        why = ("the complete log does not meet the rule" if check.get("declined")
               else "screen " + plain((check.get("screen") or {}).get("state")))
        lines.append("  compositing retry not taken: " + why)
    compositing = receipt.get("device_compositing")
    if compositing:
        onset = compositing.get("onset") or {}
        lines.append("  compositing " + plain(compositing.get("state")) + (" from " + plain(onset.get("test")) if onset else "")
                     + " same cause " + str(compositing.get("same_cause_tests")) + " of " + str(compositing.get("failed_tests")))
    elif receipt.get("classification_error"):
        lines.append("  compositing not classified (error recorded in receipt.json)")
    log = NATIVE / "evidence/android/native-ui.log"
    if not log.is_file():
        lines.append("  tests none finished (no instrumentation log)")
        return lines
    text, cut = log_tail(log, SUMMARY_BYTES)
    tick()
    tests = ENVIRONMENT.failed_tests(text, tick=tick)
    lines.append("  tests " + str(tests["finished"]) + " finished " + str(len(tests["failed"])) + " failed"
                 + (" in the log's last 8 MiB" if cut else ""))
    for failure in tests["failed"][:SUMMARY_TESTS]:
        lines.append("  failed " + plain(failure["test"]) + " " + plain(failure["exception"], 80))
    if len(tests["failed"]) > SUMMARY_TESTS:
        lines.append("  and " + str(len(tests["failed"]) - SUMMARY_TESTS) + " more in native-ui.log")
    return lines


if __name__ == "__main__":
    raise SystemExit(main())
