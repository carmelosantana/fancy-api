import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  tool("ditto", `[ "$1" = -c ] && { tar -cf "\${@: -1}" -C "$(dirname "\${@: -2:1}")" Fancy.app; exit; }; mkdir -p "$2" && cp -R "$1/." "$2/"`);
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

function sign() {
  const { status, stdout } = spawnSync("/bin/bash", [join(shared, "sign.sh")], { encoding: "utf8", env: { HOME: home, PATH: `${join(root, "bin")}:/usr/bin:/bin` } });
  return { status, stdout };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fancy-sign-"));
  shared = join(root, "shared");
  home = join(root, "home");
  for (const folder of ["bin", "home", "shared/signed"]) mkdirSync(join(root, folder), { recursive: true });
  for (const file of ["sign.sh", "export-options.plist", "upload-options.plist"]) copyFileSync(join(__dirname, file), join(shared, file));
  const contents = app(join(shared, "Fancy.xcarchive/Products/Applications"));
  for (const part of PARTS) {
    mkdirSync(join(contents, part, ".."), { recursive: true });
    writeFileSync(join(contents, part), "#!/bin/sh\n");
    chmodSync(join(contents, part), 0o755);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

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
