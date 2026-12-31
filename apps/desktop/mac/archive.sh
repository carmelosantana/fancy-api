#!/bin/bash
# Lays out the Mac app for signing: mac/archive.sh [folder, else /Users/Shared/fancy]. Run `pnpm desktop` first.
# The Mac user who builds need not be the one with the Apple account. That one then runs sign.sh there.
set -euo pipefail
cd "$(dirname "$0")/.."
to="${1:-/Users/Shared/fancy}"; archive="$to/Fancy.xcarchive"; app="$archive/Products/Applications/Fancy.app"
version=$(plutil -extract CFBundleShortVersionString raw dist/Fancy.app/Contents/Info.plist)
# Only its owner can change what is signed. The other user leaves the result in signed/.
mkdir -p "$to/signed"; chmod 755 "$to"; chmod 1777 "$to/signed"
rm -rf "$archive"; mkdir -p "$(dirname "$app")"; ditto dist/Fancy.app "$app"
# Signing with a team keeps the permissions that are found here, so these are the final ones.
codesign --force --sign - --options runtime --entitlements mac/server.entitlements "$app/Contents/MacOS/fancy-server"
codesign --force --sign - --options runtime "$app"
cat > "$archive/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
	<key>ApplicationProperties</key><dict>
		<key>ApplicationPath</key><string>Applications/Fancy.app</string>
		<key>Architectures</key><array><string>arm64</string></array>
		<key>CFBundleIdentifier</key><string>com.carmelosantana.fancy</string>
		<key>CFBundleShortVersionString</key><string>$version</string>
		<key>CFBundleVersion</key><string>$version</string>
		<key>SigningIdentity</key><string></string>
		<key>Team</key><string>634XY739TS</string>
	</dict>
	<key>ArchiveVersion</key><integer>2</integer>
	<key>CreationDate</key><date>$(date -u +%Y-%m-%dT%H:%M:%SZ)</date>
	<key>Name</key><string>Fancy</string>
	<key>SchemeName</key><string>Fancy</string>
</dict></plist>
P
plutil -lint -s "$archive/Info.plist"
install -m 755 mac/sign.sh "$to/"; install -m 644 mac/export-options.plist mac/upload-options.plist "$to/"
chmod -R go+rX "$archive"
echo "Ready: Fancy $version. Next, as the Mac user with the Apple account: $to/sign.sh"
