#!/bin/bash
# Signs Fancy with your Apple team and lets Apple check it. Run your own copy of this file, taken from the repository,
# as the Mac user whose Xcode has the team:
#
#   sign.sh <checksum of the build> [folder with Fancy.xcarchive.zip, else /Users/Shared/fancy]
#
#   - Takes only the build with that checksum. The Desktop workflow on GitHub shows it. Nothing of the build is run here.
#   - Uses your "Developer ID Application" certificate. If there is none, Xcode makes one at Apple.
#   - Sends the app to Apple's notary service, which looks for malware. It is not published anywhere.
#   - Revokes nothing, removes nothing and installs nothing.
# The work is done in a folder that only you can open: ~/Library/Application Support/Fancy signing/<time>
# The signed app and a log without e-mail addresses are then copied to signed/ in the folder with the build.
set -uo pipefail
umask 077
checksum="${1:-}"; from="${2:-/Users/Shared/fancy}"; mine="$HOME/Library/Application Support/Fancy signing"; team=634XY739TS
now=$(date +%Y%m%d-%H%M%S); out="$mine/$now"; archive="$out/Fancy.xcarchive"; app="$out/Fancy.app"
mkdir -p "$out" && chmod 700 "$mine" || exit 1

options() { # export: only sign. upload: sign and send to Apple.
	cat <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
	<key>method</key><string>developer-id</string>
	<key>destination</key><string>$1</string>
	<key>signingStyle</key><string>automatic</string>
	<key>teamID</key><string>$team</string>
</dict></plist>
P
}

# Every program in the app must carry the team's signature. Apple refuses the app otherwise.
signed() {
	local app="$1" part who ok=yes
	codesign --verify --deep --strict "$app" || ok=no
	for part in "$app" "$app/Contents/MacOS/fancy" "$app/Contents/MacOS/fancy-server" "$app/Contents/Frameworks/libsql.node"; do
		who=$(codesign -dvv "$part" 2>&1)
		grep -q "^TeamIdentifier=$team" <<<"$who" && grep -q "^Authority=Developer ID Application" <<<"$who" && grep -q "flags=.*runtime" <<<"$who" ||
			{ echo "Not signed as it should be: ${part#"$app/"}"; echo "$who"; ok=no; }
	done
	if codesign -d --entitlements - "$app/Contents/MacOS/fancy-server" 2>/dev/null | grep -qE "get-task-allow|disable-library-validation"; then echo "The server may do more than it should."; ok=no; fi
	[ $ok = yes ]
}

sign() {
	# What is checked is the copy that is then signed, not the original.
	cp "$from/Fancy.xcarchive.zip" "$out/build.zip" && echo "$checksum  $out/build.zip" | shasum -a 256 -c --status ||
		{ echo "RESULT: NOT SIGNED. This is not the build with that checksum."; return 1; }
	ditto -x -k "$out/build.zip" "$out" || { echo "RESULT: NOT SIGNED. The build could not be unpacked."; return 1; }
	options export > "$out/export.plist"; options upload > "$out/upload.plist"
	echo "Signing for team $team."
	xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/try" -exportOptionsPlist "$out/export.plist" -allowProvisioningUpdates ||
		{ echo "RESULT: NOT SIGNED. The reason is above."; return 1; }
	signed "$out/try/Fancy.app" || { echo "RESULT: NOT SIGNED COMPLETELY. Nothing was sent to Apple. See above."; return 1; }
	echo "Sending it to Apple. This can take a few minutes."
	xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/upload" -exportOptionsPlist "$out/upload.plist" -allowProvisioningUpdates | grep -v "Progress" ||
		{ echo "RESULT: NOT SENT. The reason is above."; return 1; }
	echo "Waiting for Apple's answer, at most 30 minutes."
	local end=$((SECONDS + 1800)) said=""
	until said=$(xcodebuild -exportNotarizedApp -archivePath "$archive" -exportPath "$out" 2>&1); do
		[ $SECONDS -lt $end ] || { echo "$said"; echo "RESULT: SIGNED, BUT APPLE HAS NOT SAID YES. The reason is above."; return 1; }
		sleep 20
	done
	signed "$app" && xcrun stapler validate "$app" && spctl --assess --type execute -vv "$app" ||
		{ echo "RESULT: SIGNED, BUT A CHECK FAILED. See above."; return 1; }
	local copy; copy=$(mktemp -d "$from/signed/$now.XXXXXX") && ditto -c -k --keepParent "$app" "$copy/Fancy.zip" && chmod 755 "$copy" && chmod 644 "$copy/Fancy.zip" ||
		{ echo "RESULT: SIGNED, BUT NOT COPIED. It is in $out"; return 1; }
	echo "RESULT: SIGNED"
}

sign 2>&1 | sed -E 's/[^[:space:]"<(]+@[^[:space:]">)]+/[e-mail]/g' | tee "$out/sign.log"
# mktemp makes a new file and follows no link that somebody put there.
copy=$(mktemp "$from/signed/$now.log.XXXXXX") && cat "$out/sign.log" > "$copy" && chmod 644 "$copy"
grep -q "^RESULT: SIGNED$" "$out/sign.log"
