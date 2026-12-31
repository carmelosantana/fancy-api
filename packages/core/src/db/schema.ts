import { integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Typed view of the current tables. `migrate.ts` owns the DDL. The legacy
 * `apis.read_key`, `apis.write_token_hash` and `request_log` still exist in
 * upgraded databases but nothing reads or writes them, so they are absent here.
 */
export const apis = sqliteTable("apis", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  visibility: text("visibility", { enum: ["private", "public"] }).notNull().default("private"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const collections = sqliteTable(
  "collections",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    apiId: integer("api_id")
      .notNull()
      .references(() => apis.id),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    schema: text("schema").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [uniqueIndex("collections_api_id_slug_idx").on(table.apiId, table.slug)],
);

export const records = sqliteTable("records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  collectionId: integer("collection_id")
    .notNull()
    .references(() => collections.id),
  data: text("data").notNull(),
  seq: integer("seq").notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const accessTokens = sqliteTable("access_tokens", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  /** First characters of the token, so a person can tell tokens apart. */
  hint: text("hint").notNull(),
  scopes: text("scopes").notNull(),
  /** JSON array of api ids, or null for every API including future ones. */
  apiIds: text("api_ids"),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at"),
  lastUsedAt: integer("last_used_at"),
  revokedAt: integer("revoked_at"),
});

export const adminSessions = sqliteTable("admin_sessions", {
  id: text("id").primaryKey(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ts: integer("ts").notNull(),
  actor: text("actor").notNull(),
  tokenId: integer("token_id"),
  action: text("action").notNull(),
  target: text("target").notNull(),
  detail: text("detail"),
});

export const requestCounts = sqliteTable(
  "request_counts",
  {
    apiId: integer("api_id").notNull(),
    day: text("day").notNull(),
    count: integer("count").notNull(),
  },
  (table) => [primaryKey({ columns: [table.apiId, table.day] })],
);
