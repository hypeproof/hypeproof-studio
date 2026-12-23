//! Gate local Studio suites on the macOS console session. Never match app names.
mod headless;
use std::{
    env,
    ffi::OsString,
    io,
    os::unix::process::{CommandExt, ExitStatusExt},
    path::Path,
    process::{Child, Command, ExitCode, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug)]
struct Session {
    locked: bool,
    idle: f64,
}

#[cfg(target_os = "macos")]
fn session() -> io::Result<Session> {
    use std::ffi::{c_char, c_void};
    type Ref = *const c_void;
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGSessionCopyCurrentDictionary() -> Ref;
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(allocator: Ref, string: *const c_char, encoding: u32) -> Ref;
        fn CFDictionaryGetValue(dict: Ref, key: Ref) -> Ref;
        fn CFGetTypeID(value: Ref) -> usize;
        fn CFBooleanGetTypeID() -> usize;
        fn CFBooleanGetValue(value: Ref) -> u8;
        fn CFRelease(value: Ref);
    }
    // SAFETY: the two Create/Copy references are released once. The borrowed
    // dictionary entry is checked for its type and only read while retained.
    unsafe {
        let dict = CGSessionCopyCurrentDictionary();
        if dict.is_null() {
            return Err(io::Error::other("no console session"));
        }
        let key = CFStringCreateWithCString(
            std::ptr::null(),
            c"CGSSessionScreenIsLocked".as_ptr(),
            0x08000100,
        );
        if key.is_null() {
            CFRelease(dict);
            return Err(io::Error::other("no session key"));
        }
        let value = CFDictionaryGetValue(dict, key);
        let locked = if value.is_null() {
            Ok(false)
        } else if CFGetTypeID(value) == CFBooleanGetTypeID() {
            Ok(CFBooleanGetValue(value) != 0)
        } else {
            Err(io::Error::other("unknown session lock state"))
        };
        CFRelease(key);
        CFRelease(dict);
        // Combined session state, any input event. No keystrokes are read.
        let idle = CGEventSourceSecondsSinceLastEventType(0, u32::MAX);
        if !idle.is_finite() || idle < 0.0 {
            return Err(io::Error::other("invalid idle time"));
        }
        Ok(Session {
            locked: locked?,
            idle,
        })
    }
}
#[cfg(not(target_os = "macos"))]
fn session() -> io::Result<Session> {
    Err(io::Error::other("requires macOS"))
}

#[derive(Clone, Copy, Debug)]
enum Gate {
    Lock,
    Idle(f64),
}
impl Gate {
    fn ready(self, s: Session) -> bool {
        match self {
            Self::Lock => s.locked,
            Self::Idle(seconds) => !s.locked && s.idle >= seconds,
        }
    }
    fn abort(self, s: Session) -> Option<u8> {
        match self {
            Self::Lock if !s.locked => Some(3),
            Self::Idle(_) if s.locked || s.idle < 20. => Some(75),
            _ => None,
        }
    }
}

fn finished(child: &Child) -> io::Result<bool> {
    // SAFETY: WNOWAIT reserves this child PID until cleanup. Never use a
    // process group ID after wait() could have made it available for reuse.
    unsafe {
        let mut info: libc::siginfo_t = std::mem::zeroed();
        let result = libc::waitid(
            libc::P_PID,
            child.id(),
            &mut info,
            libc::WNOHANG | libc::WEXITED | libc::WNOWAIT,
        );
        if result != 0 {
            let error = io::Error::last_os_error();
            if error.kind() == io::ErrorKind::Interrupted {
                return Ok(false);
            }
            return Err(error);
        }
        Ok(info.si_pid() != 0)
    }
}

fn cleanup(child: &mut Child, abort: bool) -> io::Result<u8> {
    let group = child.id() as i32;
    // SAFETY: spawn established a private group with the child's PID. The
    // unreaped leader prevents PID reuse, even if the suite has already exited.
    unsafe {
        libc::killpg(group, libc::SIGTERM);
    }
    if abort {
        thread::sleep(Duration::from_millis(250))
    }
    unsafe {
        libc::killpg(group, libc::SIGKILL);
    }
    let result = child.wait()?;
    Ok(result
        .code()
        .unwrap_or_else(|| 128 + result.signal().unwrap_or(1)) as u8)
}

