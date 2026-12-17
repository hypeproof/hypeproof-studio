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
not evidence of a sandboxed launch. It compiles the app icon into an asset catalog
with sips, actool and assetutil, so it runs on macOS with Xcode.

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
import subprocess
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
# What this run overwrites in the app; none of them, nor a directory above them, may be a symlink.
WRITTEN = ("Contents/Info.plist", "Contents/Resources/app/product.json", "Contents/Resources/Assets.car",
           "Contents/Resources/AppIcon.icns",
           f"Contents/MacOS/{NAME}", f"Contents/Frameworks/{FRAMEWORK}",
           *(f"Contents/Frameworks/{NAME} Helper{h}.app/Contents/MacOS/{NAME} Helper{h}" for h in HELPERS))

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


# App Store Connect refuses a Mac app without an asset catalog (90546, studio-mas-build 49998390680, which Apple's
# validation had passed). The app icon set and every macOS slot it must fill, as (points, scale).
APP_ICON = "AppIcon"
# The reviewed macOS master of the HP Studio mark (docs/brand/hp-studio/README.md). Not the release's own .icns: its
# 256 to 1024 px images are JPEG 2000, which macOS 27 no longer decodes (iconutil drops them, sips refuses them).
ICON_MASTER = ROOT / "docs/brand/hp-studio/hp-studio-app-icon-macos-1024.png"
ICON_SLOTS = tuple((size, scale) for size in (16, 32, 128, 256, 512) for scale in (1, 2))
CATALOG_INFO = {"info": {"version": 1, "author": "xcode"}}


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
    # Containment first: nothing in the app is read or written before this (G1 g189).
    tree(app)
    for relative in WRITTEN:
        if is_linked(app, app / relative):
            raise PrepareError(f"a path this run writes is, or is under, a symlink: {relative}")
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


def tree(app):
    """Every path in the app, app first, with its own lstat result; a symlink is listed, never followed.

    A directory the walk cannot list, or a path it cannot stat, would hide what is below it from every check here
    (G1 g189), so either is a refusal, never a skip. A symlink that is absolute or resolves outside the app is
    refused: once installed it points elsewhere, and reading or writing through it would touch a file outside the app.
    """
    def fail(error):
        raise PrepareError(f"cannot list {error.filename}: {error.strerror}")

    paths = [app]
    for folder, dirs, files in os.walk(app, onerror=fail):
        dirs.sort()
        paths += [Path(folder) / name for name in sorted(dirs + files)]
    found = []
    for path in paths:
        info = path.lstat()
        if stat.S_ISLNK(info.st_mode):
            target = os.readlink(path)
            try:
                inside = (path.parent / target).resolve().is_relative_to(app)
            except (OSError, RuntimeError):
                inside = False
            if os.path.isabs(target) or not inside:
                raise PrepareError(f"symlink leaves the app: {path.relative_to(app)}")
        found.append((path, info))
    return found


def is_linked(app, path):
    """True if the path, or a directory between it and the app, is a symlink."""
    return path.is_symlink() or path.parent.resolve() != path.parent


