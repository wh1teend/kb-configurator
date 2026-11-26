#!/bin/sh
# Regenerates AppIcon.icns from the configurator logo. Needs rsvg-convert and ImageMagick
# (brew install librsvg imagemagick); the committed .icns keeps bundling free of them.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
logo="$here/../../configurator/public/favicon.svg"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The logo's own <style> sets the fill, so the override needs !important.
printf 'path { fill: #fff !important }\n' > "$work/white.css"
rsvg-convert --stylesheet "$work/white.css" -w 520 -h 520 "$logo" -o "$work/logo.png"
# macOS icon grid: an 824 px rounded square centered on a 1024 px canvas.
magick -size 1024x1024 xc:none -fill '#16161a' -draw 'roundrectangle 100,100 923,923 185,185' \
    "$work/logo.png" -gravity center -composite "$work/icon.png"

mkdir "$work/AppIcon.iconset"
for size in 16 32 128 256 512; do
    magick "$work/icon.png" -resize "${size}x${size}" "$work/AppIcon.iconset/icon_${size}x${size}.png"
    magick "$work/icon.png" -resize "$((size * 2))x$((size * 2))" "$work/AppIcon.iconset/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$work/AppIcon.iconset" -o "$here/AppIcon.icns"
