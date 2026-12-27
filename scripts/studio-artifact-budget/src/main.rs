//! Read-only budget check for CI evidence, including hidden files.
use std::{
    collections::HashSet,
    env, fs, io,
    path::{Component, Path, PathBuf},
    process::ExitCode,
};
const MAX_BYTES: u128 = 128 * 1024 * 1024;
const MAX_FILES: usize = 10_000;

fn key(path: &Path) -> io::Result<PathBuf> {
    // Match abspath, without following links or treating hard links as duplicates.
    let mut out = PathBuf::new();
    let absolute = if path.is_absolute() {
        path.to_owned()
    } else {
        env::current_dir()?.join(path)
    };
    for part in absolute.components() {
        match part {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            _ => out.push(part),
        }
    }
    Ok(out)
}

fn check(roots: Vec<PathBuf>, max_files: usize, max_bytes: u128) -> Result<(usize, u128), String> {
    let mut seen = HashSet::new();
    let (mut count, mut bytes) = (0, 0);
    // Each input may start below a symlink. Children come only from directories
    // checked here. Check each child with lstat, and recheck directory ancestors
    // before descending, instead of restatting the whole chain for each leaf.
    let mut pending: Vec<_> = roots.into_iter().map(|path| (path, true)).collect();
    while let Some((path, input)) = pending.pop() {
        if input && path.ancestors().skip(1).any(Path::is_symlink) {
            return Err(format!("symlink evidence path: {}", path.display()));
        }
        let info = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("{}: {e}", path.display())),
        };
        if info.is_symlink() || (info.is_dir() && path.ancestors().skip(1).any(Path::is_symlink)) {
            return Err(format!("symlink evidence path: {}", path.display()));
        }
        let absolute = key(&path).map_err(|e| e.to_string())?;
        let overhead = 1024 + 2 * absolute.as_os_str().as_encoded_bytes().len() as u128;
        if !seen.insert(absolute) {
            continue;
        }
        if info.is_dir() {
            for entry in fs::read_dir(&path).map_err(|e| format!("{}: {e}", path.display()))? {
                pending.push((entry.map_err(|e| e.to_string())?.path(), false));
            }
        } else if info.is_file() {
            count += 1;
            bytes += u128::from(info.len()) + overhead;
            if count > max_files || bytes > max_bytes {
                return Err(format!("evidence exceeds upload budget: {count} files, {bytes} bytes; investigate without truncating evidence"));
            }
        } else {
            return Err(format!("non-regular evidence: {}", path.display()));
        }
    }
    Ok((count, bytes))
}

fn main() -> ExitCode {
    let mut paths = Vec::new();
    let mut options = true;
    for arg in env::args_os().skip(1) {
        if options && arg == "--" {
            options = false;
            continue;
        }
        if options && (arg == "-h" || arg == "--help") {
            println!("Usage: studio-artifact-budget [--] PATH ...");
            return ExitCode::SUCCESS;
        }
        if options && arg.to_string_lossy().starts_with('-') && arg != "-" {
            eprintln!("Unknown option: {}", arg.to_string_lossy());
            return ExitCode::from(2);
        }
        // Pathlib removes trailing separators, even on a symlink.
        paths.push(if arg.is_empty() {
            PathBuf::from(".")
        } else {
            Path::new(&arg).components().collect::<PathBuf>()
        });
    }
    if paths.is_empty() {
        eprintln!("Expected evidence paths");
        return ExitCode::from(2);
    }
    match check(paths, MAX_FILES, MAX_BYTES) {
        Ok((count, total)) => {
            println!("Evidence budget OK: {count} files, {total} accounted bytes / {MAX_BYTES}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("Evidence upload blocked: {error}");
            ExitCode::FAILURE
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_boundary_and_duplicates() {
        let file = PathBuf::from("Cargo.toml");
        let expected = fs::metadata(&file).unwrap().len() as u128
            + 1024
            + 2 * key(&file).unwrap().as_os_str().as_encoded_bytes().len() as u128;
        let list = vec![file.clone(), file, PathBuf::from("src/../Cargo.toml")];
        assert_eq!(check(list.clone(), 1, expected), Ok((1, expected)));
        assert!(check(list.clone(), 0, expected).is_err());
        assert!(check(list, 1, expected - 1).is_err());
    }
}
