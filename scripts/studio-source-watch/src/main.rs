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

fn observe(root: PathBuf) -> Result<(), Box<dyn std::error::Error>> {
    use RecursiveMode::*;
    let (tx, rx) = mpsc::sync_channel(1);
    let filter = root.clone();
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
    for dir in [&root, &root.join("webview-ui")] {
        watcher.watch(dir, NonRecursive)?;
        watcher.watch(&dir.join("src"), Recursive)?;
    }
    let mut out = io::stdout().lock();
    writeln!(out, "ready")?;
    out.flush()?;
    loop {
        match rx.recv_timeout(SWEEP) {
            Ok(()) => {
                // Fixed window, so an endless stream cannot defer work forever.
                thread::sleep(SETTLE);
                let _ = rx.try_recv();
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err("watcher disconnected".into()),
        }
        writeln!(out, "check")?;
        out.flush()?;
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
