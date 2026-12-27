#!/usr/bin/env python3
"""Fail-closed Mac App Store signing for a mas-flavour Studio app.

Signs every Mach-O inside-out with an Apple Distribution identity, embeds the
App Store provisioning profile, stamps ElectronTeamID, wraps the app with
productbuild under the installer identity and writes an immutable receipt
(hps-macos-mas-signing/v1). `--development` signs with Apple Development and a
macOS App Development profile for a device test and builds no package.

The Developer ID path (macos-sign.py) is separate and unchanged; this file only
reuses its pure helpers. No ad-hoc, self-signed or Developer ID fallback.
See docs/dev/macos-mas.md.
"""
import argparse
import contextlib
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import subprocess
import sys
import tempfile
from urllib.parse import unquote
from xml.etree import ElementTree
from xml.parsers.expat import ExpatError

ROOT = Path(__file__).resolve().parents[2]
ENTITLEMENTS = ROOT / "scripts/release/macos-entitlements/mas"
BUNDLE_ID = "ai.hypeproof.studio"
PACKAGE = "HypeProof-Studio-mas-arm64.pkg"
RECEIPT = "HypeProof-Studio-mas-arm64.signing.json"
SCHEMA = "hps-macos-mas-signing/v1"
SANDBOX = "com.apple.security.app-sandbox"
# The files the signer itself writes into the app, before the first signature.
WRITTEN = ("Contents/Info.plist", "Contents/embedded.provisionprofile")
# What a root-owned install needs so that every user can read the app (Apple 90255): a+r on a file or symlink, a+rx on
# a directory. Others alone are not enough (studio-mas-build 49960051602: 0604 was refused).
FILE_BITS, DIRECTORY_BITS = 0o444, 0o555

_spec = importlib.util.spec_from_file_location("macos_sign", Path(__file__).with_name("macos-sign.py"))
_direct = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_direct)
SigningError = _direct.SigningError
run, sha256, write_once, tree_hash = _direct.run, _direct.sha256, _direct.write_once, _direct.tree_hash
mach_o, code_objects, signing_keychain = _direct.mach_o, _direct.code_objects, _direct.signing_keychain

# Leaf certificate common-name prefixes this signer accepts, per mode.
APP_KINDS = {"release": ("Apple Distribution",), "development": ("Apple Development",)}
INSTALLER_KINDS = ("3rd Party Mac Developer Installer", "Mac Installer Distribution")


def validate_inputs(args):
    if sys.platform != "darwin":
        raise SigningError("Mac App Store signing requires macOS")
    if not re.fullmatch(r"[A-Fa-f0-9]{40}", args.identity or ""):
        raise SigningError("explicit Apple Distribution SHA-1 required; no ad-hoc fallback")
    if not args.development and not re.fullmatch(r"[A-Fa-f0-9]{40}", args.installer_identity or ""):
        raise SigningError("explicit installer identity SHA-1 required for the App Store package")
    if not re.fullmatch(r"[A-Z0-9]{10}", args.team_id or ""):
        raise SigningError("explicit ten-character Apple Team ID required")
    if not args.keychain or not Path(args.keychain).is_file():
        raise SigningError("an existing isolated keychain is required")
    if not args.profile or not Path(args.profile).is_file():
        raise SigningError("a provisioning profile file is required")


def identity_kind(listing, sha1, team):
    """Return the certificate kind for sha1 in a `security find-identity` listing."""
    match = re.search(r"\b" + re.escape(sha1.upper()) + r'\s+"([^":\n]+): [^"\n]+ \(([A-Z0-9]{10})\)"', listing)
    if not match or match.group(2) != team:
        raise SigningError(f"identity {sha1[:8]}… for Team {team} not found in the signing keychain")
    return match.group(1)


