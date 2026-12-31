import type { InStatement } from "@libsql/client";
import type { Db } from "../db/client";
import { toRecord } from "../query/build";

const ROWS_PER_STATEMENT = 5_000;
const EXPORT_PAGE = 5_000;

/** Appends records after the collection's current last one, returning their ids. */
export function insertRecords(api: string, collection: string, records: Record<string, unknown>[]): InStatement[] {
  const now = Date.now();
  const statements: InStatement[] = [];
  for (let start = 0; start < records.length; start += ROWS_PER_STATEMENT) {
    // Each record travels as a JSON string inside one JSON array, so it is stored exactly as serialized.
    const rows = JSON.stringify(records.slice(start, start + ROWS_PER_STATEMENT).map((record) => JSON.stringify(record)));
    statements.push({
      sql: `WITH target AS (
          SELECT c.id FROM collections c JOIN apis a ON a.id = c.api_id WHERE a.slug = ? AND c.slug = ?
        ), tail AS (
          SELECT COALESCE(MAX(seq), -1) + 1 AS next FROM records WHERE collection_id = (SELECT id FROM target)
        )
        INSERT INTO records (collection_id, data, seq, created_at, updated_at)
        SELECT target.id, item.value, tail.next + item.key, ?, ? FROM json_each(?) AS item, target, tail
        ORDER BY item.key RETURNING id`,
      args: [api, collection, now, now, rows],
    });
  }
  return statements;
}

export async function getRawRecord(db: Db, collectionId: number, id: number): Promise<string | null> {
  const { rows } = await db.$client.execute({
    sql: "SELECT data FROM records WHERE collection_id = ? AND id = ?",
    args: [collectionId, id],
  });
  return rows[0] ? String(rows[0].data) : null;
}

/** Replaces a record only if it still holds `before`, so concurrent updates cannot overwrite each other. */
export function replaceRecord(collectionId: number, id: number, before: string, after: Record<string, unknown>): InStatement {
  return {
    sql: "UPDATE records SET data = ?, updated_at = ? WHERE collection_id = ? AND id = ? AND data = ?",
    args: [JSON.stringify(after), Date.now(), collectionId, id, before],
  };
}

export function deleteRecordRow(collectionId: number, id: number): InStatement {
  return { sql: "DELETE FROM records WHERE collection_id = ? AND id = ?", args: [collectionId, id] };
}

export function clearRecords(collectionId: number): InStatement {
  return { sql: "DELETE FROM records WHERE collection_id = ?", args: [collectionId] };
}

/** Every record in insertion order, without ids. */
export async function readAllRecords(db: Db, collectionId: number): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  // Continues after the last record seen, so changes made meanwhile cannot shift the pages.
  let last = [-1, 0];
  for (;;) {
    const { rows } = await db.$client.execute({
      sql: "SELECT id, data, seq FROM records WHERE collection_id = ? AND (seq, id) > (?, ?) ORDER BY seq, id LIMIT ?",
      args: [collectionId, ...last, EXPORT_PAGE],
    });
    for (const row of rows) {
      const { id: _id, ...fields } = toRecord({ id: row.id, data: row.data });
      all.push(fields);
    }
    if (rows.length < EXPORT_PAGE) return all;
    last = [Number(rows.at(-1)!.seq), Number(rows.at(-1)!.id)];
  }
}
