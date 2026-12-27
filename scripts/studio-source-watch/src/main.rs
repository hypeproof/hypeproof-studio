//! Emit hints, never filenames. The launcher confirms its own input snapshot.
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    env,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::Duration,
};

const SWEEP: Duration = Duration::from_secs(60);
const SETTLE: Duration = Duration::from_millis(300);

fn relevant(root: &Path, event: &Event) -> bool {
    if event.need_rescan() {
        return true;
    }
    if matches!(event.kind, EventKind::Access(_)) {
        return false;
    }
    event.paths.is_empty()
        || event.paths.iter().any(|path| {
            let Ok(rel) = path.strip_prefix(root) else {
                // A backend may return paths with a different drive prefix.
                return true;
            };
            rel.starts_with("src")
                || rel.starts_with("webview-ui/src")
                || [
                    "package.json",
                    "webview-ui/package.json",
                    "webview-ui/vite.config.ts",
                ]
                .iter()
                .any(|name| rel == Path::new(name))
        })
}

type Sources = [Option<Identity>; 2];

fn subscribe(
    root: &Path,
    roots: &mut Sources,
) -> notify::Result<(RecommendedWatcher, mpsc::Receiver<()>)> {
    use RecursiveMode::*;
    let (tx, rx) = mpsc::sync_channel(1);
    let filter = root.to_path_buf();
    let mut watcher = RecommendedWatcher::new(
        move |event: notify::Result<Event>| {
            match event {
                Ok(e) if relevant(&filter, &e) => {
                    let _ = tx.try_send(());
                }
                Err(_) => std::process::exit(1), // launcher switches to polling on EOF
                _ => {}
            }
        },
        Config::default().with_follow_symlinks(false),
    )?;
    for (dir, id) in [root, &root.join("webview-ui")].into_iter().zip(roots) {
        watcher.watch(dir, NonRecursive)?;
        // The launcher accepts a checkout with either source tree absent.
        // Keep watching its parent until it returns. Do not swallow unrelated
        // errors such as permission failures or inotify exhaustion.
        if id.is_none() {
            continue;
        }
        let src = dir.join("src");
        if let Err(e) = watcher.watch(&src, Recursive) {
            let missing = match &e.kind {
                notify::ErrorKind::PathNotFound => true,
                notify::ErrorKind::Io(err) => err.kind() == io::ErrorKind::NotFound,
                _ => false,
            };
            if !missing {
                return Err(e);
            }
            *id = None;
        }
    }
    Ok((watcher, rx))
}

// A branch switch can replace an entire directory between two hints. A
// recursive registration on the former directory cannot cover its successor.
#[cfg(unix)]
type Identity = (u64, u64);
#[cfg(not(unix))]
type Identity = ();

fn source_roots(root: &Path) -> io::Result<Sources> {
    let identity = |name: &str| match std::fs::metadata(root.join(name)) {
        #[cfg(unix)]
        Ok(meta) => {
            use std::os::unix::fs::MetadataExt;
            Ok(Some((meta.dev(), meta.ino())))
        }
        #[cfg(not(unix))]
        Ok(_) => Ok(Some(())),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    };
    Ok([identity("src")?, identity("webview-ui/src")?])
}

