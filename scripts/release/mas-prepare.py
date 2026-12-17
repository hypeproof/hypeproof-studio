#!/usr/bin/env python3
"""Turn a built direct-download Studio app into an unsigned Mac App Store app.

The darwin build of Electron does not start under App Sandbox, and the direct app
ships surfaces MAS v1 does not (docs/dev/macos-mas.md). Instead of a second 1-2 h
VS Code build, this swaps Electron's matching mas runtime into that app, removes
those surfaces and stamps the distribution. macos-sign-mas.py then checks and signs
the result. The input is the app of a published release, so both editions come from
the same source.

It edits --app in place, so pass a copy. Every precondition is checked before the
first change. It does not sign, launch or upload anything, and a prepared app is
not evidence of a sandboxed launch.

    python3 scripts/release/mas-prepare.py --app "<copy>/HypeProof Studio.app" \\
        --runtime-zip electron-v39.8.7-mas-arm64.zip --source-sha <40 hex> \\
        --build-number 12.1 --receipt mas-prepare.json
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import stat
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = ROOT / "config/mas-runtime.json"
SCHEMA = "hps-macos-mas-prepare/v1"
BUNDLE_ID = "ai.hypeproof.studio"
NAME = "HypeProof Studio"
FRAMEWORK = "Electron Framework.framework"
HELPERS = ("", " (GPU)", " (Plugin)", " (Renderer)")

# Electron's darwin flavour only: the Squirrel self-updater and its libraries.
DARWIN_ONLY_FRAMEWORKS = ("Squirrel.framework", "ReactiveObjC.framework", "Mantle.framework")

# Built-in extensions MAS v1 leaves out. Each one starts a user-installed program
# (git, node, npm, a shell), opens a tunnel, signs in to a third party the edition
# does not use, or authors classes through a local agent.
REMOVED_EXTENSIONS = (
    "debug-auto-launch", "debug-server-ready", "git", "git-base", "github",
    "github-authentication", "grunt", "gulp", "hypeproof-chalk", "jake", "merge-conflict",
    "microsoft-authentication", "ms-vscode.js-debug", "ms-vscode.js-debug-companion",
    "ms-vscode.vscode-js-profile-table", "npm", "terminal-suggest", "tunnel-forwarding",
)

# The local agent's SDK. Every path that loads it is closed under hpsDistribution=mas.
AGENT_SDK = "extensions/hypeproof-chat/dist/vendor"

REMOVED_PRODUCT_KEYS = ("extensionsGallery", "tunnelApplicationName", "tunnelApplicationConfig",
                        "serverDownloadUrlTemplate")

# Upstream ships "This app needs access to ..." for these, which App Review rejects as
# vague. The keys stay because Electron links the APIs; only the microphone is entitled.
USAGE = {
    "NSMicrophoneUsageDescription":
        "HypeProof Studio는 말로 요청할 때, 그 말을 글로 바꾸려고 마이크를 사용해요.",
    "NSAudioCaptureUsageDescription":
        "HypeProof Studio는 말로 요청할 때, 그 말을 글로 바꾸려고 소리를 들어요.",
    "NSCameraUsageDescription":
        "HypeProof Studio는 카메라를 사용하지 않아요. 미리보기로 연 웹페이지가 요청해도 켜지지 않아요.",
    "NSBluetoothAlwaysUsageDescription":
        "HypeProof Studio는 블루투스를 사용하지 않아요. 미리보기로 연 웹페이지가 요청해도 켜지지 않아요.",
    "NSBluetoothPeripheralUsageDescription":
        "HypeProof Studio는 블루투스를 사용하지 않아요. 미리보기로 연 웹페이지가 요청해도 켜지지 않아요.",
}

# scripts/patches/core/hps-mas-ipc-handle.patch in the minified main bundle. Without
# it the main socket path is over sun_path inside the container and the app quits.
IPC_PATCH = re.compile(r"\(process\.platform,process\.mas\)")


class PrepareError(Exception):
    pass


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def extract(archive, destination):
    """Unzip with symlinks and modes: a framework is broken without both."""
    with zipfile.ZipFile(archive) as source:
        for entry in source.infolist():
            target = destination / entry.filename
            if not target.resolve().is_relative_to(destination.resolve()):
                raise PrepareError(f"runtime archive entry escapes: {entry.filename}")
            mode = entry.external_attr >> 16
            if entry.is_dir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            if stat.S_ISLNK(mode):
                link = source.read(entry).decode()
                if link.startswith("/") or ".." in Path(link).parts:
                    raise PrepareError(f"runtime archive link escapes: {entry.filename}")
                target.symlink_to(link)
                continue
            with source.open(entry) as stream, target.open("wb") as out:
                shutil.copyfileobj(stream, out)
            target.chmod(stat.S_IMODE(mode) or 0o644)


def framework_version(frameworks):
    plist = frameworks / FRAMEWORK / "Resources/Info.plist"
    try:
        return plistlib.loads(plist.read_bytes()).get("CFBundleVersion")
    except OSError as error:
        raise PrepareError(f"no Electron framework: {plist}") from error


def read_json(path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError) as error:
        raise PrepareError(f"cannot read {path}: {error}") from error


def check_app(app, args, electron):
    if app.suffix != ".app" or not app.is_dir() or Path(args.app).is_symlink():
        raise PrepareError("an explicit existing .app directory is required")
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    product = read_json(app / "Contents/Resources/app/product.json")
    if info.get("CFBundleIdentifier") != BUNDLE_ID or product.get("commit") != args.source_sha:
        raise PrepareError("Studio bundle ID/source stamp mismatch")
    version = info.get("CFBundleShortVersionString")
    if not isinstance(version, str) or not re.fullmatch(r"\d+(\.\d+){0,2}", version):
        raise PrepareError(f"the App Store needs a version of up to three integers, not {version!r}")
    if framework_version(app / "Contents/Frameworks") != electron:
        raise PrepareError(f"the app is not built on Electron {electron}; update config/mas-runtime.json")
    if product.get("hpsDistribution") not in (None, "direct", "mas"):
        raise PrepareError("unexpected hpsDistribution stamp in product.json")
    gates = app / "Contents/Resources/app/extensions/hypeproof-chat/dist/extension.js"
    if not gates.is_file() or "hpsDistribution" not in gates.read_text(errors="replace"):
        raise PrepareError("the packaged extension has no MAS feature gates (#4712); use a newer release")
    if not IPC_PATCH.search((app / "Contents/Resources/app/out/main.js").read_text(errors="replace")):
        raise PrepareError("the base app predates the MAS IPC socket patch (#4704) and cannot start sandboxed")
    return info, product, version


def check_extensions(extensions):
    for manifest in sorted(extensions.glob("*/package.json")):
        if manifest.parent.name in REMOVED_EXTENSIONS:
            continue
        needs = read_json(manifest).get("extensionDependencies") or []
        broken = [n for n in needs if n.split(".", 1)[-1] in REMOVED_EXTENSIONS or n in REMOVED_EXTENSIONS]
        if broken:
            raise PrepareError(f"{manifest.parent.name} depends on removed {broken[0]}")


def check_links(app):
    """Refuse a symlink anywhere in the app that leaves it; nothing here follows one."""
    root = app.resolve()
    for folder, dirs, files in os.walk(app):
        for name in dirs + files:
            path = Path(folder) / name
            if path.is_symlink() and not (path.parent / os.readlink(path)).resolve().is_relative_to(root):
                raise PrepareError(f"symlink leaves the app: {path.relative_to(app)}")


def widen_read_bits(app):
    """Make every file readable and every directory listable by other users, and return what changed.

    The Mac App Store package installs as root, so a file only its owner can read is unreadable to the user who runs
    the app, and Apple refuses the package (error 90255, studio-mas-build 49939115536: the bundled extension's
    package.json was 0600). Only o+r on files and o+rx on directories are added; no write bit is added and setuid,
    setgid and sticky bits are left as they are. Symlinks are not followed or changed.
    """
    widened = []
    for path in [app, *sorted(app.rglob("*"))]:
        if path.is_symlink():
            continue
        mode = stat.S_IMODE(path.lstat().st_mode)
        wanted = mode | (stat.S_IROTH | stat.S_IXOTH if path.is_dir() else stat.S_IROTH)
        if wanted != mode:
            path.chmod(wanted)
            widened.append({"path": str(path.relative_to(app)) or ".", "from": oct(mode), "to": oct(wanted)})
    return widened


def swap_runtime(app, runtime):
    source, target = runtime / "Contents/Frameworks", app / "Contents/Frameworks"
    shutil.rmtree(target / FRAMEWORK)
    shutil.copytree(source / FRAMEWORK, target / FRAMEWORK, symlinks=True)
    shutil.copy2(runtime / "Contents/MacOS/Electron", app / "Contents/MacOS" / NAME)
    for suffix in HELPERS:
        shutil.copy2(source / f"Electron Helper{suffix}.app/Contents/MacOS/Electron Helper{suffix}",
                     target / f"{NAME} Helper{suffix}.app/Contents/MacOS/{NAME} Helper{suffix}")


def remove(app, relative, removed):
    path = app / relative
    if path.is_symlink() or path.is_file():
        path.unlink()
    elif path.is_dir():
        shutil.rmtree(path)
    else:
        return
    removed.append(relative)


def prepare(args):
    if not re.fullmatch(r"[a-f0-9]{40}", args.source_sha or ""):
        raise PrepareError("full source SHA required")
    if not re.fullmatch(r"[1-9]\d{0,8}(\.\d{1,4}){0,2}", args.build_number or ""):
        raise PrepareError("build number must be one to three integers starting above zero")
    receipt_path = Path(args.receipt).resolve()
    app = Path(args.app).resolve()
    if receipt_path.exists() or receipt_path.is_relative_to(app):
        raise PrepareError("the receipt must be a new file outside the app")
    pin = read_json(Path(args.runtime_pin))
    archive = Path(args.runtime_zip)
    if not archive.is_file() or sha256(archive) != pin["sha256"]:
        raise PrepareError(f"runtime archive does not match the pinned {pin['asset']}")
    info, product, version = check_app(app, args, pin["electron"])
    resources = app / "Contents/Resources/app"
    check_extensions(resources / "extensions")
    check_links(app)

    removed = []
    with tempfile.TemporaryDirectory() as scratch:
        extract(archive, Path(scratch))
        runtime = Path(scratch) / "Electron.app"
        if framework_version(runtime / "Contents/Frameworks") != pin["electron"]:
            raise PrepareError("the runtime archive holds a different Electron version")
        swap_runtime(app, runtime)
    for name in DARWIN_ONLY_FRAMEWORKS:
        remove(app, f"Contents/Frameworks/{name}", removed)
    for name in REMOVED_EXTENSIONS:
        remove(app, f"Contents/Resources/app/extensions/{name}", removed)
    for relative in ("Contents/Resources/app/bin", f"Contents/Resources/app/{AGENT_SDK}",
                     "Contents/_CodeSignature", "Contents/CodeResources", "Contents/embedded.provisionprofile"):
        remove(app, relative, removed)

    for key in REMOVED_PRODUCT_KEYS:
        product.pop(key, None)
    product["hpsDistribution"] = "mas"
    (resources / "product.json").write_text(json.dumps(product, indent="\t", ensure_ascii=False) + "\n")
    info.update(USAGE)
    info["CFBundleVersion"] = args.build_number
    # HTTPS and the system's own cryptography only, the same declaration as the iOS app.
    info["ITSAppUsesNonExemptEncryption"] = False
    # Names a VS Code help book the bundle does not contain.
    for key in ("CFBundleHelpBookFolder", "CFBundleHelpBookName"):
        info.pop(key, None)
    (app / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
    widened = widen_read_bits(app)

    receipt = {"schema": SCHEMA, "source_sha": args.source_sha, "bundle_id": BUNDLE_ID,
               "version": version, "build_number": args.build_number, "distribution": "mas",
               "runtime": {key: pin[key] for key in ("electron", "asset", "sha256")},
               "removed": removed, "permissions_widened": widened, "signed": False,
               "scope": "Unsigned preparation only; no signing, launch, upload or App Review evidence"}
    receipt_path.parent.mkdir(parents=True, exist_ok=True)
    receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
    print(json.dumps({key: receipt[key] for key in ("version", "build_number", "source_sha")}))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--app", required=True, help="a copy of the unsigned direct app; edited in place")
    parser.add_argument("--runtime-zip", required=True)
    parser.add_argument("--runtime-pin", default=str(RUNTIME))
    parser.add_argument("--source-sha", default=os.environ.get("BUILD_SOURCEVERSION"))
    parser.add_argument("--build-number", required=True, help="CFBundleVersion; must increase for every upload")
    parser.add_argument("--receipt", required=True)
    try:
        prepare(parser.parse_args())
    except (PrepareError, OSError, KeyError, ValueError, zipfile.BadZipFile) as error:
        print(f"mas-prepare: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
