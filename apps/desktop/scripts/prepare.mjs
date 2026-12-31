/**
 * Collects what the desktop app brings along in `build/`: the built web app, Node.js,
 * and everybody's licenses. Run `pnpm build` first.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cache, desktop, download, downloads } from "./download.mjs";
import { licenses } from "./licenses.mjs";

const root = resolve(desktop, "../..");
const web = join(root, "apps/web");
const build = join(desktop, "build");
const server = join(build, "server");
const platform = `${process.platform}-${process.arch}`;

const node = downloads.node[platform];
if (!node) throw new Error(`There is no desktop app for ${platform}`);

const standalone = join(web, ".next/standalone");
if (!existsSync(standalone)) throw new Error("The web app is not built. Run `pnpm build` first.");

rmSync(build, { recursive: true, force: true });
mkdirSync(join(server, "apps/web"), { recursive: true });

cpSync(join(desktop, "server/main.cjs"), join(server, "main.cjs"));
for (const part of ["server.js", "package.json", ".next"]) {
  cpSync(join(standalone, "apps/web", part), join(server, "apps/web", part), { recursive: true });
}
cpSync(join(web, ".next/static"), join(server, "apps/web/.next/static"), { recursive: true });

/** pnpm links its packages together. Installers don't keep links reliably, so each package gets its plain place. */
const packages = new Set();
const store = join(standalone, "node_modules/.pnpm");
for (const entry of readdirSync(store)) {
  const modules = join(store, entry, "node_modules");
  if (!existsSync(modules)) continue;
  for (const item of readdirSync(modules, { withFileTypes: true })) {
    const names = item.name.startsWith("@") ? readdirSync(join(modules, item.name), { withFileTypes: true }).map((sub) => [`${item.name}/${sub.name}`, sub]) : [[item.name, item]];
    for (const [name, found] of names) {
      if (!found.isDirectory() || name === "typescript") continue; // Only building needs that one.
      if (packages.has(name)) throw new Error(`Two versions of ${name} are in use, and only one fits`);
      packages.add(name);
      cpSync(join(modules, name), join(server, "node_modules", name), { recursive: true });
    }
  }
}

// The database driver's native part. Next.js finds it by itself on Linux only.
const native = { "linux-x64": "linux-x64-gnu", "darwin-arm64": "darwin-arm64" }[platform];
const driver = join(server, "node_modules/@libsql", native);
const { version: driverVersion } = JSON.parse(readFileSync(join(server, "node_modules/libsql/package.json"), "utf8"));
cpSync(join(root, `node_modules/.pnpm/@libsql+${native}@${driverVersion}/node_modules/@libsql`, native), driver, { recursive: true });

if (process.platform === "darwin") {
  // A Mac app is signed as a whole only if its native code is in Contents/Frameworks (tauri.macos.conf.json).
  renameSync(join(driver, "index.node"), join(build, "libsql.node"));
  writeFileSync(join(driver, "index.js"), 'module.exports = require("../../../../../Frameworks/libsql.node");\n');
  const manifest = JSON.parse(readFileSync(join(driver, "package.json"), "utf8"));
  writeFileSync(join(driver, "package.json"), `${JSON.stringify({ ...manifest, main: "index.js" }, null, 2)}\n`);
}

const { version } = downloads.node;
const name = `node-v${version}-${platform}`;
const archive = await download(`${name}.tar.xz`, node);
execFileSync("tar", ["-xJf", archive, "-C", cache, `${name}/bin/node`, `${name}/LICENSE`]);
cpSync(join(cache, name, "bin/node"), join(build, "fancy-server"));
chmodSync(join(build, "fancy-server"), 0o755);

writeFileSync(
  join(build, "LICENSES.txt"),
  licenses({
    root,
    node: { version, text: readFileSync(join(cache, name, "LICENSE"), "utf8") },
    manifest: join(desktop, "src-tauri/Cargo.toml"),
    fonts: join(web, "app/fonts/LICENSE.txt"),
  }),
);
console.log(`Prepared Node.js ${version} and ${packages.size} packages for ${platform}`);
