import type { InValue, Row } from "@libsql/client";
import type { Db } from "../db/client";
import type { ColumnSchema } from "../ingest/columns";
import type { Filter, QuerySpec } from "./params";

interface Sql {
  sql: string;
  args: InValue[];
}

/**
 * Field names and values are both bound as parameters. The label is quoted so
 * dots and brackets in a column name are not read as JSON path syntax;
 * `assertColumnName` guarantees it contains no quote.
 */
const FIELD = `json_extract(data, '$."' || ? || '"')`;

const COMPARISONS = { eq: "=", ne: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;

const bind = (value: unknown): InValue => (typeof value === "boolean" ? Number(value) : (value as InValue));
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

function condition({ field, op, value }: Filter): Sql {
  if (op === "contains") return { sql: `${FIELD} LIKE ? ESCAPE '\\'`, args: [field, likePattern(String(value))] };
  if (op === "in") {
    const values = Array.isArray(value) ? value : [value];
    return { sql: `${FIELD} IN (${values.map(() => "?").join(", ")})`, args: [field, ...values.map(bind)] };
  }
  return { sql: `${FIELD} ${COMPARISONS[op]} ?`, args: [field, bind(value)] };
}

function where(collectionId: number, spec: QuerySpec, columns: ColumnSchema[]): Sql {
  const parts: Sql[] = [{ sql: "collection_id = ?", args: [collectionId] }, ...spec.filters.map(condition)];
  if (spec.q) {
    const matches = columns
      .filter((column) => column.type === "string")
      .map((column) => condition({ field: column.name, op: "contains", value: spec.q! }));
    parts.push({
      sql: matches.length ? `(${matches.map((m) => m.sql).join(" OR ")})` : "0",
      args: matches.flatMap((m) => m.args),
    });
  }
  return { sql: parts.map((part) => part.sql).join(" AND "), args: parts.flatMap((part) => part.args) };
}

function orderBy(spec: QuerySpec): Sql {
  if (spec.random) return { sql: "RANDOM()", args: [] };
  // The tie-break keeps pages stable when the sorted values are equal.
  return {
    sql: [...spec.sort.map(({ dir }) => `${FIELD} ${dir === "desc" ? "DESC" : "ASC"}`), "seq ASC", "id ASC"].join(", "),
    args: spec.sort.map(({ field }) => field),
  };
}

/**
 * The row id always wins. Data stored before `id` was reserved may carry its
 * own, which is shown as `source_id` so callers never act on the wrong record.
 */
export function toRecord(row: { id: unknown; data: unknown }): Record<string, unknown> {
  const { id: sourceId, ...data } = JSON.parse(String(row.data)) as Record<string, unknown>;
  return { id: Number(row.id), ...(sourceId === undefined ? {} : { source_id: sourceId }), ...data };
}

const first = (rows: Row[]) => (rows[0] ? toRecord({ id: rows[0].id, data: rows[0].data }) : null);

export async function runQuery(
  db: Db,
  collectionId: number,
  spec: QuerySpec,
  columns: ColumnSchema[],
): Promise<{ data: Record<string, unknown>[]; total: number }> {
  const filter = where(collectionId, spec, columns);
  const order = orderBy(spec);
  const [count, page] = await db.$client.batch(
    [
      { sql: `SELECT COUNT(*) AS total FROM records WHERE ${filter.sql}`, args: filter.args },
      {
        sql: `SELECT id, data FROM records WHERE ${filter.sql} ORDER BY ${order.sql} LIMIT ? OFFSET ?`,
        args: [...filter.args, ...order.args, spec.limit, spec.offset],
      },
    ],
    "read",
  );
  return {
    data: page!.rows.map((row) => toRecord({ id: row.id, data: row.data })),
    total: Number(count!.rows[0]?.total ?? 0),
  };
}

export async function getById(db: Db, collectionId: number, id: number): Promise<Record<string, unknown> | null> {
  const { rows } = await db.$client.execute({
    sql: "SELECT id, data FROM records WHERE collection_id = ? AND id = ?",
    args: [collectionId, id],
  });
  return first(rows);
}

export async function randomRecord(db: Db, collectionId: number): Promise<Record<string, unknown> | null> {
  const { rows } = await db.$client.execute({
    sql: "SELECT id, data FROM records WHERE collection_id = ? ORDER BY RANDOM() LIMIT 1",
    args: [collectionId],
  });
  return first(rows);
}
