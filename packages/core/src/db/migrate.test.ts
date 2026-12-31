import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { getDb, type Db } from "./client";
import { ensureSchema } from "./migrate";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** The schema as shipped before versioned migrations existed. */
async function legacyDb(): Promise<Db> {
  const db = getDb(":memory:");
  for (const sql of [
    `CREATE TABLE apis (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      description TEXT, config TEXT NOT NULL DEFAULT '{}', read_key TEXT, write_token_hash TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE collections (id INTEGER PRIMARY KEY AUTOINCREMENT, api_id INTEGER NOT NULL REFERENCES apis(id),
      slug TEXT NOT NULL, name TEXT NOT NULL, schema TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE records (id INTEGER PRIMARY KEY AUTOINCREMENT, collection_id INTEGER NOT NULL REFERENCES collections(id),
      data TEXT NOT NULL, seq INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE request_log (id INTEGER PRIMARY KEY AUTOINCREMENT, api_id INTEGER, ts INTEGER NOT NULL,
      method TEXT NOT NULL, path TEXT NOT NULL, status INTEGER NOT NULL)`,
  ]) {
    await db.$client.execute(sql);
  }
  const addApi = (slug: string, config: string, readKey: string | null, writeHash: string | null) =>
    db.$client.execute({
      sql: `INSERT INTO apis (slug, name, config, read_key, write_token_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1)`,
      args: [slug, slug, config, readKey, writeHash],
    });
  await addApi("open", "{}", null, sha256("open-write"));
  await addApi("keyed", "{}", "column-key", null);
  await addApi("config-keyed", JSON.stringify({ readKey: "config-key", theme: "dark" }), null, null);
  await db.$client.execute(
    `INSERT INTO collections (api_id, slug, name, schema, created_at, updated_at) VALUES (1, 'items', 'Items', '[]', 1, 1)`,
  );
  await db.$client.execute(
    `INSERT INTO records (collection_id, data, seq, created_at, updated_at) VALUES (1, '{"a":1}', 0, 1, 1)`,
  );
  const day = Date.UTC(2026, 6, 9, 12);
  for (const ts of [day, day + 1000, day + 86_400_000]) {
    await db.$client.execute({
      sql: `INSERT INTO request_log (api_id, ts, method, path, status) VALUES (1, ?, 'GET', '/x', 200)`,
      args: [ts],
    });
  }
  return db;
}

const all = async (db: Db, sql: string) => (await db.$client.execute(sql)).rows.map((r) => ({ ...r }));

