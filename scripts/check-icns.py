#!/usr/bin/env python3
"""Does a Mac app icon hold every size macOS asks for, in a form macOS can read?

    python3 scripts/check-icns.py path/to/App.icns      (exit 0 = good)

The app icon up to v2026.1228.0 held only 128 px and three JPEG 2000 images. Recent macOS does not read
JPEG 2000 in an icon file, so the Finder and the Dock showed an empty picture (seen on macOS 15.7.7).
"""
import struct
import sys

# Type -> pixels. The ten slots of an iconset as `iconutil` writes them: 16 and 32 px as ARGB, the rest as PNG.
SLOTS = {"ic04": 16, "ic05": 32, "ic07": 128, "ic08": 256, "ic09": 512, "ic10": 1024, "ic11": 32, "ic12": 64, "ic13": 256, "ic14": 512}
PNG = b"\x89PNG\r\n\x1a\n"


def problems(data):
    if data[:4] != b"icns" or len(data) < 8 or struct.unpack(">I", data[4:8])[0] != len(data):
        return ["not a complete icon file"]
    found, out, at = set(), [], 8
    while at + 8 <= len(data):
        kind, size = data[at:at + 4].decode("latin-1"), struct.unpack(">I", data[at + 4:at + 8])[0]
        if size < 8 or at + size > len(data):
            return out + [f"{kind} is cut off"]
        body = data[at + 8:at + size]
        at += size
        if kind not in SLOTS:
            continue
        found.add(kind)
        if body.startswith(PNG):
            wide, high = struct.unpack(">II", body[16:24])
            if (wide, high) != (SLOTS[kind],) * 2:
                out.append(f"{kind} is {wide}x{high}, not {SLOTS[kind]} px")
        elif not (kind in ("ic04", "ic05") and body.startswith(b"ARGB")):
            out.append(f"{kind} ({SLOTS[kind]} px) is not a PNG")
    return out + [f"{kind} ({SLOTS[kind]} px) is missing" for kind in sorted(SLOTS.keys() - found)]


if __name__ == "__main__":
    with open(sys.argv[1], "rb") as f:
        bad = problems(f.read())
    print("; ".join(bad) if bad else "all ten sizes, no JPEG 2000")
    sys.exit(1 if bad else 0)
