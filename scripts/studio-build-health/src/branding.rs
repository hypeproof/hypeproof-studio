//! One pass per file. Classify each hit against its own adjacent bytes.
use serde_json::Value;
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
};

const SIDE: usize = 64;
const BLOCK: usize = 65536;
const TOKEN: &[u8] = b"codium";

fn adjacent(left: &[u8], right: &[u8], pair: &Value) -> bool {
    let a = pair[0].as_str().unwrap().as_bytes();
    let b = pair[1].as_str().unwrap().as_bytes();
    left.len() >= a.len()
        && left[left.len() - a.len()..].eq_ignore_ascii_case(a)
        && right
            .get(..b.len())
            .is_some_and(|s| s.eq_ignore_ascii_case(b))
}

fn display(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .replace('\0', "")
        .replace('\r', "\\r")
        .replace('\n', "\\n")
}

#[derive(Default)]
struct Findings {
    warning: bool,
    snippets: Vec<String>,
}

fn scan(mut input: impl Read, text: bool, rules: &Value, buf: &mut [u8]) -> io::Result<Findings> {
    let mut found = Findings::default();
    let (mut start, mut used) = (0, 0);
    let ignore = rules["ignore"].as_array().unwrap();
    loop {
        let n = match input.read(&mut buf[used..]) {
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            result => result?,
        };
        if !text && memchr::memchr(0, &buf[used..used + n]).is_some() {
            return Ok(Findings::default());
        }
        used += n;
        // Defer hits near the end until their entire right context is available.
        if n > 0 && used <= 2 * SIDE {
            continue;
        }
        let end = if n == 0 { used } else { used - SIDE };
        if found.snippets.len() == 3 {
            if n == 0 {
                return Ok(found);
            }
            used = 0;
            start = 0;
            continue;
        }
        for pos in memchr::memchr2_iter(b'c', b'C', &buf[start..end]) {
            let i = start + pos;
            let after = i + TOKEN.len();
            if after > used || !buf[i..after].eq_ignore_ascii_case(TOKEN) {
                continue;
            }
            let (left, right) = (&buf[..i], &buf[after..used]);
            if ignore.iter().any(|r| adjacent(left, right, r)) {
                continue;
            }
            if adjacent(left, right, &rules["toast"]) {
                found.warning = true;
                continue;
            }
            let snippet = &buf[i.saturating_sub(50)..used.min(after + 50)];
            found.snippets.push(display(snippet));
            if found.snippets.len() == 3 {
                break;
            }
        }
        if n == 0 || (text && found.snippets.len() == 3) {
            return Ok(found);
        }
        buf.copy_within(end - SIDE..used, 0);
        used = 2 * SIDE;
        start = SIDE;
    }
}

fn excluded(path: &Path) -> bool {
    path.ancestors()
        .any(|p| match p.file_name().and_then(|n| n.to_str()) {
            Some("policies" | "node_modules") => true,
            Some("vendor") => p.parent().is_some_and(|d| d.ends_with("dist")),
            _ => false,
        })
}

fn files(root: &Path, selected: &mut BTreeSet<PathBuf>) -> io::Result<()> {
    if excluded(root) {
        return Ok(());
    }
    let kind = fs::metadata(root)?.file_type();
    if kind.is_dir() {
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            if !entry.file_type()?.is_symlink() {
                files(&entry.path(), selected)?;
            }
        }
    } else if kind.is_file() {
        let name = root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .to_ascii_lowercase();
        if !["license", "notice", "attribution", "credits"]
            .iter()
            .any(|s| name.contains(s))
            && !name.match_indices("third").any(|(i, _)| {
                let tail = &name[i + 5..];
                tail.starts_with("party") || tail.get(1..).is_some_and(|v| v.starts_with("party"))
            })
        {
            selected.insert(root.to_owned());
        }
    } else {
        return Err(io::Error::other("unsupported branding input"));
    }
    Ok(())
}

pub fn run(mut args: impl Iterator<Item = String>) -> io::Result<u8> {
    let rules: Value = serde_json::from_str(include_str!("../branding.json"))?;
    let mut selected = BTreeSet::new();
    let mut skip = BTreeSet::new();
    let mut roots = 0;
    while let Some(arg) = args.next() {
        if arg == "--exclude-file" {
            skip.insert(PathBuf::from(
                args.next()
                    .ok_or_else(|| io::Error::other("missing exclusion"))?,
            ));
        } else {
            files(Path::new(&arg), &mut selected)?;
            roots += 1;
        }
    }
    if roots == 0 {
        return Err(io::Error::other("missing branding root"));
    }
    let mut buf = vec![0; BLOCK + 2 * SIDE];
    let (mut hits, mut warnings) = (Vec::new(), Vec::new());
    for file in selected.difference(&skip) {
        let text = file
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| rules["text"].as_array().unwrap().iter().any(|v| v == ext));
        let found = scan(File::open(file)?, text, &rules, &mut buf)?;
        let path = display(file.as_os_str().as_encoded_bytes());
        if !found.snippets.is_empty() {
            for snippet in found.snippets {
                println!("      {path}: …{snippet}…");
            }
            hits.push(path);
        } else if found.warning {
            warnings.push(path);
        }
    }
    if !warnings.is_empty() {
        println!("  ! Known reload-toast leak ('Please reload VSCodium to enable…', #356) in:");
        for path in warnings {
            println!("      {path}");
        }
    }
    if hits.is_empty() {
        return Ok(0);
    }
    println!("  Residual 'codium' found in:");
    for path in hits {
        println!("      {path}");
    }
    Ok(1)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn classify(payload: &[u8], text: bool) -> Findings {
        let rules = serde_json::from_str(include_str!("../branding.json")).unwrap();
        scan(payload, text, &rules, &mut [0; 2 * SIDE + 7]).unwrap()
    }

    #[test]
    fn overlap_does_not_hide_or_duplicate_hits() {
        for pad in 0..280 {
            let input = format!(
                "{}@VSCodium/pkg Open CODIUM now! reload VSCodium to enable",
                ".".repeat(pad)
            );
            let found = classify(input.as_bytes(), true);
            assert!(found.warning);
            assert_eq!(found.snippets.len(), 1);
            assert!(found.snippets[0].contains("CODIUM"));
        }
    }

    #[test]
    fn binary_detection_outlives_the_diagnostic_cap() {
        let mut input = b"codium".repeat(500);
        assert_eq!(classify(&input, false).snippets.len(), 3);
        input.push(0);
        assert!(classify(&input, false).snippets.is_empty());
        assert_eq!(classify(&input, true).snippets.len(), 3);
    }
}
