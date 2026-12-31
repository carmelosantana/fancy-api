import type { InStatement } from "@libsql/client";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { apis, collections } from "../db/schema";
import type { ColumnSchema } from "../ingest/columns";

export type ApiRow = typeof apis.$inferSelect;
export type Visibility = ApiRow["visibility"];

export interface CollectionRow {
  id: number;
  apiId: number;
  slug: string;
  name: string;
  columns: ColumnSchema[];
}

function toCollection({ id, apiId, slug, name, schema }: typeof collections.$inferSelect): CollectionRow {
  return { id, apiId, slug, name, columns: JSON.parse(schema) as ColumnSchema[] };
}

export async function getApiBySlug(db: Db, slug: string): Promise<ApiRow | null> {
  return (await db.select().from(apis).where(eq(apis.slug, slug)))[0] ?? null;
}

export async function listApiRows(db: Db): Promise<ApiRow[]> {
  return db.select().from(apis).orderBy(asc(apis.id));
}

export async function getCollection(db: Db, apiId: number, slug: string): Promise<CollectionRow | null> {
  const [row] = await db
    .select()
    .from(collections)
    .where(and(eq(collections.apiId, apiId), eq(collections.slug, slug)));
  return row ? toCollection(row) : null;
}

export async function listCollections(db: Db, apiId: number): Promise<CollectionRow[]> {
  const rows = await db.select().from(collections).where(eq(collections.apiId, apiId)).orderBy(asc(collections.id));
  return rows.map(toCollection);
}

export async function countRecords(db: Db, apiId: number): Promise<Map<number, number>> {
  const { rows } = await db.$client.execute({
    sql: `SELECT c.id, (SELECT COUNT(*) FROM records r WHERE r.collection_id = c.id) AS total
      FROM collections c WHERE c.api_id = ?`,
    args: [apiId],
  });
  return new Map(rows.map((row) => [Number(row.id), Number(row.total)]));
}

/**
 * Goes first in a batch that changes an existing API. Access and data are
 * checked before the batch starts, so this rolls it back if the API, or the
 * collection and its columns, has been replaced since: it then adds a record
 * without a collection, which the table does not allow.
 */
export function expectUnchanged(api: ApiRow, collection?: CollectionRow): InStatement {
  const current = collection
    ? {
        sql: `SELECT 1 FROM apis a JOIN collections c ON c.api_id = a.id
          WHERE a.id = ? AND a.slug = ? AND c.id = ? AND c.slug = ? AND json(c.schema) = json(?)`,
        args: [api.id, api.slug, collection.id, collection.slug, JSON.stringify(collection.columns)],
      }
    : { sql: "SELECT 1 FROM apis WHERE id = ? AND slug = ?", args: [api.id, api.slug] };
  return {
    sql: `INSERT INTO records (collection_id, data, seq, created_at, updated_at)
      SELECT NULL, '{}', 0, 0, 0 WHERE NOT EXISTS (${current.sql})`,
    args: current.args,
  };
}

// The statements below address rows by slug, so one batch can create an API,
// its collections and their records without knowing generated ids in advance.
// For an API that already exists, `expectUnchanged` settles what the slugs mean.

export function insertApi(api: { slug: string; name: string; description: string | null; visibility: Visibility }): InStatement {
  const now = Date.now();
  return {
    sql: "INSERT INTO apis (slug, name, description, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    args: [api.slug, api.name, api.description, api.visibility, now, now],
  };
}

export function insertCollection(api: string, collection: { slug: string; name: string; columns: ColumnSchema[] }): InStatement {
  const now = Date.now();
  return {
    sql: `INSERT INTO collections (api_id, slug, name, schema, created_at, updated_at)
      VALUES ((SELECT id FROM apis WHERE slug = ?), ?, ?, ?, ?, ?)`,
    args: [api, collection.slug, collection.name, JSON.stringify(collection.columns), now, now],
  };
}

export function setColumns(collectionId: number, columns: ColumnSchema[]): InStatement {
  return {
    sql: "UPDATE collections SET schema = ?, updated_at = ? WHERE id = ?",
    args: [JSON.stringify(columns), Date.now(), collectionId],
  };
}

export function updateApiFields(apiId: number, fields: Partial<Pick<ApiRow, "name" | "description" | "visibility">>): InStatement {
  const changes = Object.entries(fields).filter(([, value]) => value !== undefined);
  return {
    // Column names come from this function's own type, never from a caller.
    sql: `UPDATE apis SET ${changes.map(([name]) => `${name} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
    args: [...changes.map(([, value]) => value), Date.now(), apiId],
  };
}

export function deleteCollections(apiId: number): InStatement[] {
  return [
    { sql: "DELETE FROM records WHERE collection_id IN (SELECT id FROM collections WHERE api_id = ?)", args: [apiId] },
    { sql: "DELETE FROM collections WHERE api_id = ?", args: [apiId] },
  ];
}

export function deleteApiRow(apiId: number): InStatement[] {
  return [
    ...deleteCollections(apiId),
    { sql: "DELETE FROM request_counts WHERE api_id = ?", args: [apiId] },
    { sql: "DELETE FROM apis WHERE id = ?", args: [apiId] },
  ];
}