fn observe(root: PathBuf) -> Result<(), Box<dyn std::error::Error>> {
    let mut signal = "ready";
    loop {
        let mut roots = source_roots(&root)?;
        let (_watcher, rx) = match subscribe(&root, &mut roots) {
            Ok(pair) => pair,
            #[cfg(target_os = "linux")]
            Err(e) if polling::capacity(&e) => {
                eprintln!("File watch capacity reached. Using Rust metadata scans.");
                return Ok(polling::run(&root, signal)?);
            }
            Err(e) => return Err(e.into()),
        };
        // With a missing tree, check just the two directory identities once a
        // second in case the backend missed its creation. Never request a full
        // launcher scan just because a directory is still absent.
        let wait = if roots.contains(&None) {
            Duration::from_secs(1)
        } else {
            SWEEP
        };
        let mut out = io::stdout().lock();
        writeln!(out, "{signal}")?;
        out.flush()?;
        signal = "check";
        let mut last = std::time::Instant::now();
        loop {
            let hint = match rx.recv_timeout(wait) {
                Ok(()) => {
                    // Fixed window, so an endless stream cannot defer work forever.
                    thread::sleep(SETTLE);
                    let _ = rx.try_recv();
                    true
                }
                Err(RecvTimeoutError::Timeout) => false,
                Err(RecvTimeoutError::Disconnected) => return Err("watcher disconnected".into()),
            };
            if source_roots(&root)? != roots {
                // Drop old registrations before subscribing again. The first
                // check after registration also covers edits during the gap.
                break;
            }
            if hint || last.elapsed() >= SWEEP {
                writeln!(out, "check")?;
                out.flush()?;
                last = std::time::Instant::now();
            }
        }
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = PathBuf::from(
        env::args_os()
            .nth(1)
            .ok_or("expected extension directory")?,
    );
    // Only the launcher holds the write end. A killed parent cannot orphan a watcher.
    thread::spawn(|| {
        let _ = io::stdin().read_exact(&mut [0]);
        std::process::exit(0);
    });
    observe(root)
}

// Linux shares the inotify instance quota across a user's processes. On
// exhaustion, take one metadata snapshot per second in this process. Do not
// retry subscriptions. Keep the same periodic check as the event backend.
#[cfg(any(target_os = "linux", all(test, unix)))]
mod polling {
    use super::*;
    use std::{collections::BTreeMap, fs, os::unix::fs::MetadataExt};

    pub fn capacity(err: &notify::Error) -> bool {
        match &err.kind {
            notify::ErrorKind::MaxFilesWatch => true,
            // Linux ENFILE, EMFILE (includes inotify_init quota), ENOSPC.
            notify::ErrorKind::Io(e) => matches!(e.raw_os_error(), Some(23 | 24 | 28)),
            _ => false,
        }
    }

    type Snapshot = BTreeMap<PathBuf, (u64, u64, i64, i64)>;
    pub fn snapshot(root: &Path) -> io::Result<Snapshot> {
        let mut files = Snapshot::new();
        let mut pending: Vec<_> = [
            "src",
            "webview-ui/src",
            "package.json",
            "webview-ui/package.json",
            "webview-ui/vite.config.ts",
        ]
        .iter()
        .map(|p| root.join(p))
        .collect();
        while let Some(path) = pending.pop() {
            let meta = match fs::symlink_metadata(&path) {
                Ok(meta) => meta,
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e),
            };
            if meta.is_dir() {
                for entry in fs::read_dir(path)? {
                    pending.push(entry?.path());
                }
            } else {
                // Follow individual source file links, never directory links.
                let meta = if meta.is_symlink() {
                    match fs::metadata(&path) {
                        Ok(target) => target,
                        Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                        Err(e) => return Err(e),
                    }
                } else {
                    meta
                };
                if meta.is_file() {
                    files.insert(
                        path,
                        (meta.ino(), meta.len(), meta.mtime(), meta.mtime_nsec()),
                    );
                }
            }
        }
        Ok(files)
    }

    // The launcher switches to Python polling after 65 seconds of silence.
    // Count elapsed time, not scan iterations, so scan cost does not accumulate.
    fn check_due(previous: &Snapshot, current: &Snapshot, quiet: Duration) -> bool {
        quiet >= SWEEP || previous != current
    }

    #[cfg(target_os = "linux")]
    pub fn run(root: &Path, signal: &str) -> io::Result<()> {
        let mut before = snapshot(root)?;
        let mut out = io::stdout().lock();
        writeln!(out, "{signal}")?;
        out.flush()?;
        let mut last_signal = std::time::Instant::now();
        loop {
            thread::sleep(Duration::from_secs(1));
            let now = snapshot(root)?;
            if check_due(&before, &now, last_signal.elapsed()) {
                before = now;
                writeln!(out, "check")?;
                out.flush()?;
                last_signal = std::time::Instant::now();
            }
        }
    }

    #[test]
    fn quiet_scans_signal_before_the_launcher_deadline() {
        let empty = Snapshot::new();
        assert!(!check_due(&empty, &empty, Duration::from_secs(1)));
        assert!(!check_due(&empty, &empty, SWEEP - Duration::from_millis(1)));
        assert!(check_due(&empty, &empty, SWEEP));
        // First scan after the deadline can be almost one poll interval late.
        assert!(check_due(&empty, &empty, Duration::from_secs(61)));
        let changed = Snapshot::from([(PathBuf::from("src/a"), (1, 1, 1, 1))]);
        assert!(check_due(&empty, &changed, Duration::ZERO));
        assert!(check_due(&changed, &empty, Duration::ZERO));
    }

    #[test]
    fn fallback_is_limited_to_capacity_errors() {
        for code in [23, 24, 28] {
            assert!(capacity(&notify::Error::io(io::Error::from_raw_os_error(
                code
            ))));
        }
        assert!(!capacity(&notify::Error::io(io::Error::from_raw_os_error(
            13
        ))));
    }

    #[test]
    fn detects_changes_and_ignores_outputs_and_directory_links() {
        let root = env::temp_dir().join(format!(
            "watch-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        fs::create_dir(root.join("src")).unwrap();
        fs::create_dir(root.join("dist")).unwrap();
        std::os::unix::fs::symlink(&root, root.join("src/cycle")).unwrap();
        fs::write(root.join("dist/out"), "output").unwrap();
        let empty = snapshot(&root).unwrap();
        assert!(empty.is_empty());
        let file = root.join("src/source.ts");
        fs::write(&file, "original").unwrap();
        let first = snapshot(&root).unwrap();
        assert_eq!(first.len(), 1);
        fs::write(root.join("replacement"), "original").unwrap();
        fs::rename(root.join("replacement"), &file).unwrap();
        assert_ne!(snapshot(&root).unwrap(), first);
        fs::remove_file(file).unwrap();
        assert_eq!(snapshot(&root).unwrap(), empty);
        fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filter_dependencies_and_outputs() {
        let root = Path::new("chat");
        for name in [
            "node_modules/sdk/index.js",
            "webview-ui/dist/main.js",
            "src-other/x",
            "package.json.bak",
        ] {
            assert!(!relevant(
                root,
                &Event::new(EventKind::Any).add_path(root.join(name))
            ));
        }
        for name in [
            "src/one.ts",
            "webview-ui/src/new/file",
            "webview-ui/vite.config.ts",
            "package.json",
            "webview-ui/package.json",
        ] {
            assert!(relevant(
                root,
                &Event::new(EventKind::Any).add_path(root.join(name))
            ));
        }
    }
    #[test]
    fn rename_matches_either_side_and_reads_are_ignored() {
        let root = Path::new("chat");
        let event = Event::new(EventKind::Any)
            .add_path(root.join("tmp"))
            .add_path(root.join("src/a"));
        assert!(relevant(root, &event));
        assert!(!relevant(
            root,
            &Event::new(EventKind::Access(notify::event::AccessKind::Read))
                .add_path(root.join("src/a"))
        ));
    }
}
