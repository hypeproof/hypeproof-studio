"""Source-only S4 fallback for checkouts without a current release build."""
import subprocess
import sys
import time


def main(url):
    token = sys.stdin.buffer.read()
    if not token or b"\r" in token or b"\n" in token:
        sys.exit("invalid readiness input")
    header = b"Authorization: Bearer " + token + b"\n"
    start = time.monotonic()
    end = start + 20
    code = "000"
    while (remaining := end - time.monotonic()) >= .001:
        limit = min(remaining, 5)
        code = "000"
        attempt = time.monotonic()
        try:
            reply = subprocess.run(
                ["curl", "-q", "-sS", "-o", "/dev/null", "-w", "%{http_code}",
                 "--max-time", f"{limit:.3f}", "-H", "@-", "--url", url],
                input=header, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=limit)
            if (reply.returncode == 0 and len(reply.stdout) == 3 and reply.stdout.isdigit()
                    and 100 <= int(reply.stdout) <= 599 and time.monotonic() - attempt < limit):
                code = reply.stdout.decode("ascii")
        except subprocess.TimeoutExpired:
            pass
        now = time.monotonic()
        if now >= end:
            code = "000"
            break
        if code == "200":
            print(f"{now - start:.3f}")
            return
        time.sleep(min(1, end - now))
    sys.exit(f"session did not become readable within 20s (last /v1/profile status: {code})")


if __name__ == "__main__":
    main(sys.argv[1])
