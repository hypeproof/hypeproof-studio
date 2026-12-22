#![cfg(unix)]
use std::{
    fs,
    io::{BufRead, BufReader},
    os::unix::fs::PermissionsExt,
    process::{Command, Stdio},
    thread,
    time::Duration,
};

#[test]
fn owner_pipe_closure_stops_the_group_and_removes_only_its_private_profile() {
    let root = std::path::Path::new("/tmp").join(format!("quiet-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let browser = root.join("fixture");
    fs::write(
        &browser,
        r#"#!/bin/sh
set -eu
dir=${1#--user-data-dir=}
test -d "$dir"
test "$dir" = "$TMPDIR/data"
echo socket > "$TMPDIR/SingletonSocket"
(trap '' TERM; sleep 1; echo late > "$EXTERNAL/late") &
printf '8123\n/mock\n' > "$dir/DevToolsActivePort"
exec sleep 20
"#,
    )
    .unwrap();
    fs::set_permissions(&browser, fs::Permissions::from_mode(0o700)).unwrap();
    let run = || {
        Command::new(env!("CARGO_BIN_EXE_studio-quiet"))
            .env("EXTERNAL", &root)
            .env("TMPDIR", &root)
            .arg("--headless-session")
            .arg(&browser)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap()
    };
    let mut first = run();
    let mut second = run();
    for child in [&mut first, &mut second] {
        let mut s = String::new();
        BufReader::new(child.stdout.take().unwrap())
            .read_line(&mut s)
            .unwrap();
        assert_eq!(s, "8123\n");
    }
    drop(first.stdin.take());
    assert!(first.wait().unwrap().success());
    assert!(second.try_wait().unwrap().is_none());
    assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
    drop(second.stdin.take());
    assert!(second.wait().unwrap().success());
    thread::sleep(Duration::from_millis(1100));
    assert!(!root.join("late").exists());
    assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
    fs::remove_file(browser).unwrap();
    fs::remove_dir(root).unwrap();
}