def check_identities(args):
    mode = "development" if args.development else "release"
    listing = run("security", "find-identity", "-v", "-p", "codesigning", args.keychain)
    kind = identity_kind(listing, args.identity, args.team_id)
    # Developer ID, self-signed and the other mode's certificate all stop here.
    if kind not in APP_KINDS[mode]:
        raise SigningError(f"{kind} is not a Mac App Store {mode} signing identity")
    if args.development:
        return kind, None
    installer = identity_kind(run("security", "find-identity", "-v", args.keychain),
                              args.installer_identity, args.team_id)
    if installer not in INSTALLER_KINDS:
        raise SigningError(f"{installer} is not a Mac App Store installer identity")
    return kind, installer


def read_profile(args):
    profile = plistlib.loads(run("security", "cms", "-D", "-i", args.profile).encode())
    granted = profile.get("Entitlements") or {}
    expected = f"{args.team_id}.{BUNDLE_ID}"
    if args.team_id not in (profile.get("TeamIdentifier") or []):
        raise SigningError("provisioning profile belongs to a different team")
    if granted.get("com.apple.application-identifier") != expected:
        raise SigningError(f"provisioning profile is not for {expected}")
    expires = profile.get("ExpirationDate")
    if not isinstance(expires, datetime) or expires.replace(tzinfo=timezone.utc) <= datetime.now(timezone.utc):
        raise SigningError("provisioning profile is expired or has no expiration date")
    devices = profile.get("ProvisionedDevices")
    if args.development and not devices:
        raise SigningError("development signing needs a profile that lists the test Mac")
    if not args.development and (devices or profile.get("ProvisionsAllDevices")):
        raise SigningError("App Store signing needs an App Store profile, not a development or ad hoc one")
    return profile


def check_bundle(app, args):
    # Containment and readability first: nothing in the app is read or written before this (G1 g189).
    check_tree(app)
    for relative in WRITTEN:
        path = app / relative
        if path.is_symlink() or path.parent.resolve() != path.parent:
            raise SigningError(f"a path the signer writes is, or is under, a symlink: {relative}")
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    product = json.loads((app / "Contents/Resources/app/product.json").read_text())
    if info.get("CFBundleIdentifier") != BUNDLE_ID or product.get("commit") != args.source_sha:
        raise SigningError("existing Studio bundle ID/source stamp mismatch")
    if not isinstance(info.get("CFBundleShortVersionString"), str) or not info["CFBundleShortVersionString"]:
        raise SigningError("product version stamp required before signing")
    # A sandbox signature does not activate the extension's MAS feature gates.
    # Never relabel a direct build here: its packaged source must already be MAS-ready.
    if product.get("hpsDistribution") != "mas":
        raise SigningError("product.json requires hpsDistribution=mas before MAS signing")
    # App Review rejects these; the mas build must have removed them already.
    if "extensionsGallery" in product:
        raise SigningError("product.json still has extensionsGallery (no marketplace in the App Store build)")
    squirrel = [p for p in app.rglob("Squirrel.framework")]
    if squirrel:
        raise SigningError(f"Squirrel updater present: {squirrel[0].relative_to(app)}")
    # MAS v1 ships no command-line entry points, including shell launchers.
    # Do not follow a symlinked directory or silently remove packaged content.
    cli_dir = app / "Contents/Resources/app/bin"
    if cli_dir.is_symlink() or (cli_dir.exists() and not cli_dir.is_dir()):
        raise SigningError("command-line entry directory must be absent or empty")
    entries = sorted(cli_dir.iterdir()) if cli_dir.exists() else []
    if entries:
        raise SigningError(f"command-line entry present: {entries[0].relative_to(app)}")
    return info


def app_paths(app):
    """The app and every path below it, without following a link; a directory the walk cannot list is a refusal."""
    def fail(error):
        raise SigningError(f"cannot list {error.filename}: {error.strerror}")

    paths = [app]
    for folder, dirs, files in os.walk(app, onerror=fail):
        dirs.sort()
        paths += [Path(folder) / name for name in sorted(dirs + files)]
    return paths


