//! Run the real helper with an open parent pipe and disposable sources.
use std::{
    fs,
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::mpsc::{channel, Receiver, RecvTimeoutError},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

struct Fixture {
    root: PathBuf,
    child: Child,
    hints: Receiver<String>,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.root);
    }
}

impl Fixture {
    fn start() -> Self {
        let root = std::env::temp_dir().canonicalize().unwrap().join(format!(
            "watch-return-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        for name in ["src", "webview-ui"] {
            fs::create_dir(root.join(name)).unwrap();
        }
        let mut child = Command::new(env!("CARGO_BIN_EXE_studio-source-watch"))
            .arg(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let out = child.stdout.take().unwrap();
        let (tx, hints) = channel();
        thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Self { root, child, hints }
    }
    fn expect(&self, hint: &str) {
        assert_eq!(
            self.hints.recv_timeout(Duration::from_secs(5)).as_deref(),
            Ok(hint)
        );
    }
    fn quiet(&self) {
        assert_eq!(
            self.hints.recv_timeout(Duration::from_millis(1350)),
            Err(RecvTimeoutError::Timeout)
        );
    }
}

#[test]
fn restores_missing_tree_and_watches_deep_edits() {
    let mut test = Fixture::start();
    test.expect("ready");
    test.quiet();
    let src = test.root.join("webview-ui/src");
    // The Linux capacity scanner tracks files, not empty directories. Move
    // a populated tree into place so every backend sees the same change.
    let staged = test.root.join("incoming");
    fs::create_dir_all(staged.join("deep")).unwrap();
    fs::write(staged.join("deep/input.ts"), "first").unwrap();
    fs::rename(&staged, &src).unwrap();
    test.expect("check");
    test.quiet();
    let file = src.join("deep/input.ts");
    fs::write(&file, "created").unwrap();
    test.expect("check");
    // Keep the old directory alive so it cannot share its inode with the new one.
    fs::create_dir_all(staged.join("deep")).unwrap();
    fs::write(staged.join("deep/input.ts"), "created").unwrap();
    fs::rename(&src, test.root.join("old")).unwrap();
    fs::rename(&staged, &src).unwrap();
    test.expect("check");
    test.quiet();
    fs::write(&file, "replacement").unwrap();
    test.expect("check");
    test.child.stdin.take();
    assert_eq!(
        test.hints.recv_timeout(Duration::from_secs(3)),
        Err(RecvTimeoutError::Disconnected)
    );
    assert!(test.child.wait().unwrap().success());
}