describe("ensureSchema", () => {
  test("keeps already-public APIs public and makes read-key APIs private", async () => {
    const db = await legacyDb();
    await ensureSchema(db);
    expect(await all(db, "SELECT slug, visibility FROM apis ORDER BY id")).toEqual([
      { slug: "open", visibility: "public" },
      { slug: "keyed", visibility: "private" },
      { slug: "config-keyed", visibility: "private" },
    ]);
  });

  test("converts legacy secrets to scoped tokens and removes the plaintext", async () => {
    const db = await legacyDb();
    await ensureSchema(db);
    expect(await all(db, "SELECT token_hash, scopes, api_ids FROM access_tokens ORDER BY id")).toEqual([
      { token_hash: sha256("open-write"), scopes: '["records:read","records:write","records:delete"]', api_ids: "[1]" },
      { token_hash: sha256("column-key"), scopes: '["records:read"]', api_ids: "[2]" },
      { token_hash: sha256("config-key"), scopes: '["records:read"]', api_ids: "[3]" },
    ]);
    expect(await all(db, "SELECT read_key, write_token_hash, config FROM apis ORDER BY id")).toEqual([
      { read_key: null, write_token_hash: null, config: "{}" },
      { read_key: null, write_token_hash: null, config: "{}" },
      { read_key: null, write_token_hash: null, config: '{"theme":"dark"}' },
    ]);
  });

  test("keeps records and rolls the request log up into daily counts", async () => {
    const db = await legacyDb();
    await ensureSchema(db);
    expect(await all(db, "SELECT data FROM records")).toEqual([{ data: '{"a":1}' }]);
    expect(await all(db, "SELECT api_id, day, count FROM request_counts ORDER BY day")).toEqual([
      { api_id: 1, day: "2026-07-09", count: 2 },
      { api_id: 1, day: "2026-07-10", count: 1 },
    ]);
    expect(await all(db, "SELECT COUNT(*) AS n FROM request_log")).toEqual([{ n: 3 }]);
  });

  test("renames a stored `id` column to source_id without losing its values", async () => {
    const db = await legacyDb();
    await db.$client.execute(`UPDATE collections SET schema = '[{"name":"id","type":"string"},{"name":"n","type":"number"}]'`);
    await db.$client.execute(`UPDATE records SET data = '{"id":"SKU-1","n":2}'`);
    await ensureSchema(db);
    expect(await all(db, "SELECT schema FROM collections")).toEqual([
      { schema: '[{"name":"source_id","type":"string"},{"name":"n","type":"number"}]' },
    ]);
    const [row] = await all(db, "SELECT data FROM records");
    expect(JSON.parse(String(row!.data))).toEqual({ source_id: "SKU-1", n: 2 });
  });

  test("moves `id` to a name nothing in the collection uses", async () => {
    const db = await legacyDb();
    await db.$client.execute(`UPDATE collections SET schema = '[{"name":"id","type":"string"},{"name":"source_id","type":"number"}]'`);
    await db.$client.execute(`UPDATE records SET data = '{"id":"SKU-1","source_id":7}'`);
    await db.$client.execute(
      `INSERT INTO records (collection_id, data, seq, created_at, updated_at) VALUES (1, '{"id":"SKU-2","source_id_2":true}', 1, 1, 1)`,
    );
    await ensureSchema(db);
    expect(JSON.parse(String((await all(db, "SELECT schema FROM collections"))[0]!.schema))).toEqual([
      { name: "source_id_3", type: "string" },
      { name: "source_id", type: "number" },
    ]);
    expect((await all(db, "SELECT data FROM records ORDER BY seq")).map((row) => JSON.parse(String(row.data)) as unknown)).toEqual([
      { source_id: 7, source_id_3: "SKU-1" },
      { source_id_2: true, source_id_3: "SKU-2" },
    ]);
  });

  test("a secret that read one API and wrote to another keeps only the write access, and says so", async () => {
    const db = await legacyDb();
    await db.$client.execute("UPDATE apis SET read_key = 'shared' WHERE slug IN ('keyed', 'config-keyed')");
    await db.$client.execute({ sql: "UPDATE apis SET write_token_hash = ? WHERE slug = 'config-keyed'", args: [sha256("shared")] });
    await ensureSchema(db);
    expect(await all(db, "SELECT token_hash, scopes, api_ids FROM access_tokens ORDER BY id")).toEqual([
      { token_hash: sha256("open-write"), scopes: '["records:read","records:write","records:delete"]', api_ids: "[1]" },
      { token_hash: sha256("shared"), scopes: '["records:read","records:write","records:delete"]', api_ids: "[3]" },
    ]);
    expect(await all(db, "SELECT actor, action, target FROM audit_log")).toEqual([
      { actor: "upgrade", action: "token.dropped", target: "keyed" },
    ]);
  });

  test("a read key that no header can carry is dropped, and says so", async () => {
    const db = await legacyDb();
    await db.$client.execute("UPDATE apis SET read_key = 'two words' WHERE slug = 'keyed'");
    await ensureSchema(db);
    expect(await all(db, "SELECT visibility FROM apis WHERE slug = 'keyed'")).toEqual([{ visibility: "private" }]);
    expect(await all(db, "SELECT COUNT(*) AS n FROM access_tokens")).toEqual([{ n: 2 }]);
    const log = await all(db, "SELECT actor, action, target, detail FROM audit_log");
    expect(log).toMatchObject([{ actor: "upgrade", action: "token.dropped", target: "keyed" }]);
    expect(JSON.stringify(log)).not.toContain("two words");
  });

  test("is idempotent, including when two callers race", async () => {
    const db = await legacyDb();
    await Promise.all([ensureSchema(db), ensureSchema(db)]);
    await ensureSchema(db);
    expect(await all(db, "SELECT COUNT(*) AS n FROM access_tokens")).toEqual([{ n: 3 }]);
    expect(await all(db, "SELECT SUM(count) AS n FROM request_counts")).toEqual([{ n: 3 }]);
  });

  test("new databases default to private", async () => {
    const db = getDb(":memory:");
    await ensureSchema(db);
    await db.$client.execute("INSERT INTO apis (slug, name, created_at, updated_at) VALUES ('a', 'A', 1, 1)");
    expect(await all(db, "SELECT visibility FROM apis")).toEqual([{ visibility: "private" }]);
  });
});