def check_tree(app):
    """Walk the whole app without following a link, and refuse what the package must not hold.

    - A directory the walk cannot list, or a path it cannot stat: either would hide what is below it from every check
      here (G1 g189), so it is a refusal, never a skip.
    - A symlink that is absolute or resolves outside the app: once installed it points elsewhere, and reading or
      writing through it would touch a file outside the app.
    - A file not every user can read, or a directory not every user can list: the package installs as root, so such
      a path is unreadable to the user who runs the app, and Apple refuses the package (error 90255, studio-mas-build
      49939115536 at 0600 and 49960051602 at 0604). mas-prepare.py widens the read bits; the signer only checks,
      before anything else and again before packaging. check_package then reads the same rule back from the package.
    """
    for path in app_paths(app):
        mode = path.lstat().st_mode
        if stat.S_ISLNK(mode):
            target = os.readlink(path)
            try:
                inside = (path.parent / target).resolve().is_relative_to(app)
            except (OSError, RuntimeError):
                inside = False
            if os.path.isabs(target) or not inside:
                raise SigningError(f"symlink leaves the app: {path.relative_to(app.parent)}")
            continue
        needed = DIRECTORY_BITS if stat.S_ISDIR(mode) else FILE_BITS
        if mode & needed != needed:
            raise SigningError(f"not readable by every user, so root-only once installed (Apple 90255): "
                               f"{path.relative_to(app.parent)} ({oct(stat.S_IMODE(mode))})")


