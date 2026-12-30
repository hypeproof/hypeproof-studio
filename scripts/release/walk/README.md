# Release walk

One command that installs a packaged Studio in fresh virtual Macs and looks at it from every seat:
a newcomer, a child in a class, an adult in a class, and an instructor. It takes about 10 minutes.

```bash
scripts/release/walk/walk.sh 2026.1228.0                  # a published version
scripts/release/walk/walk.sh path/to/app.zip <sha256>     # a test build
```

Each expectation gives a line `ok` or `NOT OK`. The last line gives the counts and the folder with
the pictures. The exit code is 0 only when the walk came to its end and nothing is `NOT OK`.
**Look at the pictures too.** The walk checks only what it asks for.

It is started by hand. It is not a gate, and no workflow calls it.

## What it does

| Part | Real | Invented |
|---|---|---|
| Install | the public install command, the signature check of macOS | a test build is put in place of the installed app |
| Start screen | the live Service, only looked at. The app has its normal settings: it looks for updates (an older version may download the newest) and would report an error of its own | no code, no free start, no sign-in |
| Child's and adult's seat | the packaged app, files on the disk, a restart | the class and the answers of the "AI" |
| Instructor's panel | the packaged Chalk extension, its pages and buttons | the class and the instructor's rights |

It costs nothing: no model is called.

## What it needs

- A Mac with Apple silicon, [tart](https://tart.run), Node.js, and `playwright` (`npm i playwright`,
  no browser download).
- A virtual Mac that never had Studio: macOS in Korean, user `admin`, signed in at the start, no
  developer tools from Apple, and an SSH key that it accepts. The walk copies it and never changes it.
- 25 GB of free disk. The walk starts no machine below that.

| Setting | Meaning |
|---|---|
| `WALK_TART_HOME` | folder of the virtual Macs (required) |
| `WALK_KEY` | private SSH key for the machine (required) |
| `WALK_BASE` | name of the machine to copy, default `clean` |
| `WALK_OUT` | folder for pictures and logs, default `walk-<date>` here |
| `WALK_TART`, `WALK_PLAYWRIGHT` | paths, when the two are not found by themselves |
| `WALK_PORT`, `WALK_DEBUG_PORT` | local ports, default 8920 and 19333 |
| `WALK_MIN_DISK_GB` | default 25 |
| `WALK_ONLY` | only these parts, for example `"child leader"`. Such a run never ends with exit code 0 |
| `WALK_RESERVE` | a file that tells others that this Mac is in use. The walk stops if it exists |

The walk removes the machines it made, also after a stop.

It stops at once when its debug port does not lead to its own machine (another program holds the port),
or when the settings for the invented class are not in place: without them the app would talk to the
real Service. A part that breaks off counts as `NOT OK`.

## What it does not show

- **Windows.** Nothing here runs on Windows.
- Real answers, a real class, or the real rights of an instructor.
- The icon in the Finder and in the Dock: a person looks at it.
- The update from one version to the next.
- The free start and the Google sign-in.

## Files

- `walk.sh`: the machines and the order of the parts
- `seats.mjs`: what each seat does and expects, through the debug port of the app
- `stand-in.mjs`: the invented class
- `../test/release-walk.test.mjs`: the invented class without an app; it also checks the arguments
