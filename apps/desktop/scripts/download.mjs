import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const cache = join(desktop, ".cache");
export const downloads = JSON.parse(readFileSync(join(desktop, "scripts/downloads.json"), "utf8"));

const hash = (data) => createHash("sha256").update(data).digest("hex");

/** Puts a file at `name` in the cache, but only the exact one that downloads.json describes. */
export async function download(name, { url, sha256 }, mode = 0o644) {
  const path = join(cache, name);
  if (existsSync(path) && hash(readFileSync(path)) === sha256) return path;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} was answered with ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (hash(data) !== sha256) throw new Error(`${url} is not the file that downloads.json describes`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data, { mode });
  return path;
}