def write_file(path, data, mode=None):
    """Write in place, never through a link: O_NOFOLLOW refuses a symlink at the path itself."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o644)
    with os.fdopen(fd, "wb") as out:
        if mode is not None:
            os.fchmod(out.fileno(), mode)
        out.write(data)


def executable(path, app):
    # Bundles and Mach-O executables run as processes and need the sandbox;
    # libraries, frameworks and .node modules load into one and carry none.
    if path == app or path.suffix in {".app", ".xpc", ".appex"}:
        return True
    if path.is_dir() or path.suffix in {".dylib", ".node", ".so"}:
        return False
    return "executable" in run("file", "-b", path)


def app_entitlements(args, scratch):
    policy = plistlib.loads((ENTITLEMENTS / "app.plist").read_bytes())
    policy.update({"com.apple.application-identifier": f"{args.team_id}.{BUNDLE_ID}",
                   "com.apple.developer.team-identifier": args.team_id,
                   "com.apple.security.application-groups": [f"{args.team_id}.{BUNDLE_ID}"]})
    path = scratch / "app.entitlements.plist"
    path.write_bytes(plistlib.dumps(policy))
    return path


def bundle_executables(app, objects):
    """Map the main executable of every .app, .xpc and .appex in the package to its bundle.

    codesign stores a bundle's signature in that file, so signing the bundle replaces whatever the file was signed
    with before (studio-mas-build 49929560182: the app's executable, signed alone with inherit.plist, read back the
    app's entitlements). So it is never signed alone: its bundle signs it, and it carries the bundle's file. The
    file is CFBundleExecutable or, without that key, the bundle's own name, which is what codesign uses: the
    Electron helpers in this app have no CFBundleExecutable.

    Bundles are found by walking the package, not from the Mach-O list, so a bundle whose executable is missing or is
    a script is still found (G1 g185). Each one's main executable must be a regular file at that exact path (no
    directory, no symlink on the way) that is itself in the Mach-O list, or the signer refuses before signing.
    Symlinked bundle directories are not walked; code_objects already refuses one that leaves the app.
    """
    listed = set(objects)
    bundles = [app, *sorted(p for p in app.rglob("*")
                            if p.suffix in {".app", ".xpc", ".appex"} and not p.is_symlink() and p.is_dir())]
    owners = {}
    for bundle in bundles:
        name = bundle.relative_to(app.parent)
        try:
            info = plistlib.loads((bundle / "Contents/Info.plist").read_bytes())
        except (OSError, ExpatError, ValueError):
            raise SigningError(f"bundle without a readable Contents/Info.plist: {name}") from None
        file = info.get("CFBundleExecutable", bundle.stem) if isinstance(info, dict) else None
        if not isinstance(file, str) or file in {"", ".", ".."} or "/" in file:
            raise SigningError(f"bundle main executable is not a file name ({file!r}): {name}")
        path = bundle / "Contents/MacOS" / file
        if path.is_symlink() or not path.is_file() or path.resolve() != path or path not in listed:
            raise SigningError(f"bundle main executable is not a signable Mach-O: {path.relative_to(app.parent)}")
        owners[path] = bundle
    return owners


def sign_objects(app, objects, args, scratch):
    """Sign every object but a bundle's main executable, which its bundle signs (objects come deepest first, so a
    bundle after its contents). Return the main entitlements file and, per object, the file its signature carries
    (or None)."""
    owners = bundle_executables(app, objects)
    main = app_entitlements(args, scratch)
    policies = {}
    for path in objects:
        if path in owners:
            continue
        command = ["codesign", "--force", "--sign", args.identity, "--keychain", args.keychain]
        policies[path] = main if path == app else ENTITLEMENTS / "inherit.plist" if executable(path, app) else None
        if policies[path] is not None:
            command += ["--entitlements", policies[path]]
        # Never --deep when signing: every object is listed explicitly.
        run(*command, path)
    for path, bundle in owners.items():
        policies[path] = policies[bundle]
    return main, policies


def granted_entitlements(path, name):
    """The entitlements codesign reads back from a signed object: stdout alone, parsed strictly.

    codesign writes the XML plist to stdout and "Executable=<path>" to stderr; run() would join the two (studio-mas-build
    49850054332 attempt 3). Empty stdout means no entitlements. Anything else must be exactly one XML plist holding a
    dict: trailing data, a second document or another format is refused, never sliced away (G1 g182).
    """
    result = subprocess.run(["codesign", "--display", "--entitlements", "-", "--xml", str(path)],
                            capture_output=True, timeout=180, check=False)
    if result.returncode:
        raise SigningError(f"codesign --display --entitlements failed ({result.returncode}): {name}")
    if not result.stdout.strip():
        return {}
    try:
        values = plistlib.loads(result.stdout, fmt=plistlib.FMT_XML)
    except (ExpatError, ValueError) as error:
        raise SigningError(f"entitlements read back as something other than one XML plist ({error}): {name}") from None
    if not isinstance(values, dict):
        raise SigningError(f"entitlements read back as a plist that is not a dictionary: {name}")
    return values


def plist_bytes(values):
    return plistlib.dumps(values, fmt=plistlib.FMT_XML, sort_keys=True)


def verify(app, objects, args, kind, policies):
    for path in objects:
        name = path.relative_to(app.parent)
        details = run("codesign", "--display", "--verbose=4", path)
        if (f"TeamIdentifier={args.team_id}" not in details
                or f"Authority={kind}:" not in details):
            raise SigningError(f"missing Team ID or {kind} authority: {name}")
        granted = granted_entitlements(path, name)
        if executable(path, app) and granted.get(SANDBOX) is not True:
            raise SigningError(f"Mach-O without the sandbox entitlement: {name}")
        # Exactly the file its signature carries (its own, or its bundle's for a bundle's main executable): no key
        # missing, added or changed (G1 g182). Compared as serialized plists, so a type counts too: Python has
        # True == 1, a plist has <true/> != <integer>1</integer> (G1 g183).
        policy = policies[path]
        expected = plistlib.loads(Path(policy).read_bytes()) if policy is not None else {}
        if plist_bytes(granted) != plist_bytes(expected):
            missing = sorted(expected.keys() - granted.keys())
            extra = sorted(granted.keys() - expected.keys())
            changed = sorted(k for k in expected.keys() & granted.keys()
                             if plist_bytes({k: expected[k]}) != plist_bytes({k: granted[k]}))
            raise SigningError(f"entitlements differ from the signing file: {name}: "
                               f"missing {missing}, extra {extra}, changed {changed}")
    run("codesign", "--verify", "--deep", "--strict", "--all-architectures", app)


def package(app, output, args, installer):
    pkg = output / PACKAGE
    if pkg.exists():
        raise SigningError(f"refusing to overwrite package: {pkg}")
    run("productbuild", "--component", app, "/Applications", "--sign", args.installer_identity,
        "--keychain", args.keychain, pkg, timeout=900)
    signature = run("pkgutil", "--check-signature", pkg)
    if installer not in signature or f"({args.team_id})" not in signature:
        raise SigningError("package signature does not show the installer identity")
    return pkg, check_package(pkg, app)


# One row of `lsbom -p mugf`: octal mode (type bits included), numeric uid and gid, and a nonempty path.
BOM_ROW = re.compile(r"([0-7]+)\t([0-9]+)\t([0-9]+)\t(.+)")


def package_boms(expanded):
    """Exactly one Bom for each component package the expanded package's Distribution installs.

    A glob over "*.pkg/Bom" would skip a component without one, so one nonempty Bom could hide a missing sibling
    (G1 g197). The Distribution names each component as a pkg-ref whose text is "#<file>"; the component directories
    present must be exactly those, and each must hold a regular Bom file.
    """
    try:
        root = ElementTree.fromstring((expanded / "Distribution").read_bytes())
    except (OSError, ElementTree.ParseError) as error:
        raise SigningError(f"cannot read the package's Distribution: {error}") from None
    listed = sorted({unquote(ref.text.strip()[1:]) for ref in root.iter("pkg-ref")
                     if ref.text and ref.text.strip().startswith("#")})
    if not listed:
        raise SigningError("the package's Distribution lists no component package")
    for name in listed:
        if "/" in name or name in {".", ".."} or not name.endswith(".pkg"):
            raise SigningError(f"the package's Distribution names an odd component: {name!r}")
    present = sorted(child.name for child in expanded.iterdir() if child.name.endswith(".pkg"))
    if present != listed:
        raise SigningError(f"component packages differ from the Distribution: listed {listed}, present {present}")
    boms = []
    for name in listed:
        bom = expanded / name / "Bom"
        if bom.is_symlink() or not bom.is_file():
            raise SigningError(f"component {name} has no Bom")
        boms.append(bom)
    return boms


def check_package(pkg, app):
    """Read what the package itself records, and refuse it unless it is the signed app and every user can read it.

    check_tree reads the app; this reads what productbuild wrote, which is what the installer applies and what Apple
    checks. In studio-mas-build 49960051602 the app passed an o+r check, the package recorded package.json as 0604,
    and Apple refused it (90255) after the run had signed everything. pkgutil --expand gives each component's Bom
    (package_boms), and `lsbom -p mugf` lists its mode, uid, gid and path.

    - Rows: each must hold an octal mode, a numeric uid and gid, and a nonempty path; anything else is a refusal. A
      path listed twice is a refusal ("." aside, which every component lists).
    - Coverage: the paths must be exactly "." plus every path of the signed app's walk (app_paths), so an empty
      listing, a missing entry or an extra one is a refusal (G1 g197).
    - Modes: a file or symlink needs a+r and a directory a+rx. The payload root "." is exempt only at mode exactly 0,
      as productbuild records it (so does Apple DTS's reference listing in developer forums thread 788895); a "."
      with any other mode must meet the directory rule.
    Returns the number of rows checked.
    """
    rows = []
    with tempfile.TemporaryDirectory(prefix="hps-mas-package-") as scratch:
        expanded = Path(scratch) / "expanded"
        run("pkgutil", "--expand", pkg, expanded, timeout=900)
        for bom in package_boms(expanded):
            for line in run("lsbom", "-p", "mugf", bom).splitlines():
                row = BOM_ROW.fullmatch(line)
                if not row:
                    raise SigningError(f"cannot read a Bom line of {bom.parent.name}: {line[:200]!r}")
                rows.append((bom.parent.name, row[4], int(row[1], 8)))
    paths, twice = set(), set()
    for _, path, _ in rows:
        if path in paths and path != ".":
            twice.add(path)
        paths.add(path)
    if twice:
        raise SigningError(f"listed twice in the package Bom: {', '.join(sorted(twice)[:10])}")
    expected = {"."} | {f"./{path.relative_to(app.parent)}" for path in app_paths(app)}
    missing, extra = sorted(expected - paths), sorted(paths - expected)
    if missing or extra:
        def first(items):
            return ", ".join(items[:10]) + (f" and {len(items) - 10} more" if len(items) > 10 else "")
        raise SigningError(f"the package Bom is not the signed app: missing {len(missing)} ({first(missing)}), "
                           f"extra {len(extra)} ({first(extra)})")
    unreadable = []
    for component, path, mode in rows:
        if path == "." and mode == 0:
            continue
        needed = DIRECTORY_BITS if path == "." or stat.S_ISDIR(mode) else FILE_BITS
        if mode & needed != needed:
            unreadable.append(f"{component}:{path} ({oct(mode)})")
    if unreadable:
        more = f" and {len(unreadable) - 20} more" if len(unreadable) > 20 else ""
        raise SigningError("package entries not readable by every user, so root-only once installed (Apple 90255): "
                           + ", ".join(unreadable[:20]) + more)
    return len(rows)


def provenance():
    ci = os.environ.get("GITHUB_ACTIONS") == "true"
    run_id, attempt = os.environ.get("GITHUB_RUN_ID", ""), os.environ.get("GITHUB_RUN_ATTEMPT", "")
    if ci and (os.environ.get("GITHUB_REPOSITORY") != "hypeproof/hypeproof-studio"
               or not re.fullmatch(r"[1-9][0-9]*", run_id) or not re.fullmatch(r"[1-9][0-9]*", attempt)):
        raise SigningError("CI receipt requires the Studio repository and actual run identity")
    return {"kind": "github-actions" if ci else "local",
            "run_id": int(run_id) if ci else None, "run_attempt": int(attempt) if ci else None}


@contextlib.contextmanager
def install_umask():
    """Files created in here (codesign's _CodeSignature, productbuild's input) get a root install's mode: readable.

    The store lane sets umask 077 for its own key files, and the signer inherits it. codesign then writes every
    _CodeSignature file as 0600 (seen with the real tool on mac2, macOS 27.2.1), which Apple refuses (90255). In
    studio-mas-build 49948415598 check_tree stopped the package on Electron Framework's CodeResources (0600). The
    signer owns what it creates, so it does not depend on its caller's umask. No key material is created in here: the
    keychain comes from the caller, and the signer only adds it to the search list. The caller's umask comes back in
    a finally, so an error cannot leave 022 behind for the lane's later key handling.
    """
    previous = os.umask(0o022)
    try:
        yield
    finally:
        os.umask(previous)


def release(args):
    validate_inputs(args)
    app, output, evidence = Path(args.app).resolve(), Path(args.output).resolve(), Path(args.evidence).resolve()
    if app.suffix != ".app" or not app.is_dir() or Path(args.app).is_symlink():
        raise SigningError("an explicit existing .app directory is required")
    if output.is_relative_to(app) or evidence.is_relative_to(app) or output == evidence:
        raise SigningError("output and evidence must be distinct directories outside the app")
    if not re.fullmatch(r"[a-f0-9]{40}", args.source_sha or ""):
        raise SigningError("full source SHA required")
    info = check_bundle(app, args)
    profile = read_profile(args)
    origin = provenance()
    output.mkdir(parents=True, exist_ok=True)
    evidence.mkdir(parents=True, exist_ok=True)
    receipt_path = output / RECEIPT
    if receipt_path.exists():
        raise SigningError("immutable signing receipt already exists; use it, do not re-sign")
    if any(evidence.iterdir()):
        raise SigningError("nonempty evidence directory; use a new one")
    with install_umask(), signing_keychain(args):
        kind, installer = check_identities(args)
        # Bundle mutations happen before the first signature, never after.
        info["ElectronTeamID"] = args.team_id
        info["LSApplicationCategoryType"] = "public.app-category.education"
        write_file(app / "Contents/Info.plist", plistlib.dumps(info))
        # Not the umask's mode: the root-owned install must stay readable by every user (Apple 90255).
        write_file(app / "Contents/embedded.provisionprofile", Path(args.profile).read_bytes(), 0o644)
        objects = code_objects(app)
        main, policies = sign_objects(app, objects, args, evidence)
        verify(app, objects, args, kind, policies)
        # codesign writes files too (_CodeSignature); check again what productbuild will package.
        check_tree(app)
        pkg, entries = (None, None) if args.development else package(app, output, args, installer)
    receipt = {
        "schema": SCHEMA, "repository": "hypeproof/hypeproof-studio", "platform": "darwin-arm64-mas",
        "mode": "development" if args.development else "app-store",
        "source_sha": args.source_sha, "team_id": args.team_id, "bundle_id": BUNDLE_ID,
        "bundle_version": info["CFBundleShortVersionString"], "provenance": origin,
        # No App Store upload lane exists yet; a later workflow decides eligibility.
        "release_eligible": False,
        "signing": {"type": kind, "certificate_sha1": args.identity.upper(), "sandbox": True,
                    "installer_type": installer,
                    "installer_certificate_sha1": None if args.development else args.installer_identity.upper()},
        "profile": {"uuid": profile.get("UUID"), "name": profile.get("Name"),
                    "sha256": sha256(Path(args.profile)),
                    "expires": profile["ExpirationDate"].replace(tzinfo=timezone.utc).isoformat()},
        "entitlements_sha256": {"app": sha256(main), "inherit": sha256(ENTITLEMENTS / "inherit.plist")},
        "objects": [str(p.relative_to(app)) or "." for p in objects],
        "signed_by_their_bundle": sorted(str(p.relative_to(app)) for p in bundle_executables(app, objects)),
        "app_tree_sha256": tree_hash(app),
        "verification": {"codesign": True, "sandbox_every_executable": True,
                         "package_signature": pkg is not None, "package_entries_readable": entries},
        "artifact": None if pkg is None else {"name": pkg.name, "sha256": sha256(pkg),
                                              "bytes": pkg.stat().st_size},
    }
    write_once(receipt_path, receipt)
    print(json.dumps({"receipt": str(receipt_path), "artifact": receipt["artifact"], "mode": receipt["mode"]}))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["release"])
    parser.add_argument("--identity", default=os.environ.get("HPS_MAS_APP_SHA1"))
    parser.add_argument("--installer-identity", default=os.environ.get("HPS_MAS_INSTALLER_SHA1"))
    parser.add_argument("--team-id", default=os.environ.get("HPS_APPLE_TEAM_ID"))
    parser.add_argument("--keychain", default=os.environ.get("HPS_MAS_SIGNING_KEYCHAIN"))
    parser.add_argument("--profile", default=os.environ.get("HPS_MAS_PROFILE"))
    parser.add_argument("--development", action="store_true",
                        help="Apple Development identity and macOS App Development profile; no package")
    parser.add_argument("--app")
    parser.add_argument("--output", default="dist")
    parser.add_argument("--evidence")
    parser.add_argument("--source-sha", default=os.environ.get("BUILD_SOURCEVERSION"))
    args = parser.parse_args()
    try:
        if not args.app or not args.evidence:
            raise SigningError("release requires --app and --evidence")
        release(args)
    except (SigningError, OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(f"macos-sign-mas: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
