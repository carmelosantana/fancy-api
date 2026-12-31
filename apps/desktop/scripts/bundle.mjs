/**
 * Builds the desktop app for this computer: `pnpm desktop`. Installers end up in `dist/`.
 * With --e2e it builds the one that e2e/run.mjs drives, without installers.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { cache, desktop, download, downloads } from "./download.mjs";

const e2e = process.argv.includes("--e2e");
const mac = process.platform === "darwin";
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

if (!e2e) {
  const program = mac ? "release/bundle/macos/Fancy.app/Contents/MacOS/fancy" : "release/fancy";
  if (readFileSync(join(target, program)).includes("fancy-e2e-commands")) throw new Error("The app contains the test's commands");
  const dist = join(desktop, "dist");
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist);
  const made = mac ? ["macos/Fancy.app"] : ["deb", "appimage"].flatMap((kind) => readdirSync(join(target, "release/bundle", kind)).filter((name) => /\.(deb|AppImage)$/.test(name)).map((name) => `${kind}/${name}`));
  for (const file of made) cpSync(join(target, "release/bundle", file), join(dist, basename(file)), { recursive: true, verbatimSymlinks: true });
  console.log(`In apps/desktop/dist: ${readdirSync(dist).join(", ")}`);
}
