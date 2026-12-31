#!/bin/bash
# Lays out the built Mac app for signing, as dist/Fancy.xcarchive.zip, and shows its checksum. Run `pnpm desktop` first.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
archive="$work/Fancy.xcarchive"; app="$archive/Products/Applications/Fancy.app"
version=$(plutil -extract CFBundleShortVersionString raw dist/Fancy.app/Contents/Info.plist)
mkdir -p "$(dirname "$app")"; ditto dist/Fancy.app "$app"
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
rm -f dist/Fancy.xcarchive.zip; ditto -c -k --keepParent "$archive" dist/Fancy.xcarchive.zip
echo "Fancy $version for signing, checksum:"; shasum -a 256 dist/Fancy.xcarchive.zip | cut -d' ' -f1
