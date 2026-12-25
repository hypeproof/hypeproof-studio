use std::{
    env,
    fs::{self, File},
    os::unix::fs::PermissionsExt,
    path::PathBuf,
    process::Command,
    thread,
    time::{Duration, Instant},
};

const GUARD: &str = env!("CARGO_BIN_EXE_studio-browser-guard");

struct Case(PathBuf);

impl Case {
    fn new(name: &str) -> Self {
        let path = env::temp_dir().join(format!("studio-browser-{}-{name}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn watch(&self) -> Command {
        let mut cmd = Command::new(GUARD);
        cmd.current_dir(&self.0)
            .args(["watch", "lease", "/bin/sh", "-c"]);
        cmd
    }
}

impl Drop for Case {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn absent_holder_does_not_start_work() {
    let case = Case::new("absent");
    File::create_new(case.0.join("lease")).unwrap();
    let status = case.watch().arg("touch unexpected").status().unwrap();
    assert_eq!(status.code(), Some(125));
    assert!(!case.0.join("unexpected").exists());
}

#[test]
fn dropping_lease_stops_a_running_command() {
    let case = Case::new("cancel");
    let file = File::create_new(case.0.join("lease")).unwrap();
    file.try_lock().unwrap();
    let mut guard = case
        .watch()
        .arg("touch ready; exec /bin/sleep 5")
        .spawn()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(3);
    while !case.0.join("ready").exists() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
    let start = Instant::now();
    drop(file);
    let status = guard.wait().unwrap();
    assert!(case.0.join("ready").exists());
    assert_eq!(status.code(), Some(125));
    assert!(start.elapsed() < Duration::from_secs(2));
}

#[test]
fn runner_preserves_arguments_status_and_other_leases() {
    let case = Case::new("run");
    let fake = case.0.join("docker");
    fs::write(&fake, "#!/bin/sh\nexec \"$@\"\n").unwrap();
    fs::set_permissions(&fake, fs::Permissions::from_mode(0o700)).unwrap();
    let mut command = Command::new(GUARD);
    command.current_dir(&case.0).env("PATH", &case.0).args([
        "hold",
        "lease",
        GUARD,
        "watch",
        "lease",
        "/bin/sh",
        "-c",
        "printf '%s' \"$1\"; exit 17",
        "sh",
        "a b; $HOME",
    ]);
    let result = command.output().unwrap();
    assert_eq!(result.status.code(), Some(17));
    assert_eq!(result.stdout, b"a b; $HOME");
    let lease = case.0.join("lease");
    assert!(!lease.exists());
    fs::write(&lease, "existing").unwrap();
    assert_eq!(command.output().unwrap().status.code(), Some(125));
    assert_eq!(fs::read_to_string(lease).unwrap(), "existing");
}
