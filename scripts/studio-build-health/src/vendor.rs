//! Stream the exact JSON byte sequence of Studio Dev's SDK receipt.
use ring::digest::{Context, Digest, SHA256};
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, Read},
    path::Path,
};

const LIMIT: u64 = 50 * 1024 * 1024;

pub(super) fn hex(hash: Digest) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(hash.as_ref().len() * 2);
    for byte in hash.as_ref() {
        write!(&mut out, "{byte:02x}").expect("writing to a string cannot fail");
    }
    out
}

fn hash_file(path: &Path, meta: &fs::Metadata, buf: &mut [u8]) -> io::Result<String> {
    if meta.len() > LIMIT {
        return Err(io::Error::other("Oversized SDK vendor file"));
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let mut file = options.open(path)?;
    let opened = file.metadata()?;
    if !opened.is_file() {
        return Err(io::Error::other("Unsupported vendor file type"));
    }
    let mut hash = Context::new(&SHA256);
    let mut total = 0;
    loop {
        let n = file.read(buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > LIMIT {
            return Err(io::Error::other("Oversized SDK vendor file"));
        }
        hash.update(&buf[..n]);
    }
    if total != opened.len() || total != meta.len() {
        return Err(io::Error::other("SDK vendor file size changed"));
    }
    Ok(hex(hash.finish()))
}

pub fn manifest(root: &Path) -> io::Result<Value> {
    let mut digest = Context::new(&SHA256);
    digest.update(b"[");
    let mut count: u64 = 0;
    let mut buf = vec![0; 64 * 1024];
    let mut todo = vec![(root.to_owned(), String::new())];
    while let Some((path, relative)) = todo.pop() {
        let meta = fs::symlink_metadata(&path)?;
        if meta.is_symlink() {
            return Err(io::Error::other("Vendor symlinks are not accepted"));
        }
        if meta.is_dir() {
            let mut names = fs::read_dir(&path)?
                .map(|entry| {
                    entry?
                        .file_name()
                        .into_string()
                        .map_err(|_| io::Error::other("Invalid vendor filename"))
                })
                .collect::<io::Result<Vec<_>>>()?;
            // JS Array.sort compares UTF-16 code units *within each directory*.
            // Reverse for the stack, keeping the original depth-first order.
            names.sort_unstable_by(|a, b| b.encode_utf16().cmp(a.encode_utf16()));
            for name in names {
                let child = if relative.is_empty() {
                    name.clone()
                } else {
                    format!("{relative}/{name}")
                };
                todo.push((path.join(name), child));
            }
        } else if meta.is_file() && !relative.is_empty() {
            let hash = hash_file(&path, &meta, &mut buf)?;
            if count != 0 {
                digest.update(b",");
            }
            digest.update(&serde_json::to_vec(&(relative, hash))?);
            count += 1;
        } else {
            return Err(io::Error::other("Unsupported vendor file type"));
        }
    }
    digest.update(b"]");
    Ok(json!({"sha256":hex(digest.finish()),"file_count":count}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn complete_contents_even_with_small_reads() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let expected = ring::digest::digest(&SHA256, &fs::read(&path).unwrap());
        let meta = fs::metadata(&path).unwrap();
        assert_eq!(hash_file(&path, &meta, &mut [0; 3]).unwrap(), hex(expected));
    }

    #[test]
    fn reject_missing_or_non_directory_root() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        assert!(manifest(&root).is_err());
        assert!(manifest(&root.join("missing")).is_err());
    }
}
