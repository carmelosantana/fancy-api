import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Each test starts dozens of small programs, which a busy computer does slowly.
vi.setConfig({ testTimeout: 60_000 });

/**
 * Runs sign.sh with a home and a shared folder of its own. Small stand-ins play
 * Apple's tools, so this needs no Mac and touches no account. In their world a
 * program is a file with its team's name, and `xcodebuild` signs what `signs` lists.
 */
let root: string;
let shared: string;
let home: string;

const PARTS = ["MacOS/fancy", "MacOS/fancy-server", "Frameworks/libsql.node"];
const app = (folder: string) => join(folder, "Fancy.app/Contents");

function tool(name: string, script: string) {
  writeFileSync(join(root, "bin", name), `#!/bin/bash\n${script}\n`, { mode: 0o755 });
}

function appleTools(signs: string[]) {
  tool("ditto", `case "$1" in -c) tar -cf "\${@: -1}" -C "$(dirname "\${@: -2:1}")" "$(basename "\${@: -2:1}")";; -x) mkdir -p "$4" && tar -xf "$3" -C "$4";; esac`);
  tool(
    "xcodebuild",
    `while [ $# -gt 0 ]; do case "$1" in -exportPath) out=$2;; -archivePath) from=$2;; -exportOptionsPlist) options=$2;; -exportNotarizedApp) notarized=yes;; esac; shift; done
echo "for someone@example.org"
if [ -z "\${notarized:-}" ] && grep -q upload "$options"; then echo sent > "$HOME/sent"; exit 0; fi
mkdir -p "$out" && cp -R "$from/Products/Applications/Fancy.app" "$out/"
for part in ${signs.join(" ")}; do echo '# 634XY739TS' >> "$out/Fancy.app/Contents/$part"; done`,
  );
  tool(
    "codesign",
    `last="\${@: -1}"; [ -d "$last" ] && last="$last/Contents/MacOS/fancy"
case "$*" in *-dvv*) grep -q 634XY739TS "$last" && printf 'Authority=Developer ID Application: X\\nTeamIdentifier=634XY739TS\\nflags=0x10000(runtime)\\n' >&2;; esac; exit 0`,
  );
  for (const name of ["spctl", "xcrun"]) tool(name, "exit 0");
}

/** Run from the signer's own folder, as the instructions say. */
function sign(checksum = createHash("sha256").update(readFileSync(join(shared, "Fancy.xcarchive.zip"))).digest("hex")) {
  const env = { HOME: home, PATH: `${join(root, "bin")}:/usr/bin:/bin` };
  const { status, stdout } = spawnSync("/bin/bash", [join(__dirname, "sign.sh"), checksum, shared], { encoding: "utf8", env });
  return { status, stdout };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fancy-sign-"));
  shared = join(root, "shared");
  home = join(root, "home");
  for (const folder of ["bin", "home", "shared/signed"]) mkdirSync(join(root, folder), { recursive: true });
  const contents = app(join(root, "Fancy.xcarchive/Products/Applications"));
  for (const part of PARTS) {
    mkdirSync(join(contents, part, ".."), { recursive: true });
    writeFileSync(join(contents, part), '#!/bin/sh\necho ran > "$HOME/ran"\n', { mode: 0o755 });
  }
  execFileSync("tar", ["-cf", join(shared, "Fancy.xcarchive.zip"), "-C", root, "Fancy.xcarchive"]);
});
afterEach(() => {
  // What was built elsewhere never runs as the one who signs.
  expect(existsSync(join(home, "ran"))).toBe(false);
  rmSync(root, { recursive: true, force: true });
});

test("hands over the signed app and a log without e-mail addresses", () => {
  appleTools(PARTS);
  const { status, stdout } = sign();
  expect(stdout).toMatch(/RESULT: SIGNED\n$/);
  expect(status).toBe(0);
  const handed = readdirSync(join(shared, "signed"));
  const log = readFileSync(join(shared, "signed", handed.find((name) => name.includes(".log"))!), "utf8");
  expect(log).toContain("RESULT: SIGNED");
  expect(log).not.toContain("someone@");
  expect(existsSync(join(shared, "signed", handed.find((name) => !name.includes(".log"))!, "Fancy.zip"))).toBe(true);
  // The work itself is done where only its owner can look.
  expect(statSync(join(home, "Library/Application Support/Fancy signing")).mode & 0o777).toBe(0o700);
});

test.each(PARTS)("sends nothing to Apple while %s is not signed", (missing) => {
  appleTools(PARTS.filter((part) => part !== missing));
  const { status, stdout } = sign();
  expect(stdout).toContain(`Not signed as it should be: Contents/${missing}`);
  expect(stdout).toMatch(/RESULT: NOT SIGNED COMPLETELY.*\n$/);
  expect(status).not.toBe(0);
  expect(existsSync(join(home, "sent"))).toBe(false);
  expect(readdirSync(join(shared, "signed")).filter((name) => !name.includes(".log"))).toEqual([]);
});

test("signs only the build with the checksum it was given", () => {
  appleTools(PARTS);
  for (const checksum of ["", "0".repeat(64)]) {
    const { status, stdout } = sign(checksum);
    expect(stdout).toMatch(/RESULT: NOT SIGNED. This is not the build with that checksum.\n$/);
    expect(status).not.toBe(0);
  }
  expect(existsSync(join(home, "sent"))).toBe(false);
});
