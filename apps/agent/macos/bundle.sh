#!/bin/sh
# Builds target/release/BastardAgent.app: the release binary, Info.plist and icon, ad-hoc signed.
set -eu
[ "$(uname -s)" = Darwin ] || { echo 'BastardAgent.app is built on macOS only' >&2; exit 1; }
agent=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$agent"

cargo build --release --locked
version=$(cargo metadata --no-deps --format-version 1 --locked | sed -n 's/.*"name":"bastard-agent","version":"\([^"]*\)".*/\1/p')
[ -n "$version" ] || { echo 'could not read the crate version' >&2; exit 1; }

app=target/release/BastardAgent.app
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp target/release/bastard-agent "$app/Contents/MacOS/bastard-agent"
cp macos/Info.plist "$app/Contents/Info.plist"
cp macos/AppIcon.icns "$app/Contents/Resources/AppIcon.icns"
plutil -replace CFBundleShortVersionString -string "$version" "$app/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$version" "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist" >/dev/null
# Ad-hoc signature: the bundle ID then names the app in Accessibility. Each new build is a new
# code identity, so macOS may ask for Accessibility again after an update.
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"
echo "$agent/$app"