def write_file(path, data):
    """Overwrite in place, never through a link: O_NOFOLLOW refuses a symlink at the path itself."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o644)
    with os.fdopen(fd, "wb") as out:
        out.write(data)


def set_mode(path, mode):
    """chmod that never follows a link: lchmod semantics where the platform has them (macOS)."""
    if os.chmod in os.supports_follow_symlinks:
        os.chmod(path, mode, follow_symlinks=False)
    elif not path.is_symlink():
        os.chmod(path, mode)


def needed_bits(mode):
    """Read for owner, group and others on a file (a+r), read and search on a directory (a+rx).

    Others alone are not enough: studio-mas-build 49960051602 widened package.json from 0600 to 0604, the package
    installed it root:wheel with no group read, and Apple still refused it (90255).
    """
    return 0o555 if stat.S_ISDIR(mode) else 0o444


def widen_read_bits(app):
    """Make every file readable and every directory listable by every user, and return what changed.

    The Mac App Store package installs as root, so a file only its owner can read is unreadable to the user who runs
    the app, and Apple refuses the package (error 90255, studio-mas-build 49939115536: the bundled extension's
    package.json was 0600; 49960051602: the same file at 0604). Only a+r on files and a+rx on directories are added;
    no write bit is added and setuid, setgid and sticky bits are left as they are. Symlinks are not followed or
    changed.
    """
    widened = []
    for path, info in tree(app):
        if stat.S_ISLNK(info.st_mode):
            continue
        mode = stat.S_IMODE(info.st_mode)
        wanted = mode | needed_bits(info.st_mode)
        if wanted != mode:
            try:
                set_mode(path, wanted)
            except OSError as error:
                raise PrepareError(f"cannot widen {path.relative_to(app)} to {oct(wanted)}: {error.strerror}") from None
            widened.append({"path": str(path.relative_to(app)) or ".", "from": oct(mode), "to": oct(wanted)})
    return widened


def check_readable(app):
    """The last step: the whole prepared app, before the sandbox smoke signs it and before the store signer."""
    for path, info in tree(app):
        if not stat.S_ISLNK(info.st_mode) and info.st_mode & needed_bits(info.st_mode) != needed_bits(info.st_mode):
            raise PrepareError(f"not readable by every user, so root-only once installed (Apple 90255): "
                               f"{path.relative_to(app)} ({oct(stat.S_IMODE(info.st_mode))})")


def tool(*command):
    result = subprocess.run([str(part) for part in command], capture_output=True, text=True, timeout=600)
    if result.returncode:
        raise PrepareError(f"{command[0]} {command[1]} failed ({result.returncode}): "
                           f"{(result.stderr.strip() or result.stdout.strip())[:500]}")
    return result.stdout


def deployment_target(info):
    """The app's LSMinimumSystemVersion, which actool compiles the catalog for."""
    minimum = info.get("LSMinimumSystemVersion")
    if not isinstance(minimum, str) or not re.fullmatch(r"\d+(\.\d+){0,2}", minimum):
        raise PrepareError(f"Info.plist has no usable LSMinimumSystemVersion: {minimum!r}")
    return minimum


def check_asset_catalog(car):
    """Read the compiled catalog back: AppIcon must hold every macOS slot, up to 512@2x (1024 px).

    actool exits 0 when the icon set is incomplete, and with an empty slot it still writes an Assets.car without that
    rendition (seen on mac2, Xcode 27.3); Apple's validation passed the app without any catalog. This read-back is the
    only gate before App Store Connect processing.
    """
    try:
        entries = json.loads(tool("xcrun", "assetutil", "--info", car))
    except json.JSONDecodeError:
        raise PrepareError("assetutil --info printed no JSON for Assets.car") from None
    if not isinstance(entries, list):
        raise PrepareError("assetutil --info printed an unexpected document for Assets.car")
    found = {(entry.get("PixelWidth"), entry.get("Scale")) for entry in entries
             if isinstance(entry, dict) and entry.get("Name") == APP_ICON and entry.get("AssetType") == "Icon Image"
             and entry.get("PixelWidth") == entry.get("PixelHeight")}
    wanted = {(size * scale, scale) for size, scale in ICON_SLOTS}
    missing = sorted(wanted - found)
    if missing:
        raise PrepareError(f"Assets.car lacks {APP_ICON} renditions (pixels, scale) {missing}; App Store Connect "
                           f"refuses a Mac app without them (90546)")
    return [f"{pixels}px@{scale}x" for pixels, scale in sorted(wanted)]


