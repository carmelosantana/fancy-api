import type { InStatement } from "@libsql/client";
import { hashToken, isBearerToken, tokenHint } from "../auth/token";
import type { Db } from "./client";

/**
 * Forward-only migrations. Each runs once, in one transaction, together with
 * the row that records it. Never edit a shipped migration; add a new one.
 */
interface Migration {
  version: number;
  statements: (db: Db) => Promise<InStatement[]> | InStatement[];
}

/** The tables as first released. `IF NOT EXISTS` adopts databases that predate versioning. */
const initial: Migration = {
  version: 1,
  statements: () => [
    `CREATE TABLE IF NOT EXISTS apis (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      config TEXT NOT NULL DEFAULT '{}',
      read_key TEXT,
      write_token_hash TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      api_id INTEGER NOT NULL REFERENCES apis(id),
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      schema TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS collections_api_id_slug_idx ON collections (api_id, slug)`,
    `CREATE TABLE IF NOT EXISTS records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL REFERENCES collections(id),
      data TEXT NOT NULL,
      seq INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS request_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      api_id INTEGER,
      ts INTEGER NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status INTEGER NOT NULL
    )`,
  ],
};

/**
 * Private-by-default APIs and scoped access tokens.
 *
 * Existing access keeps working: APIs anyone could read stay public, and each
 * legacy secret becomes a token limited to what it could already do. Plaintext
 * read keys are hashed and erased. `request_log` is rolled up and left in place.
 */
const scopedAccess: Migration = {
  version: 2,
  statements: async (db) => {
    const { rows } = await db.$client.execute("SELECT id, slug, config, read_key, write_token_hash FROM apis ORDER BY id");
    const now = Date.now();
    const statements: InStatement[] = [
      `ALTER TABLE apis ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'`,
      `CREATE TABLE access_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        hint TEXT NOT NULL,
        scopes TEXT NOT NULL,
        api_ids TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        last_used_at INTEGER,
        revoked_at INTEGER
      )`,
      `CREATE TABLE admin_sessions (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
      `CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        actor TEXT NOT NULL,
        token_id INTEGER,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        detail TEXT
      )`,
      `CREATE TABLE request_counts (
        api_id INTEGER NOT NULL,
        day TEXT NOT NULL,
        count INTEGER NOT NULL,
        PRIMARY KEY (api_id, day)
      )`,
      `INSERT INTO request_counts (api_id, day, count)
        SELECT api_id, date(ts / 1000, 'unixepoch'), COUNT(*) FROM request_log WHERE api_id IS NOT NULL GROUP BY 1, 2`,
      `CREATE INDEX records_collection_seq_idx ON records (collection_id, seq)`,
    ];

    /** Tells the admin about access that could not be carried over. */
    const dropped = (api: string, reason: string) =>
      statements.push({
        sql: "INSERT INTO audit_log (ts, actor, action, target, detail) VALUES (?, 'upgrade', 'token.dropped', ?, ?)",
        args: [now, api, `${reason} Create a new token for it.`],
      });

    // One secret could open several APIs, but becomes one token. Maps of API id to slug.
    const secrets = new Map<string, { hint: string; read: Map<number, string>; write: Map<number, string> }>();
    const opens = (hash: string, hint: string, access: "read" | "write", id: number, slug: string) => {
      const secret = secrets.get(hash) ?? { hint, read: new Map<number, string>(), write: new Map<number, string>() };
      secret[access].set(id, slug);
      secrets.set(hash, secret);
    };

    for (const row of rows) {
      const id = Number(row.id);
      const slug = String(row.slug);
      const { readKey: configKey, ...config } = parseObject(String(row.config));
      const readKey = row.read_key ? String(row.read_key) : typeof configKey === "string" && configKey ? configKey : null;

      if (row.write_token_hash) opens(String(row.write_token_hash), "legacy", "write", id, slug);
      if (readKey === null) statements.push({ sql: "UPDATE apis SET visibility = 'public' WHERE id = ?", args: [id] });
      else if (isBearerToken(readKey)) opens(hashToken(readKey), tokenHint(readKey), "read", id, slug);
      else dropped(slug, "The read key cannot be sent as a bearer token.");
      statements.push({
        sql: "UPDATE apis SET read_key = NULL, write_token_hash = NULL, config = ? WHERE id = ?",
        args: [JSON.stringify(config), id],
      });
    }

    for (const [hash, { hint, read, write }] of secrets) {
      const writes = write.size > 0;
      const granted = writes ? write : read;
      const scopes = writes ? ["records:read", "records:write", "records:delete"] : ["records:read"];
      // A token has one set of scopes, so covering these too would let it write where it could only read.
      for (const [id, slug] of read) if (!granted.has(id)) dropped(slug, "The read key was also the write token of another API.");
      statements.push({
        sql: "INSERT INTO access_tokens (name, token_hash, hint, scopes, api_ids, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        args: [
          `Legacy ${writes ? "write token" : "read key"} (${[...granted.values()][0]})`,
          hash,
          hint,
          JSON.stringify(scopes),
          JSON.stringify([...granted.keys()]),
          now,
        ],
      });
    }
    statements.push(...(await renameIdFields(db)));
    return statements;
  },
};

/** `id` now always means the record's own id, so a data field with that name moves to one its collection does not use. */
async function renameIdFields(db: Db): Promise<InStatement[]> {
  const { rows: collections } = await db.$client.execute("SELECT id, schema FROM collections");
  const { rows: fields } = await db.$client.execute(
    `SELECT DISTINCT collection_id, field.key AS name FROM records, json_each(records.data) AS field
      WHERE field.key = 'id' OR field.key LIKE 'source%'`,
  );
  return collections.flatMap(({ id, schema }) => {
    const columns = JSON.parse(String(schema)) as { name: string }[];
    const stored = fields.filter((field) => field.collection_id === id).map((field) => String(field.name));
    const used = new Set([...columns.map((column) => column.name), ...stored]);
    if (!used.has("id")) return [];
    let name = "source_id";
    for (let n = 2; used.has(name); n++) name = `source_id_${n}`;
    return [
      {
        sql: `UPDATE records SET data = json_remove(json_set(data, ?, json(data -> '$.id')), '$.id')
          WHERE collection_id = ? AND json_type(data, '$.id') IS NOT NULL`,
        args: [`$.${name}`, id!],
      },
      {
        sql: "UPDATE collections SET schema = ? WHERE id = ?",
        args: [JSON.stringify(columns.map((column) => (column.name === "id" ? { ...column, name } : column))), id!],
      },
    ];
  });
}

const MIGRATIONS = [initial, scopedAccess];

function parseObject(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function appliedVersions(db: Db): Promise<Set<number>> {
  const { rows } = await db.$client.execute("SELECT version FROM schema_migrations");
  return new Set(rows.map((row) => Number(row.version)));
}

export async function ensureSchema(db: Db): Promise<void> {
  await db.$client.execute(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const applied = await appliedVersions(db);

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    const statements = await migration.statements(db);
    try {
      await db.$client.batch(
        [
          // First, so a concurrent process hits this primary key and rolls back untouched.
          { sql: "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)", args: [migration.version, Date.now()] },
          ...statements,
        ],
        "write",
      );
    } catch (error) {
      if (!(await appliedVersions(db)).has(migration.version)) throw error;
    }
  }
}
