import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

/**
 * Shared DB-path resolution.
 *
 * Both the web app (`apps/web/lib/db.ts`) and the seed script
 * (`scripts/seed.ts`) call `resolveDbUrl()` so they always point at the
 * exact same sqlite file, regardless of which directory each process was
 * launched from:
 *
 *  - `DATABASE_PATH`, if set, names the sqlite file. A relative value is
 *    resolved against the repo root (not `process.cwd()`), so `DATABASE_PATH`
 *    means the same thing whether you run `pnpm dev` (cwd `apps/web`) or
 *    `pnpm seed` (cwd repo root). An absolute value is used as-is.
 *  - Otherwise it defaults to `<repoRoot>/data/app.db`.
 *
 * The repo root is found by walking up from the starting directory until a
 * `pnpm-workspace.yaml` is found — this works no matter which package's
 * directory a given process happens to start in.
 */

/** Walk up from `startDir` until a directory containing `pnpm-workspace.yaml` is found. */
export function findRepoRoot(startDir: string = process.cwd()): string {
  let dir = resolve(startDir);
  while (true) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `Could not locate repo root (no pnpm-workspace.yaml found above ${startDir})`,
      );
    }
    dir = parent;
  }
}

/**
 * Resolve the `file:` DB URL shared by the web app and the seed script.
 * See module docblock for the resolution rules.
 */
export function resolveDbUrl(startDir?: string): string {
  // Earlier versions could use a libsql server. Starting on an empty file instead would look like lost data.
  if (/^(libsql|https?|wss?):/.test(process.env.DATABASE_URL ?? "")) {
    throw new Error("DATABASE_URL is set, but Fancy no longer uses a database server. Copy that database to a SQLite file, name it in DATABASE_PATH and unset DATABASE_URL.");
  }
  const envPath = process.env.DATABASE_PATH;
  // An absolute DATABASE_PATH is used as-is and never needs a workspace
  // root, so skip the findRepoRoot() walk entirely in that case. This
  // matters for containerized/standalone deployments (e.g. the Docker
  // image), which ship only the traced output — no pnpm-workspace.yaml
  // anywhere above cwd — and always set an absolute DATABASE_PATH.
  if (envPath && isAbsolute(envPath)) {
    return `file:${envPath}`;
  }
  const repoRoot = findRepoRoot(startDir);
  if (envPath) {
    return `file:${resolve(repoRoot, envPath)}`;
  }
  return `file:${join(repoRoot, "data", "app.db")}`;
}

/**
 * Creates the database file and its directory if they do not exist yet,
 * readable by their owner only. Existing files keep their permissions.
 * No-op for in-memory databases.
 */
export function ensureDbDir(url: string): void {
  const path = url.startsWith("file:") ? url.slice("file:".length) : "";
  if (path === "" || path === ":memory:") return;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  closeSync(openSync(path, "a", 0o600));
}
