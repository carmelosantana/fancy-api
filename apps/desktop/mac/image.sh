#!/bin/bash
# Makes the download from the signed app: mac/image.sh <Fancy.zip from sign.sh> <version>. It takes only an app of our team that Apple accepted.
set -euo pipefail
cd "$(dirname "$0")/.."
need='anchor apple generic and identifier "com.carmelosantana.fancy" and certificate leaf[subject.OU] = "634XY739TS"'
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
mkdir "$work/image"; ditto -x -k "$1" "$work/image"; app="$work/image/Fancy.app"
[ "$(ls -A "$work/image")" = Fancy.app ]
codesign --verify --deep --strict -R="$need" "$app"; xcrun stapler validate -q "$app"; spctl --assess --type execute "$app"
[ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$2" ]
# With a team's signature, macOS lets the server load only code of the same team. This is the first chance to try that.
"$app/Contents/MacOS/fancy-server" -e 'require(process.argv[1])' "$app/Contents/Frameworks/libsql.node"
ln -s /Applications "$work/image/Applications"
mkdir -p dist; to="dist/Fancy-mac-arm64.dmg"; rm -f "$to"
hdiutil create -quiet -volname Fancy -srcfolder "$work/image" -fs HFS+ -format ULFO "$to"
echo "Made apps/desktop/$to"
