//! Linux CI only. Use the actual runner, image and bind mount after prepare.
#[cfg(target_os = "linux")]
#[test]
#[ignore = "requires a disposable hosted Linux runner and the prepared Playwright image"]
fn killed_runner_stops_the_container() {
    use std::{env, fs, path::Path, process::Command, thread, time::Duration};
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let work = root.join(format!("cancel-{}", std::process::id()));
    fs::create_dir(&work).unwrap();
    let mut runner = Command::new("bash")
        .arg(root.join("../run-playwright-ci.sh"))
        .current_dir(&work)
        .args(["run", "node", "-e", r#"
            const fs = require('node:fs');
            const {spawn} = require('node:child_process');
            spawn(process.execPath, ['-e', 'setTimeout(() => require("node:fs").writeFileSync("child", "late"), 2500)'],
                  {detached: true, stdio: 'ignore'});
            fs.writeFileSync('ready', 'running');
            setTimeout(() => fs.writeFileSync('parent', 'late'), 2500);
        "#])
        .spawn()
        .unwrap();
    let ready = work.join("ready");
    for _ in 0..200 {
        if ready.exists() || runner.try_wait().unwrap().is_some() {
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    let started = ready.exists();
    if runner.try_wait().unwrap().is_none() {
        runner.kill().unwrap();
    }
    let status = runner.wait().unwrap();
    thread::sleep(Duration::from_secs(4));
    let late = work.join("parent").exists() || work.join("child").exists();
    fs::remove_dir_all(work).unwrap();
    assert!(started, "the test command never reported readiness");
    assert!(!status.success(), "the runner was not cancelled");
    assert!(!late, "a cancelled command or its descendant kept writing");
}
