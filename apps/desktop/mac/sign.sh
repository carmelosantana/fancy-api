#!/bin/bash
# Signs Fancy with your Apple team and lets Apple check it. Run it as the Mac user whose Xcode has the team.
#
#   - Uses your "Developer ID Application" certificate. If there is none, Xcode makes one at Apple.
#   - Sends the app to Apple's notary service, which looks for malware. It is not published anywhere.
#   - Revokes nothing, removes nothing and installs nothing.
# The work is done in a folder that only you can open: ~/Library/Application Support/Fancy signing/<time>
# The signed app and a log without e-mail addresses are then copied to signed/ here.
set -uo pipefail
umask 077
base="$(cd "$(dirname "$0")" && pwd)"; mine="$HOME/Library/Application Support/Fancy signing"; team=634XY739TS
now=$(date +%Y%m%d-%H%M%S); out="$mine/$now"; archive="$out/Fancy.xcarchive"; app="$out/Fancy.app"
mkdir -p "$out" && chmod 700 "$mine" || exit 1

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
	"$app/Contents/MacOS/fancy-server" -e 'require(process.argv[1])' "$app/Contents/Frameworks/libsql.node" || { echo "The signed server does not run."; ok=no; }
	[ $ok = yes ]
}

sign() {
	ditto "$base/Fancy.xcarchive" "$archive" || { echo "RESULT: NOT SIGNED. The app could not be copied."; return 1; }
	echo "Signing for team $team."
	xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/try" -exportOptionsPlist "$base/export-options.plist" -allowProvisioningUpdates ||
		{ echo "RESULT: NOT SIGNED. The reason is above."; return 1; }
	signed "$out/try/Fancy.app" || { echo "RESULT: NOT SIGNED COMPLETELY. Nothing was sent to Apple. See above."; return 1; }
	echo "Sending it to Apple. This can take a few minutes."
	xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out/upload" -exportOptionsPlist "$base/upload-options.plist" -allowProvisioningUpdates | grep -v "Progress" ||
		{ echo "RESULT: NOT SENT. The reason is above."; return 1; }
	echo "Waiting for Apple's answer, at most 30 minutes."
	local end=$((SECONDS + 1800)) said=""
	until said=$(xcodebuild -exportNotarizedApp -archivePath "$archive" -exportPath "$out" 2>&1); do
		[ $SECONDS -lt $end ] || { echo "$said"; echo "RESULT: SIGNED, BUT APPLE HAS NOT SAID YES. The reason is above."; return 1; }
		sleep 20
	done
	signed "$app" && xcrun stapler validate "$app" && spctl --assess --type execute -vv "$app" ||
		{ echo "RESULT: SIGNED, BUT A CHECK FAILED. See above."; return 1; }
	local copy; copy=$(mktemp -d "$base/signed/$now.XXXXXX") && ditto -c -k --keepParent "$app" "$copy/Fancy.zip" && chmod 755 "$copy" && chmod 644 "$copy/Fancy.zip" ||
		{ echo "RESULT: SIGNED, BUT NOT COPIED. It is in $out"; return 1; }
	echo "RESULT: SIGNED"
}

sign 2>&1 | sed -E 's/[^[:space:]"<(]+@[^[:space:]">)]+/[e-mail]/g' | tee "$out/sign.log"
# mktemp makes a new file and follows no link that somebody put there.
copy=$(mktemp "$base/signed/$now.log.XXXXXX") && cat "$out/sign.log" > "$copy" && chmod 644 "$copy"
grep -q "^RESULT: SIGNED$" "$out/sign.log"
