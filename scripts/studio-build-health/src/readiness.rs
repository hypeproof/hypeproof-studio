//! S4 readiness uses a single monotonic budget. The shell owns open and close.
use std::{
    io::{self, Read, Write},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const TOTAL: Duration = Duration::from_secs(20);
const REQUEST: Duration = Duration::from_secs(5);
const PAUSE: Duration = Duration::from_secs(1);

fn probe(url: &str, header: &[u8], limit: Duration) -> io::Result<u16> {
    let end = Instant::now() + limit;
    let mut child = Command::new("curl")
        .args([
            "-q",
            "-sS",
            "-o",
            "/dev/null",
            "-w",
            "%{http_code}",
            "--max-time",
        ])
        .arg(format!("{:.3}", limit.as_secs_f64()))
        .args(["-H", "@-", "--url", url])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let result = (|| {
        child.stdin.take().unwrap().write_all(header)?;
        // Guard against a stuck transport even if its own timer fails.
        let mut delay = Duration::from_millis(4);
        loop {
            if let Some(status) = child.try_wait()? {
                if !status.success() || Instant::now() >= end {
                    return Ok(0);
                }
                let mut code = String::new();
                child
                    .stdout
                    .take()
                    .unwrap()
                    .take(4)
                    .read_to_string(&mut code)?;
                return Ok(match code.parse::<u16>() {
                    Ok(n @ 100..=599) if code.len() == 3 => n,
                    _ => 0,
                });
            }
            let remaining = end.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Ok(0);
            }
            thread::sleep(delay.min(remaining));
            delay = (delay * 2).min(Duration::from_millis(50));
        }
    })();
    // Child::kill is a no-op if try_wait has already reaped the child.
    let _ = child.kill();
    child.wait()?;
    result
}

fn wait(
    mut elapsed: impl FnMut() -> Duration,
    mut request: impl FnMut(Duration) -> io::Result<u16>,
    mut pause: impl FnMut(Duration),
) -> io::Result<(u16, Duration)> {
    let mut last = 0;
    loop {
        let left = TOTAL.saturating_sub(elapsed());
        if left < Duration::from_millis(1) {
            return Ok((last, elapsed()));
        }
        last = request(left.min(REQUEST))?;
        let now = elapsed();
        if now >= TOTAL {
            return Ok((0, now));
        }
        if last == 200 {
            return Ok((last, now));
        }
        pause(PAUSE.min(TOTAL - now));
    }
}

pub fn run(url: String) -> io::Result<u8> {
    let mut token = String::new();
    io::stdin().read_to_string(&mut token)?;
    if token.is_empty() || token.contains(['\r', '\n']) {
        return Err(io::Error::other("invalid readiness input"));
    }
    let header = format!("Authorization: Bearer {token}\n");
    let start = Instant::now();
    let (code, elapsed) = wait(
        || start.elapsed(),
        |limit| probe(&url, header.as_bytes(), limit),
        thread::sleep,
    )?;
    if code == 200 {
        println!("{:.3}", elapsed.as_secs_f64());
        Ok(0)
    } else {
        eprintln!(
            "session did not become readable within 20s (last /v1/profile status: {code:03})"
        );
        Ok(1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn a_late_200_cannot_start_the_sdk() {
        let clock = Cell::new(Duration::ZERO);
        let mut limits = Vec::new();
        let result = wait(
            || clock.get(),
            |limit| {
                limits.push(limit.as_secs());
                clock.set(clock.get() + limit);
                Ok(if limits.len() == 4 { 200 } else { 403 })
            },
            |sleep| clock.set(clock.get() + sleep),
        )
        .unwrap();
        assert_eq!(limits, [5, 5, 5, 2]);
        assert_eq!(result, (0, TOTAL));
    }

    #[test]
    fn delay_and_request_time_share_the_same_clock() {
        let clock = Cell::new(Duration::ZERO);
        let mut attempts = 0;
        let result = wait(
            || clock.get(),
            |_| {
                attempts += 1;
                clock.set(clock.get() + Duration::from_millis(250));
                Ok(if attempts == 2 { 200 } else { 503 })
            },
            |sleep| clock.set(clock.get() + sleep),
        )
        .unwrap();
        assert_eq!(result, (200, Duration::from_millis(1500)));
        assert_eq!(clock.get(), result.1);
    }
}
