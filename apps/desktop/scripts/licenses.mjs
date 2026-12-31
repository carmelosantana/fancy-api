/** Writes the licenses of everything in the desktop app into one text. */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const run = (command, args, cwd) => JSON.parse(execFileSync(command, args, { cwd, encoding: "utf8", maxBuffer: 2 ** 28 }));

const textsIn = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((file) => file.isFile() && /^(licen[sc]e|copying|notice|unlicense)/i.test(file.name))
    .map((file) => readFileSync(join(folder, file.name), "utf8").replaceAll("\r\n", "\n").trim());

export function licenses({ root, node, manifest, fonts }) {
  const parts = [
    { name: `Node.js ${node.version}`, license: "MIT and others", texts: [node.text.trim()] },
    { name: "Geist and IBM Plex Mono", license: "OFL-1.1", texts: [readFileSync(fonts, "utf8").trim()] },
  ];

  const byLicense = run("pnpm", ["--filter", "web", "licenses", "list", "--prod", "--json"], root);
  for (const { name, versions, paths, license } of Object.values(byLicense).flat()) {
    parts.push({ name: `${name} ${versions.join(", ")}`, license, texts: textsIn(paths[0]) });
    if (name !== "next") continue;
    // Next.js carries copies of other packages.
    const compiled = join(paths[0], "dist/compiled");
    for (const folder of readdirSync(compiled, { recursive: true, withFileTypes: true })) {
      const path = join(folder.parentPath, folder.name);
      const texts = folder.isDirectory() ? textsIn(path) : [];
      if (texts.length) parts.push({ name: `${path.slice(compiled.length + 1)}, in Next.js`, license: "", texts });
    }
  }

  const host = /host: (\S+)/.exec(execFileSync("rustc", ["-vV"], { encoding: "utf8" }))[1];
  const crates = run("cargo", ["metadata", "--format-version=1", "--locked", `--filter-platform=${host}`, `--manifest-path=${manifest}`], root);
  const used = new Set(crates.resolve.nodes.map((crate) => crate.id));
  for (const crate of crates.packages) {
    if (crate.source === null || !used.has(crate.id)) continue;
    parts.push({ name: `${crate.name} ${crate.version}`, license: crate.license ?? "", texts: textsIn(dirname(crate.manifest_path)) });
  }

  const byText = new Map();
  const without = [];
  for (const { name, license, texts } of parts) {
    const title = license ? `${name} (${license})` : name;
    if (texts.length === 0) without.push(title);
    for (const text of texts) byText.set(text, [...(byText.get(text) ?? []), title]);
  }
  const line = "=".repeat(78);
  return [
    "Fancy is free software under the GNU Affero General Public License, version 3.",
    "Its source code: https://github.com/carmelosantana/fancy-api",
    "It contains the works below, each under its own license.",
    ...[...byText].map(([text, titles]) => `${line}\n${titles.join("\n")}\n${line}\n\n${text}`),
    `${line}\nThese name their license without including its text:\n${without.join("\n")}`,
    "",
  ].join("\n\n");
}