def build_asset_catalog(master, scratch, minimum):
    """Compile an AppIcon asset catalog from a 1024 px master; return the files actool wrote and the renditions.

    Every slot is drawn from the master, the way Xcode builds an app: Assets.car, the small AppIcon.icns beside it,
    and both Info.plist keys set to AppIcon. Nothing here touches the app.
    """
    master = Path(master)
    if master.is_symlink() or not master.is_file():
        raise PrepareError(f"the app icon master is missing or a symlink: {master}")
    pixels = re.findall(r"pixel(?:Width|Height):\s*(\d+)", tool("sips", "-g", "pixelWidth", "-g", "pixelHeight", master))
    if pixels != ["1024", "1024"]:
        raise PrepareError(f"the app icon master is {'x'.join(pixels) or 'unreadable'}, not 1024x1024: {master.name}")
    catalog = scratch / "Assets.xcassets"
    slots = catalog / f"{APP_ICON}.appiconset"
    slots.mkdir(parents=True)
    (catalog / "Contents.json").write_text(json.dumps(CATALOG_INFO))
    images = []
    for size, scale in ICON_SLOTS:
        name = f"icon_{size}x{size}{'@2x' if scale == 2 else ''}.png"
        tool("sips", "-z", size * scale, size * scale, master, "--out", slots / name)
        images.append({"idiom": "mac", "size": f"{size}x{size}", "scale": f"{scale}x", "filename": name})
    (slots / "Contents.json").write_text(json.dumps({"images": images, **CATALOG_INFO}))
    compiled, partial = scratch / "compiled", scratch / "partial.plist"
    compiled.mkdir()
    tool("xcrun", "actool", "--compile", compiled, "--platform", "macosx", "--minimum-deployment-target", minimum,
         "--app-icon", APP_ICON, "--output-partial-info-plist", partial, "--errors", "--warnings",
         "--output-format", "human-readable-text", catalog)
    written = {}
    for name in ("Assets.car", f"{APP_ICON}.icns"):
        path = compiled / name
        if path.is_symlink() or not path.is_file():
            raise PrepareError(f"actool wrote no {name}")
        written[name] = path.read_bytes()
    try:
        keys = plistlib.loads(partial.read_bytes())
    except (OSError, plistlib.InvalidFileException, ValueError):
        keys = None
    if keys != {"CFBundleIconFile": APP_ICON, "CFBundleIconName": APP_ICON}:
        raise PrepareError(f"actool's Info.plist keys are not the {APP_ICON} pair: {keys!r}")
    renditions = check_asset_catalog(compiled / "Assets.car")
    return written, renditions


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
    if path.parent.resolve() != path.parent:
        raise PrepareError(f"a path this run removes is under a symlink: {relative}")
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
    minimum = deployment_target(info)
    # Absolute, but a link is not followed: build_asset_catalog refuses a symlinked master.
    master = Path(os.path.abspath(args.app_icon))
    # Built and read back before the first change to the app, so a tool failure leaves it as it was.
    with tempfile.TemporaryDirectory() as scratch:
        icon_files, renditions = build_asset_catalog(master, Path(scratch), minimum)
    master_sha = sha256(master)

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
    write_file(resources / "product.json", (json.dumps(product, indent="\t", ensure_ascii=False) + "\n").encode())
    for name, data in icon_files.items():
        write_file(app / "Contents/Resources" / name, data)
    icon_before = {key: info.get(key) for key in ("CFBundleIconFile", "CFBundleIconName")}
    # What actool's partial Info.plist sets. The release's .icns stays in the bundle; nothing names it any more.
    info["CFBundleIconFile"] = info["CFBundleIconName"] = APP_ICON
    info.update(USAGE)
    info["CFBundleVersion"] = args.build_number
    # HTTPS and the system's own cryptography only, the same declaration as the iOS app.
    info["ITSAppUsesNonExemptEncryption"] = False
    # Names a VS Code help book the bundle does not contain.
    for key in ("CFBundleHelpBookFolder", "CFBundleHelpBookName"):
        info.pop(key, None)
    write_file(app / "Contents/Info.plist", plistlib.dumps(info))
    widened = widen_read_bits(app)
    check_readable(app)

    receipt = {"schema": SCHEMA, "source_sha": args.source_sha, "bundle_id": BUNDLE_ID,
               "version": version, "build_number": args.build_number, "distribution": "mas",
               "runtime": {key: pin[key] for key in ("electron", "asset", "sha256")},
               "removed": removed, "permissions_widened": widened,
               "asset_catalog": {"files": {f"Contents/Resources/{name}": {"sha256": hashlib.sha256(data).hexdigest(),
                                                                          "bytes": len(data)}
                                           for name, data in icon_files.items()},
                                 "master": {"path": str(master.relative_to(ROOT)) if master.is_relative_to(ROOT)
                                            else str(master), "sha256": master_sha},
                                 "minimum_deployment_target": minimum, "app_icon": APP_ICON,
                                 "renditions": renditions, "info_plist_before": icon_before},
               "signed": False,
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
    parser.add_argument("--app-icon", default=str(ICON_MASTER), help="1024 px PNG master of the app icon")
    try:
        prepare(parser.parse_args())
    except (PrepareError, OSError, KeyError, ValueError, zipfile.BadZipFile) as error:
        print(f"mas-prepare: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
