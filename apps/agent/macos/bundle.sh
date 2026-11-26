#!/bin/sh
# Builds target/release/BastardAgent.app: the release binary, Info.plist and icon, signed.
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
# macOS keeps the Accessibility grant only while the designated requirement stays the same. A
# keychain identity keeps it across builds: BASTARD_AGENT_SIGN_IDENTITY, else a "BastardAgent Dev"
# identity if the login keychain has one. Without either the bundle is ad-hoc signed and each
# build is asked again.
default_identity='BastardAgent Dev'
if [ -z "${BASTARD_AGENT_SIGN_IDENTITY:-}" ] && security find-identity -v -p codesigning | grep -q "\"$default_identity\""; then
    BASTARD_AGENT_SIGN_IDENTITY=$default_identity
fi
identity=${BASTARD_AGENT_SIGN_IDENTITY:--}
echo "signing with: $identity" >&2
codesign --force --sign "$identity" --timestamp=none --identifier io.github.wh1teend.bastard-agent "$app"
codesign --verify --strict "$app"
echo "$agent/$app"
