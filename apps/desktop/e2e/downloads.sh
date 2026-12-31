#!/usr/bin/env bash
# Starts each finished Linux download with a home folder of its own and checks that Fancy answers, then ends with it.
# These have no way in for a test, so this looks from outside. The window itself is tested by run.mjs.
set -uo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d); fail=0; trap 'rm -rf "$work"' EXIT
ok() { if eval "$2"; then echo "ok    $1"; else echo "FAIL  $1"; fail=1; fi; }
answers() { curl -s -o /dev/null -m 2 "http://127.0.0.1:$1/login"; }

server() { ss -Hltnp "sport = :$1" | grep -o 'pid=[0-9]*' | cut -d= -f2; }

try() { # name, program
	local home="$work/$1" port="" server="" i
	mkdir -p "$home"
	env -u XDG_DATA_HOME -u XDG_CONFIG_HOME -u XDG_CACHE_HOME HOME="$home" \
		xvfb-run -a dbus-run-session --config-file=e2e/bus.conf "$2" > "$home/log" 2>&1 &
	# The port is saved once the server answers and the window can be signed in.
	for i in $(seq 240); do port=$(grep -o '[0-9]\+' "$home/.local/share/com.carmelosantana.fancy/settings.json" 2>/dev/null) && break; sleep .25; done
	server=$(server "${port:-0}")
	ok "$1 starts" '[ -n "$server" ] && answers "$port"'
	ok "$1 runs on its own Node.js" '[ "$(basename "$(readlink "/proc/$server/exe")")" = fancy-server ]'
	[ -z "$server" ] || kill "$(ps -o ppid= -p "$server" | tr -d ' ')"
	for i in $(seq 40); do answers "$port" || break; sleep .25; done
	ok "$1 ends completely" '! answers "$port"'
	[ $fail = 0 ] || for i in "$home/log" "$home/.local/share/com.carmelosantana.fancy/fancy.log"; do echo "--- $(basename "$i")"; tail -n 20 "$i"; done
}

dpkg-deb -x dist/Fancy-linux-x64.deb "$work/deb"
ok "the package brings no program called node" '[ "$(ls "$work/deb/usr/bin")" = fancy ]'
try deb "$work/deb/usr/bin/fancy"
chmod +x dist/Fancy-linux-x64.AppImage
try appimage "$PWD/dist/Fancy-linux-x64.AppImage"
exit $fail
