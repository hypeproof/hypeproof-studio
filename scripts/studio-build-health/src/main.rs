//! Build checkout ownership, extension stream patching and macOS process state.
mod branding;
mod readiness;
mod seed;
mod vendor;
use serde_json::Value;
use std::{env, fs, io, path::Path, process::ExitCode};

#[cfg(unix)]
fn reserve() -> io::Result<u8> {
    // SAFETY: fd 9 is opened on the checkout by the shell, which retains
    // the same open file description until the build ends.
    let rc = unsafe { libc::flock(9, libc::LOCK_EX | libc::LOCK_NB) };
    if rc == 0 {
        return Ok(0);
    }
    let error = io::Error::last_os_error();
    if error.kind() == io::ErrorKind::WouldBlock {
        Ok(75)
    } else {
        Err(error)
    }
}

#[cfg(unix)]
fn reserve_path(path: &Path) -> io::Result<u8> {
    use std::os::unix::fs::MetadataExt;
    let lease = fs::symlink_metadata(path)?;
    use std::os::fd::FromRawFd;
    // SAFETY: dup validates the inherited number and returns a new descriptor.
    let copy = unsafe { libc::dup(9) };
    if copy < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: only this File owns the duplicate. The shell retains fd 9.
    let held = unsafe { fs::File::from_raw_fd(copy) }.metadata()?;
    if !lease.is_file() || lease.dev() != held.dev() || lease.ino() != held.ino() {
        return Err(io::Error::other("wrong Studio build descriptor"));
    }
    // Never trust an environment variable or matching filename as proof.
    reserve()
}

#[cfg(target_os = "macos")]
fn ended(pid: i32) -> io::Result<bool> {
    if pid < 1 {
        return Err(io::Error::other("positive PID required"));
    }
    let mut info = std::mem::MaybeUninit::<libc::proc_bsdinfo>::uninit();
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as i32;
    // SAFETY: PROC_PIDTBSDINFO fills exactly the declared struct on success.
    let n = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            size,
        )
    };
    if n <= 0 {
        let e = io::Error::last_os_error();
        if e.raw_os_error() == Some(libc::ESRCH) {
            return Ok(true);
        }
        return Err(e);
    }
    if n != size {
        return Err(io::Error::other("incomplete process status"));
    }
    // SAFETY: the kernel returned the complete record above.
    let observed = unsafe { info.assume_init() };
    if observed.pbi_pid != pid as u32 {
        return Err(io::Error::other("unexpected PID"));
    }
    Ok(observed.pbi_status == libc::SZOMB)
}

fn patch(source: &str, data: &Value) -> io::Result<Option<String>> {
    let part = |key: &str| {
        data[key]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or_else(|| io::Error::other("missing patch input"))
    };
    let raw = part("limit")?;
    if raw.starts_with('0')
        || !raw.bytes().all(|c| c.is_ascii_digit())
        || !matches!(raw.parse::<u64>(), Ok(1..=9_007_199_254_740_991))
    {
        return Err(io::Error::other("expected a positive safe integer"));
    }
    let anchor = part("helperAnchor")?;
    let new = part("newBlock")?;
    let helper = part("helper")?;
    if source.contains("function mergeExtensionStreamsWithConcurrency(") {
        if source.contains(new) && source.contains(helper) {
            return Ok(None);
        }
        return Err(io::Error::other(
            "inconsistent patch or concurrency; use a clean source",
        ));
    }
    let old = part("oldBlock")?;
    if source.matches(anchor).count() != 1 || source.matches(old).count() != 1 {
        return Err(io::Error::other(
            "expected exactly one helper anchor and extension merge block",
        ));
    }
    Ok(Some(
        source
            .replacen(anchor, &format!("{helper}{anchor}"), 1)
            .replacen(old, new, 1),
    ))
}

fn run() -> io::Result<u8> {
    let mut args = env::args().skip(1);
    match args.next().as_deref() {
        Some("branding") => branding::run(args),
        #[cfg(unix)]
        Some("reserve") => reserve(),
        #[cfg(unix)]
        Some("reserve-path") => {
            let path = args
                .next()
                .ok_or_else(|| io::Error::other("missing lock path"))?;
            reserve_path(Path::new(&path))
        }
        #[cfg(target_os = "macos")]
        Some("ended") => {
            let pid = args
                .next()
                .and_then(|v| v.parse::<i32>().ok())
                .ok_or_else(|| io::Error::other("invalid PID"))?;
            println!("{}", ended(pid)?);
            Ok(0)
        }
        Some("wait-profile") => readiness::run(
            args.next()
                .ok_or_else(|| io::Error::other("profile URL required"))?,
        ),
        Some(mode @ ("seed-manifest" | "seed-check")) => {
            let file = args
                .next()
                .ok_or_else(|| io::Error::other("seed path required"))?;
            println!(
                "{}",
                seed::measure(Path::new(&file), mode == "seed-manifest")?
            );
            Ok(0)
        }
        Some("vendor-manifest") => {
            let root = args
                .next()
                .ok_or_else(|| io::Error::other("vendor path required"))?;
            println!("{}", vendor::manifest(Path::new(&root))?);
            Ok(0)
        }
        Some("patch") => {
            let target = args
                .next()
                .ok_or_else(|| io::Error::other("target required"))?;
            let file = Path::new(&target);
            if !fs::symlink_metadata(file)?.is_file() {
                return Err(io::Error::other("regular target required"));
            }
            let request: Value = serde_json::from_reader(io::stdin().lock())?;
            if let Some(out) = patch(&fs::read_to_string(file)?, &request)? {
                fs::write(file, out)?;
                println!("patched");
            } else {
                println!("unchanged")
            }
            Ok(0)
        }
        _ => Err(io::Error::other("unsupported command or platform")),
    }
}
fn main() -> ExitCode {
    match run() {
        Ok(n) => ExitCode::from(n),
        Err(e) => {
            eprintln!("studio-build-health: {e}");
            ExitCode::from(2)
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pin_shape_and_budget() {
        let mut p = serde_json::json!({"helper":"function mergeExtensionStreamsWithConcurrency(){}","helperAnchor":"anchor","newBlock":"bounded","oldBlock":"parallel","limit":"2"});
        let out = patch("anchor parallel", &p).unwrap().unwrap();
        assert!(out.ends_with("anchor bounded"));
        assert_eq!(patch(&out, &p).unwrap(), None);
        assert!(patch("anchor parallel parallel", &p).is_err());
        for bad in ["0", "-1", "01", "3.2", "9007199254740992"] {
            p["limit"] = Value::from(bad);
            assert!(patch("anchor parallel", &p).is_err());
        }
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn my_process_is_alive() {
        assert!(!ended(std::process::id() as i32).unwrap());
        assert!(ended(-1).is_err());
    }
}
