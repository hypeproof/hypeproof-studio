# HP Studio logo and app icon

These are the source files for the HP Studio mark: a white "HP" monogram with a lime accent on a near-black tile. The `.svg` files are the masters. Every `.png` is generated from them.

| File | Use |
|---|---|
| `hp-studio-mark.svg` | The mark alone, on a transparent background. For in-app and web use. |
| `hp-studio-app-icon.svg` | Square, full-bleed icon. The iOS master: Apple applies the corner mask. |
| `hp-studio-app-icon-macos.svg` | macOS icon: an 824 px rounded tile centred on a 1024 canvas, following Apple's macOS icon grid. |
| `hp-studio-app-icon-1024.png` | 1024 px render of the iOS master, for the asset catalog and App Store Connect. |
| `hp-studio-app-icon-macos-1024.png` | 1024 px render of the macOS icon, used to build `.icns`. |
| `hp-studio-logo-lockup.png` | Reference raster of the full lockup: the mark, the "HP Studio" wordmark and the "FROM INTENT TO REALITY" tagline. |

The wordmark is not vectorised yet. Use the lockup PNG only as a reference.

## Colours

| Role | Hex |
|---|---|
| Tile | `#0F0F10` |
| Mark | `#FAF7F5` |
| Accent (lime) | `#B5F20F` |

## Regenerating the PNGs

```sh
rsvg-convert -w 1024 -h 1024 hp-studio-app-icon.svg -o hp-studio-app-icon-1024.png
rsvg-convert -w 1024 -h 1024 hp-studio-app-icon-macos.svg -o hp-studio-app-icon-macos-1024.png
```

These masters live outside `assets/brand/` on purpose. `assets/brand/` is part of the Mac base key (`scripts/mac-base-key.sh`), so any file added there forces a 1–2 h full desktop build. The desktop icon is built from `assets/brand/hypeproof_cnl.svg` and its two siblings, via `install-brand-assets.sh` and `build_icons.sh` (see `.claude/rules/branding-swap.md`). To move the Windows and Linux icons to this mark, update those three SVGs from `hp-studio-app-icon-macos.svg` in one change.

The Mac app icon is the exception: it is the finished file `assets/brand/hp-studio-app.icns`, made from `hp-studio-app-icon-macos-1024.png`. `install-brand-assets.sh` puts it into the build, and `scripts/check-icns.py` refuses a file that lacks a size or holds JPEG 2000. To make it again (macOS):

```sh
mkdir a.iconset
for p in 16 32 128 256 512; do
  sips -z $p $p hp-studio-app-icon-macos-1024.png --out a.iconset/icon_${p}x${p}.png
  sips -z $((p*2)) $((p*2)) hp-studio-app-icon-macos-1024.png --out a.iconset/icon_${p}x${p}@2x.png
done
iconutil -c icns a.iconset -o ../../../assets/brand/hp-studio-app.icns
```
