/**
 * Builds the desktop app for this computer: `pnpm desktop`. Installers end up in `dist/`.
 * With --e2e it builds the one that e2e/run.mjs drives, without installers.
 */
import { execFileSync } from "node:child_process";
import { cpSync, globSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { cache, desktop, download, downloads } from "./download.mjs";

const e2e = process.argv.includes("--e2e");
const mac = process.platform === "darwin";
const { version } = JSON.parse(readFileSync(join(desktop, "../../package.json"), "utf8"));
const target = join(desktop, "src-tauri/target");
const env = { ...process.env, CARGO_TARGET_DIR: target };
const args = ["exec", "tauri", "build", "--ci"];
if (e2e) args.push("--debug", "--features", "e2e", ...(mac ? ["--bundles", "app"] : ["--no-bundle"]));

if (!mac && !e2e) {
  // Tauri would fetch the newest of these. Finding them in its cache, it takes the ones that were checked.
  for (const [name, file] of Object.entries(downloads.appimage)) await download(name, file, 0o755);
  Object.assign(env, { XDG_CACHE_HOME: cache, LDAI_RUNTIME_FILE: join(cache, "runtime-x86_64"), NO_STRIP: "true" });
}
args.push("--", "--locked");
execFileSync("pnpm", args, { cwd: desktop, env, stdio: "inherit" });

if (mac) {
  // The hardened runtime is what a signed app gets, so an unsigned one gets it too. Inner parts come first.
  const contents = join(target, e2e ? "debug" : "release", "bundle/macos/Fancy.app/Contents");
  const sign = (file, ...options) => execFileSync("codesign", ["--force", "--sign", "-", "--options", "runtime", ...options, file], { stdio: "inherit" });
  sign(join(contents, "Frameworks/libsql.node"));
  sign(join(contents, "MacOS/fancy-server"), "--entitlements", join(desktop, "mac/server-unsigned.entitlements"));
  sign(resolve(contents, ".."));
}

if (!e2e) {
  const program = mac ? "release/bundle/macos/Fancy.app/Contents/MacOS/fancy" : "release/fancy";
  if (readFileSync(join(target, program)).includes("fancy-e2e-commands")) throw new Error("The app contains the test's commands");
  const dist = join(desktop, "dist");
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist);
  const bundles = join(target, "release/bundle");
  if (mac) cpSync(join(bundles, "macos/Fancy.app"), join(dist, "Fancy.app"), { recursive: true, verbatimSymlinks: true });
  // Without a version in their names, the website can link to the latest ones.
  else for (const [kind, type] of [["deb", "deb"], ["appimage", "AppImage"]]) {
    const [file] = globSync(join(bundles, kind, `Fancy_${version}_*.${type}`));
    cpSync(file, join(dist, `Fancy-linux-x64.${type}`));
  }
  console.log(`In apps/desktop/dist: ${readdirSync(dist).join(", ")}`);
}
