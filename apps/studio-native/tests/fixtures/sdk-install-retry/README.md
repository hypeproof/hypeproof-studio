# sdkmanager install output (sdk-install-retry.sh fixtures)

Output of a failed `sdkmanager --install`, read by `test_sdk_install_retry.py`.

| File | Source | What happened |
|---|---|---|
| `zipfile-49865308430-attempt-2.txt` | Real: run 49865308430 attempt 2, job 153808929152, step "Provision the existing Android 35 emulator recipe" | The system image download (`x86_64-35_r09.zip`) stopped at 61 % and jumped to 66 %; sdkmanager then could not open the archive (`Error on ZipFile unknown archive`) and exited 1. A truncated download, not code. |
| `mixed-zipfile-and-disk-full.txt` | Synthetic: the real file above with one added line before its archive error | The same archive error next to a different failure (`… Android Emulator: No space left on device.`). A retry would not fix the other failure, so the script must not retry (negative control). |

- The real file is the step's output from `Loading package information...` to the last progress line, with
  GitHub's timestamp prefix, terminal escape sequences and trailing blanks removed. The license prompt
  before it (`yes | sdkmanager --licenses`) is not part of the install output.
- In a recent-history check (2026-12-17) this was the only failure of that step among the last 300 runs
  of `studio-native-mobile.yml` (2026-12-08 08:47Z to 2026-12-16 23:14Z), all attempts included.
