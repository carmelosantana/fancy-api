import { FancyError, invalid } from "../errors";
import { LIMITS } from "../limits";

export type ColumnType = "string" | "number" | "boolean" | "date";

export interface ColumnSchema {
  name: string;
  type: ColumnType;
}

export const COLUMN_TYPES = ["string", "number", "boolean", "date"] as const;

/** `id` belongs to the record itself; the others are JavaScript object internals. */
const FORBIDDEN_NAMES = new Set(["id", "__proto__", "constructor", "prototype"]);

// Quotes and backslashes cannot be escaped inside a SQLite JSON path label.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARACTERS = /["\\\u0000-\u001f\u007f]/;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value) && !Number.isNaN(Date.parse(value.replace(" ", "T")));
}

export function assertColumnName(name: string): void {
  if (!name || name.length > LIMITS.columnNameLength) {
    throw invalid(`Column names must be 1 to ${LIMITS.columnNameLength} characters`);
  }
  if (FORBIDDEN_NAMES.has(name)) throw invalid(`"${name}" cannot be used as a column name`);
  if (UNSAFE_CHARACTERS.test(name)) {
    throw invalid(`Column ${JSON.stringify(name)} contains a quote, backslash or control character`);
  }
}

export function assertColumns(columns: ColumnSchema[]): void {
  if (columns.length === 0) throw invalid("A collection needs at least one column");
  if (columns.length > LIMITS.columns) throw invalid(`A collection can have at most ${LIMITS.columns} columns`);
  for (const column of columns) assertColumnName(column.name);
  if (new Set(columns.map((c) => c.name)).size !== columns.length) throw invalid("Column names must be unique");
}

/** Existing columns keep their type; columns seen for the first time are appended. */
export function mergeColumns(existing: ColumnSchema[], incoming: ColumnSchema[]): ColumnSchema[] {
  const known = new Set(existing.map((column) => column.name));
  return [...existing, ...incoming.filter((column) => !known.has(column.name))];
}

function assertValue(column: ColumnSchema, value: unknown): void {
  const expected = (what: string) => invalid(`${column.name} must be ${what}`);
  switch (column.type) {
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) throw expected("a number");
      return;
    case "boolean":
      if (typeof value !== "boolean") throw expected("true or false");
      return;
    case "date":
      if (typeof value !== "string" || !isIsoDate(value)) throw expected("an ISO 8601 date, such as 2026-01-31");
      return;
    case "string":
      if (typeof value !== "string") throw expected("text");
      if (value.length > LIMITS.textLength) throw expected(`at most ${LIMITS.textLength} characters`);
  }
}

const storedBytes = (record: Record<string, unknown>) => new TextEncoder().encode(JSON.stringify(record)).length;

/** Rejects a stored record that is too large, whatever path it arrived by. */
export function assertRecordSize(record: Record<string, unknown>): void {
  if (storedBytes(record) > LIMITS.recordBytes) {
    throw invalid(`A record can be at most ${LIMITS.recordBytes / 1024} KB`);
  }
}

/** Checks caller-supplied fields against the collection. Partial updates carry only what was given. */
export function validateRecord(
  input: Record<string, unknown>,
  columns: ColumnSchema[],
  options: { partial?: boolean } = {},
): Record<string, unknown> {
  const byName = new Map(columns.map((column) => [column.name, column]));
  const given = new Map(Object.entries(input));
  for (const [name, value] of given) {
    const column = byName.get(name);
    if (!column) {
      throw invalid(`Unknown field ${JSON.stringify(name.slice(0, 64))}. Fields are: ${[...byName.keys()].join(", ")}`);
    }
    if (value !== null) assertValue(column, value);
  }
  if (options.partial && given.size === 0) throw invalid("Give at least one field to update");

  const names = options.partial ? [...given.keys()] : [...byName.keys()];
  const record = Object.fromEntries(names.map((name) => [name, given.get(name) ?? null]));
  assertRecordSize(record);
  return record;
}

/**
 * What one import may still add. Omitted fields are stored as null, so a small
 * request can describe far more data than it carries.
 */
export class ImportBudget {
  private records = 0;
  private bytes = 0;

  spend(record: Record<string, unknown>): void {
    this.records += 1;
    this.bytes += storedBytes(record);
    if (this.records > LIMITS.rowsPerImport) throw invalid(`An import can have at most ${LIMITS.rowsPerImport} records`);
    if (this.bytes > LIMITS.importDataBytes) {
      throw invalid(`An import can hold at most ${LIMITS.importDataBytes / 1024 / 1024} MB of data`);
    }
  }
}

/** Runs `check` on every item, stopping at the first problem and saying where it is. */
export function checkRecords<T>(
  items: T[],
  label: string,
  budget: ImportBudget,
  check: (item: T) => Record<string, unknown>,
): Record<string, unknown>[] {
  return items.map((item, index) => {
    try {
      const record = check(item);
      budget.spend(record);
      return record;
    } catch (error) {
      throw error instanceof FancyError ? invalid(`${label} ${index + 1}: ${error.message}`) : error;
    }
  });
}