fn supervise(
    mut command: Command,
    gate: Gate,
    poll: Duration,
    cancel: &AtomicBool,
    mut observe: impl FnMut() -> io::Result<Session>,
) -> io::Result<u8> {
    let quantum = Duration::from_millis(250);
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Ok(130);
        }
        if gate.ready(observe()?) {
            break;
        }
        let start = Instant::now();
        while start.elapsed() < poll {
            if cancel.load(Ordering::Relaxed) {
                return Ok(130);
            }
            thread::sleep(quantum.min(poll.saturating_sub(start.elapsed())));
        }
    }
    if cancel.load(Ordering::Relaxed) {
        return Ok(130);
    }
    let mut child = command.process_group(0).stdin(Stdio::null()).spawn()?;
    run_group(&mut child, poll, cancel, || {
        let decision = gate.abort(observe()?);
        if decision.is_some() {
            eprintln!("Studio test gate closed. Stopping this suite.");
        }
        Ok(decision)
    })
}

fn run_group(
    child: &mut Child,
    poll: Duration,
    cancel: &AtomicBool,
    mut check: impl FnMut() -> io::Result<Option<u8>>,
) -> io::Result<u8> {
    let mut last = None;
    loop {
        if cancel.load(Ordering::Relaxed) {
            cleanup(child, true)?;
            return Ok(130);
        }
        match finished(child) {
            Ok(true) => return cleanup(child, false),
            Ok(false) => {}
            Err(e) => {
                if e.raw_os_error() != Some(libc::ECHILD) {
                    cleanup(child, true)?;
                }
                return Err(e);
            }
        }
        if last.is_none_or(|at: Instant| at.elapsed() >= poll.min(Duration::from_secs(2))) {
            let decision = match check() {
                Ok(s) => s,
                Err(e) => {
                    cleanup(child, true)?;
                    return Err(e);
                }
            };
            if let Some(code) = decision {
                cleanup(child, true)?;
                return Ok(code);
            }
            last = Some(Instant::now());
        }
        thread::sleep(Duration::from_millis(250).min(poll));
    }
}
// Local Service runs in its own process group. The shell owns a unique
// directory, never a reusable PID. Preview/review exit with their parent.
fn local_service(mut args: impl Iterator<Item = OsString>) -> io::Result<u8> {
    use std::{
        fs,
        net::TcpListener,
        os::unix::{fs::OpenOptionsExt, io::AsRawFd},
    };
    let mut arg = || {
        args.next()
            .ok_or_else(|| io::Error::other("missing service argument"))
    };
    let dir = std::path::PathBuf::from(arg()?);
    let parent = arg()?
        .to_string_lossy()
        .parse::<i32>()
        .ok()
        .filter(|n| *n > 1)
        .ok_or_else(|| io::Error::other("invalid parent"))?;
    let port = arg()?
        .to_string_lossy()
        .parse::<u16>()
        .ok()
        .filter(|n| *n > 0)
        .ok_or_else(|| io::Error::other("invalid port"))?;
    let mode = arg()?;
    let persistent = mode == "stack";
    if !persistent && mode != "temporary" {
        return Err(io::Error::other("invalid service lifetime"));
    }
    let root = dir
        .parent()
        .ok_or_else(|| io::Error::other("missing state directory"))?;
    let lease = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .mode(0o600)
        .open(root.join(format!("port-{port}.lock")))?;
    // SAFETY: the descriptor remains open until the group has been reaped.
    if !lease.metadata()?.is_file()
        || unsafe { libc::flock(lease.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0
    {
        return Err(io::Error::other("another Studio run owns this port"));
    }
    let probe = TcpListener::bind(("127.0.0.1", port))?;
    let mut command = Command::new("npm");
    command
        .args([
            "exec",
            "--",
            "wrangler",
            "dev",
            "--local",
            "--ip",
            "127.0.0.1",
            "--port",
        ])
        .arg(port.to_string());
    if let Some(vars) = args.next() {
        command.arg("--env-file").arg(vars);
    }
    if args.next().is_some() {
        return Err(io::Error::other("unexpected service arguments"));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    for sig in [libc::SIGTERM, libc::SIGINT] {
        signal_hook::flag::register(sig, Arc::clone(&cancel))?;
    }
    let stop = dir.join("stop");
    let retained = dir.join("retain");
    let running = dir.join("running");
    let active = || -> io::Result<bool> {
        // SAFETY: getppid takes no arguments and never retains pointers.
        Ok(dir.is_dir()
            && !stop.try_exists()?
            && (unsafe { libc::getppid() } == parent || persistent && retained.try_exists()?))
    };
    if !active()? {
        return Ok(130);
    }
    drop(probe);
    let mut child = command.process_group(0).stdin(Stdio::null()).spawn()?;
    let mut announced = false;
    let result = run_group(&mut child, Duration::from_millis(250), &cancel, || {
        if !active()? {
            return Ok(Some(130));
        }
        if !announced {
            fs::File::create_new(&running)?;
            announced = true;
        }
        Ok(None)
    });
    if announced {
        let _ = fs::remove_file(running);
    }
    result
}

fn positive(key: &str, default: u64) -> io::Result<u64> {
    match env::var(key) {
        Ok(value) => value
            .parse::<u64>()
            .ok()
            .filter(|n| *n > 0)
            .ok_or_else(|| io::Error::other(format!("invalid {key}"))),
        Err(env::VarError::NotPresent) => Ok(default),
        _ => Err(io::Error::other(format!("invalid {key}"))),
    }
}

fn run() -> io::Result<u8> {
    let mut args = env::args_os().skip(1).collect::<Vec<_>>().into_iter();
    let Some(dir) = args.next() else {
        return Err(io::Error::other("missing e2e directory"));
    };
    if dir == "--headless-session" {
        return headless::run(args);
    }
    if dir == "--local-service" {
        return local_service(args);
    }
    if args.len() == 1 && args.clone().next().as_deref() == Some(std::ffi::OsStr::new("--probe")) {
        session()?;
        println!("Console session available. No suite launched.");
        return Ok(0);
    }
    let poll = Duration::from_secs(positive("POLL", 30)?);
    let mut prepared = None;
    let gate = match env::var("GATE").as_deref() {
        Ok("lock") | Err(env::VarError::NotPresent) => Gate::Lock,
        Ok("idle") => {
            let app = env::var_os("HPS_APP_PATH")
                .ok_or_else(|| io::Error::other("idle requires HPS_APP_PATH"))?;
            let app = Path::new(&app).canonicalize()?;
            let home =
                env::var_os("HOME").ok_or_else(|| io::Error::other("missing home directory"))?;
            if app.starts_with("/Applications")
                || app.starts_with(Path::new(&home).join("Applications"))
            {
                return Err(io::Error::other("idle requires a prepared test copy"));
            }
            let plist = app.join("Contents/Info.plist");
            let value = Command::new("/usr/bin/plutil")
                .args(["-extract", "LSUIElement", "raw"])
                .arg(plist)
                .output()?;
            if !value.status.success() || value.stdout.trim_ascii() != b"true" {
                return Err(io::Error::other(
                    "idle requires a prepared LSUIElement test copy",
                ));
            }
            prepared = Some(app);
            Gate::Idle(positive("IDLE_MIN", 5)? as f64 * 60.)
        }
        _ => return Err(io::Error::other("unknown GATE, use lock or idle")),
    };
    let mut command = match args.next() {
        Some(program) => {
            let mut c = Command::new(program);
            c.args(args);
            c
        }
        None => {
            let mut c = Command::new("npm");
            c.arg("test");
            c
        }
    };
    if let Some(app) = prepared {
        command.env("HPS_APP_PATH", app);
    }
    command
        .current_dir(dir)
        .env("HPS_QUIET", OsString::from("1"))
        .env_remove("HPS_QUIET_NO_HIDE");
    let cancel = Arc::new(AtomicBool::new(false));
    for sig in [libc::SIGTERM, libc::SIGHUP, libc::SIGINT] {
        signal_hook::flag::register(sig, Arc::clone(&cancel))?;
    }
    eprintln!("Waiting for Studio test gate {gate:?}");
    supervise(command, gate, poll, &cancel, session)
}
fn main() -> ExitCode {
    match run() {
        Ok(code) => ExitCode::from(code),
        Err(e) => {
            eprintln!("Studio quiet gate: {e}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const LOCKED: Session = Session {
        locked: true,
        idle: 400.,
    };
    const IDLE: Session = Session {
        locked: false,
        idle: 400.,
    };
    const RETURNED: Session = Session {
        locked: false,
        idle: 0.,
    };
    fn shell(script: &str) -> Command {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", script]);
        cmd
    }
    fn run_test(
        cmd: Command,
        gate: Gate,
        observe: impl FnMut() -> io::Result<Session>,
    ) -> io::Result<u8> {
        supervise(
            cmd,
            gate,
            Duration::from_millis(10),
            &AtomicBool::new(false),
            observe,
        )
    }
    #[test]
    fn gate_must_open_before_start() {
        assert!(!Gate::Idle(300.).ready(LOCKED));
        assert!(!Gate::Idle(300.).ready(RETURNED));
        assert!(!Gate::Lock.ready(IDLE));
        let mut calls = 0;
        let code = run_test(shell("exit 17"), Gate::Lock, || {
            calls += 1;
            Ok(if calls <= 2 { RETURNED } else { LOCKED })
        })
        .unwrap();
        assert_eq!(code, 17);
        assert!(calls >= 3);
    }
    #[test]
    fn no_probe_or_cancellation_cannot_start() {
        let missing = Command::new("/path-does-not-exist/no-command");
        let err = run_test(missing, Gate::Lock, || Err(io::Error::other("no probe"))).unwrap_err();
        assert_eq!(err.to_string(), "no probe");
        assert_eq!(
            supervise(
                shell("exit 1"),
                Gate::Lock,
                Duration::from_secs(1),
                &AtomicBool::new(true),
                || panic!("cancelled")
            )
            .unwrap(),
            130
        );
    }
    #[test]
    fn abort_only_owned_group() {
        let mut other = Command::new("/bin/sleep").arg("5").spawn().unwrap();
        let marker = env::temp_dir().join(format!("quiet-{}-worker", std::process::id()));
        let mut cmd = shell("(sleep 0.8; echo orphan > \"$1\") & wait");
        cmd.arg("test").arg(&marker);
        let mut calls = 0;
        let result = run_test(cmd, Gate::Idle(300.), || {
            calls += 1;
            Ok(if calls <= 6 { IDLE } else { RETURNED })
        });
        thread::sleep(Duration::from_millis(800));
        let owned_survived = marker.exists();
        let _ = std::fs::remove_file(marker);
        let other_alive = other.try_wait().unwrap().is_none();
        let _ = other.kill();
        other.wait().unwrap();
        assert_eq!(result.unwrap(), 75);
        assert!(other_alive);
        assert!(!owned_survived)
    }
    #[test]
    fn unlock_returns_three() {
        let mut count = 0;
        let result = run_test(shell("sleep 3"), Gate::Lock, || {
            count += 1;
            Ok(if count == 1 { LOCKED } else { RETURNED })
        });
        assert_eq!(result.unwrap(), 3)
    }
    #[test]
    fn losing_probe_after_admission_aborts() {
        let mut first = true;
        let err = run_test(shell("sleep 3"), Gate::Lock, || {
            if first {
                first = false;
                Ok(LOCKED)
            } else {
                Err(io::Error::other("lost session"))
            }
        })
        .unwrap_err();
        assert_eq!(err.to_string(), "lost session")
    }
    #[test]
    fn suite_exit_does_not_leave_its_background_job() {
        let marker = env::temp_dir().join(format!("quiet-{}-leftover", std::process::id()));
        let mut cmd = shell("(sleep 0.7; echo orphan > \"$1\") & exit 7");
        cmd.arg("test").arg(&marker);
        let result = run_test(cmd, Gate::Lock, || Ok(LOCKED));
        thread::sleep(Duration::from_millis(850));
        let existed = marker.exists();
        let _ = std::fs::remove_file(marker);
        assert_eq!(result.unwrap(), 7);
        assert!(!existed);
    }
    #[test]
    fn cancellation_while_running() {
        let cancel = AtomicBool::new(false);
        let mut count = 0;
        let result = supervise(
            shell("sleep 3"),
            Gate::Lock,
            Duration::from_millis(20),
            &cancel,
            || {
                count += 1;
                if count >= 2 {
                    cancel.store(true, Ordering::Relaxed);
                }
                Ok(LOCKED)
            },
        );
        assert_eq!(result.unwrap(), 130);
    }
}
