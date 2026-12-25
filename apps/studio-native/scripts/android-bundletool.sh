#!/usr/bin/env bash
# Download the pinned bundletool jar to $1 and check its SHA-256 before anything runs it.
set -euo pipefail
version=1.18.3
sha256=a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29
dest="${1:?usage: android-bundletool.sh <destination.jar>}"
curl -sSfL --retry 3 -o "$dest" "https://github.com/google/bundletool/releases/download/$version/bundletool-all-$version.jar"
echo "$sha256  $dest" | sha256sum -c - > /dev/null || { rm -f "$dest"; echo "bundletool $version checksum mismatch" >&2; exit 1; }
echo "bundletool $version at $dest"
