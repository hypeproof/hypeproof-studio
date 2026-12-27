//! Stream the native SDK tarball. Generation needs both fields, an
//! independent check needs SHA-256 only.
use ring::digest::{Context, SHA256, SHA512};
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, Read},
    path::Path,
};

pub fn measure(path: &Path, manifest: bool) -> io::Result<Value> {
    let expected = fs::symlink_metadata(path)?;
    if !expected.is_file() {
        return Err(io::Error::other("SDK seed must be a regular file"));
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
    if !opened.is_file() || expected.len() != opened.len() {
        return Err(io::Error::other("SDK seed changed before reading"));
    }
    let size = opened.len();
    let result = stream(&mut file, size, manifest)?;
    if file.metadata()?.len() != size {
        return Err(io::Error::other("SDK seed size changed"));
    }
    Ok(result)
}

fn stream(input: impl Read, size: u64, manifest: bool) -> io::Result<Value> {
    let mut reader = input.take(size.saturating_add(1));
    let mut buf = [0; 64 * 1024];
    let mut sha256 = Context::new(&SHA256);
    let mut sha512 = manifest.then(|| Context::new(&SHA512));
    let mut total = 0;
    loop {
        let count = reader.read(&mut buf)?;
        if count == 0 {
            break;
        }
        total += count as u64;
        sha256.update(&buf[..count]);
        if let Some(ctx) = sha512.as_mut() {
            ctx.update(&buf[..count]);
        }
    }
    if total != size {
        return Err(io::Error::other("SDK seed size changed"));
    }
    Ok(
        json!({"size":size,"sha256":super::vendor::hex(sha256.finish()),
        "sha512":sha512.map(|ctx|super::vendor::hex(ctx.finish()))}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn streamed_fields_and_check_only_mode() {
        for size in [0, 1, 65535, 65536, 65537, 131075] {
            let input = vec![0x81; size];
            for manifest in [false, true] {
                let v = stream(&input[..], size as u64, manifest).unwrap();
                assert_eq!(v["size"], size);
                assert_eq!(
                    v["sha256"],
                    crate::vendor::hex(ring::digest::digest(&SHA256, &input))
                );
                if manifest {
                    assert_eq!(
                        v["sha512"],
                        crate::vendor::hex(ring::digest::digest(&SHA512, &input))
                    );
                } else {
                    assert!(v["sha512"].is_null());
                }
            }
        }
    }
    #[test]
    fn detects_change_and_bounds_growing_reads() {
        let mut bytes = &b"abcdef"[..];
        assert!(stream(&mut bytes, 2, true).is_err());
        assert_eq!(bytes, b"def");
        assert!(stream(&b"abc"[..], 4, false).is_err());
    }
}
