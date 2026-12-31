import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { ensureDbDir, resolveDbUrl } from "./paths";

describe("resolveDbUrl", () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_PATH;
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  test("is one file, wherever the process was started", () => {
    const root = join(__dirname, "../../..");
    expect(resolveDbUrl(root)).toBe(`file:${join(root, "data/app.db")}`);
    expect(resolveDbUrl(join(root, "apps/web"))).toBe(resolveDbUrl(root));
    process.env.DATABASE_PATH = "other/place.db";
    expect(resolveDbUrl(join(root, "apps/web"))).toBe(`file:${join(root, "other/place.db")}`);
    process.env.DATABASE_PATH = "/data/app.db";
    expect(resolveDbUrl("/")).toBe("file:/data/app.db");
  });

  test("does not open an empty file when the data is on a server", () => {
    process.env.DATABASE_PATH = "/data/app.db";
    for (const url of ["libsql://db.example.com", "https://db.example.com", "http://127.0.0.1:8899", "wss://db.example.com"]) {
      process.env.DATABASE_URL = url;
      expect(() => resolveDbUrl()).toThrow(/DATABASE_URL is set.*no longer/);
    }
    // Hosts set this for databases that Fancy never used.
    process.env.DATABASE_URL = "postgres://db.example.com/app";
    expect(resolveDbUrl()).toBe("file:/data/app.db");
  });
});

describe("ensureDbDir", () => {
  test("creates a new database only its owner can read, and leaves an existing one alone", () => {
    const root = mkdtempSync(join(tmpdir(), "fancy-paths-"));
    const file = join(root, "data", "app.db");
    ensureDbDir(`file:${file}`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(root, "data")).mode & 0o777).toBe(0o700);

    writeFileSync(file, "existing");
    chmodSync(file, 0o644);
    ensureDbDir(`file:${file}`);
    expect(readFileSync(file, "utf8")).toBe("existing");
    expect(statSync(file).mode & 0o777).toBe(0o644);
    rmSync(root, { recursive: true });
  });
});
