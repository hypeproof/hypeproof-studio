//! Own one headless browser until the Node smoke closes its private stdin pipe.
use super::{cleanup, finished};
use std::{
    env,
    ffi::OsString,
    fs,
    io::{self, Write},
    os::unix::{ffi::OsStringExt, fs::MetadataExt, process::CommandExt},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

// The pipe carries no data. Input, EOF and a lost pipe all revoke ownership.
fn stopping(cancel: &AtomicBool, millis: i32) -> io::Result<bool> {
    if cancel.load(Ordering::Relaxed) {
        return Ok(true);
    }
    let mut fd = libc::pollfd {
        fd: libc::STDIN_FILENO,
        events: libc::POLLIN,
        revents: 0,
    };
    // SAFETY: fd is one writable pollfd and remains alive for this call.
    match unsafe { libc::poll(&mut fd, 1, millis) } {
        -1 => {
            let error = io::Error::last_os_error();
            if error.kind() != io::ErrorKind::Interrupted {
                return Err(error);
            }
        }
        0 => (),
        _ => return Ok(true),
    }
    Ok(cancel.load(Ordering::Relaxed))
}

fn watch(child: &Child, profile: &Path, cancel: &AtomicBool) -> io::Result<u8> {
    let portfile = profile.join("DevToolsActivePort");
    let start = Instant::now();
    let mut ready = false;
    loop {
        if finished(child)? {
            // After attachment a smoke may deliberately quit or crash the
            // browser. Its assertions decide the result, not the cleanup API.
            if ready {
                return Ok(0);
            }
            return Err(io::Error::other("headless browser exited before startup"));
        }
        if !ready {
            if let Some(port) = fs::read_to_string(&portfile)
                .ok()
                .and_then(|s| s.split_once('\n')?.0.trim().parse::<u16>().ok())
                .filter(|n| *n > 0)
            {
                let mut out = io::stdout().lock();
                writeln!(out, "{port}")?;
                out.flush()?;
                ready = true;
            } else if start.elapsed() >= Duration::from_secs(30) {
                return Ok(75);
            }
        }
        if stopping(cancel, if ready { 500 } else { 100 })? {
            return Ok(0);
        }
    }
}

fn stop(child: &mut Child) -> io::Result<()> {
    // Keep the leader unreaped through the last group signal. Give Chromium
    // a chance to flush its files before stopping any surviving helpers.
    // SAFETY: this is our unreaped child and owns a private group.
    if unsafe { libc::kill(child.id() as i32, libc::SIGTERM) } != 0 {
        let err = io::Error::last_os_error();
        if err.raw_os_error() != Some(libc::ESRCH) {
            return Err(err);
        }
    }
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(5) && !finished(child)? {
        thread::sleep(Duration::from_millis(10));
    }
    cleanup(child, false)?;
    Ok(())
}

pub fn run(mut args: impl Iterator<Item = OsString>) -> io::Result<u8> {
    let bin = args
        .next()
        .ok_or_else(|| io::Error::other("missing headless executable"))?;
    let args: Vec<_> = args.collect();
    if args
        .iter()
        .any(|a| a.as_encoded_bytes().starts_with(b"--user-data-dir"))
    {
        return Err(io::Error::other("browser profile is private"));
    }
    let cancel = Arc::new(AtomicBool::new(false));
    for sig in [libc::SIGTERM, libc::SIGHUP, libc::SIGINT] {
        signal_hook::flag::register(sig, Arc::clone(&cancel))?;
    }
    if stopping(&cancel, 0)? {
        return Ok(0);
    }
    // Full Chromium writes SingletonSocket under TMPDIR independently
    // of the user data directory. Leave space for its Unix socket name.
    let mut root = env::temp_dir();
    if cfg!(target_os = "linux") && root.as_os_str().len() > 37 {
        root = "/tmp".into();
    }
    let mut template = root.join("hp-headless-XXXXXX").into_os_string().into_vec();
    template.push(0);
    // SAFETY: the writable template ends with six X bytes and a NUL.
    if unsafe { libc::mkdtemp(template.as_mut_ptr().cast()) }.is_null() {
        return Err(io::Error::last_os_error());
    }
    template.pop();
    let profile = std::path::PathBuf::from(OsString::from_vec(template));
    let own = fs::symlink_metadata(&profile)?;
    let mut flag = OsString::from("--user-data-dir=");
    let data = profile.join("data");
    if let Err(error) = fs::create_dir(&data) {
        fs::remove_dir(&profile)?;
        return Err(error);
    }
    flag.push(&data);
    let result = match Command::new(bin)
        .args(args)
        .env("TMPDIR", &profile)
        .arg(flag)
        .arg("about:blank")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
    {
        Err(e) => Err(e),
        Ok(mut child) => {
            let status = watch(&child, &data, &cancel);
            stop(&mut child)?;
            status
        }
    };
    for attempt in 0..=7 {
        let current = fs::symlink_metadata(&profile)?;
        if current.dev() != own.dev() || current.ino() != own.ino() || !current.is_dir() {
            return Err(io::Error::other("browser profile changed during run"));
        }
        match fs::remove_dir_all(&profile) {
            Ok(()) => break,
            Err(e) if e.kind() == io::ErrorKind::DirectoryNotEmpty && attempt < 7 => {
                // A final write raced with the walk. Recheck identity before retry.
                thread::sleep(Duration::from_millis(75 * (attempt + 1)));
            }
            Err(e) => return Err(e),
        }
    }
    result
}
