//! One local Linux Docker invocation and its matching in-container supervisor.
use std::{
    env,
    ffi::OsString,
    fs::{self, File, TryLockError},
    io,
    os::unix::process::ExitStatusExt,
    path::Path,
    process::{Command, ExitCode, ExitStatus, Stdio},
    thread,
    time::Duration,
};

const CANCELLED: u8 = 125;

fn exit_code(status: ExitStatus) -> u8 {
    status
        .code()
        .unwrap_or_else(|| 128 + status.signal().unwrap_or(1)) as u8
}

fn hold(path: &Path, args: &[OsString]) -> io::Result<u8> {
    // Only remove a lease we created ourselves. The descriptor is
    // close-on-exec. Even SIGKILL of this supervisor drops the exclusive lock.
    let lease = File::create_new(path)?;
    lease.try_lock()?;
    let status = Command::new("docker").args(args).status();
    // The bind mount pins the inode, not this directory entry.
    fs::remove_file(path)?;
    Ok(exit_code(status?))
}

fn running(lease: &File) -> io::Result<bool> {
    match lease.try_lock_shared() {
        Err(TryLockError::WouldBlock) => Ok(true),
        Err(TryLockError::Error(err)) => Err(err),
        Ok(()) => Ok(false),
    }
}

fn watch(lease: &File, args: &[OsString]) -> io::Result<u8> {
    if !running(lease)? {
        return Ok(CANCELLED);
    }
    let mut child = Command::new(&args[0])
        .args(&args[1..])
        .stdin(Stdio::null())
        .spawn()?;
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(exit_code(status));
        }
        thread::sleep(Duration::from_millis(250));
        if !running(lease)? {
            // This guard is the main command under Docker --init. Its exit
            // also tears down grandchildren in this private PID namespace.
            let _ = child.kill();
            child.wait()?;
            return Ok(CANCELLED);
        }
    }
}

fn run() -> io::Result<u8> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let [mode, path, command @ ..] = args.as_slice() else {
        return Err(io::Error::other("expected mode and lease file"));
    };
    if command.is_empty() {
        return Err(io::Error::other("expected a command"));
    }
    if mode == "hold" {
        hold(Path::new(path), command)
    } else if mode == "watch" {
        watch(&File::open(path)?, command)
    } else {
        Err(io::Error::other("unknown browser guard mode"))
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(code) => ExitCode::from(code),
        Err(err) => {
            eprintln!("studio-browser-guard: {err}");
            ExitCode::from(CANCELLED)
        }
    }
}
