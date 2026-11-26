#!/bin/sh
# Regenerates src/tray-icon.a8: the logo as a 64x64 8-bit alpha mask (row-major, top to bottom).
# Needs rsvg-convert and ImageMagick; the committed mask keeps the Rust build free of an SVG renderer.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# macOS scales the image to the menu bar height, so the logo gets a transparent margin to sit
# at the size of other menu bar icons instead of filling the bar.
rsvg-convert -w 44 -h 44 "$here/logo.svg" -o "$work/logo.png"
magick "$work/logo.png" -background none -gravity center -extent 64x64 -alpha extract -depth 8 gray:"$here/../src/tray-icon.a8"
