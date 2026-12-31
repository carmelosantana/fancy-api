import { invalid } from "../errors";
import { LIMITS } from "../limits";
import { isIsoDate, type ColumnSchema, type ColumnType } from "./columns";

const BOOLEANS = new Map([["true", true], ["yes", true], ["false", false], ["no", false]]);

/** Plain decimal notation only: no leading zeros or signs that would be lost, such as in ZIP codes or phone numbers. */
const DECIMAL = /^-?(0|[1-9]\d*)?(\.\d+)?([eE][+-]?\d+)?$/;

/** Parses a cell as a number, or returns null if that would change what it says. */
export function parseNumber(text: string): number | null {
  if (!/\d/.test(text) || !DECIMAL.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) return null;
  return value;
}

export function parseBoolean(text: string): boolean | null {
  return BOOLEANS.get(text.toLowerCase()) ?? null;
}

/** Own properties only: a column may be called `toString`. */
const cell = (row: Record<string, string>, name: string) => (Object.hasOwn(row, name) ? row[name] : undefined);

const filled = (value: string | undefined): value is string => value !== undefined && value.trim() !== "";

function inferType(values: string[]): ColumnType {
  if (values.length === 0) return "string";
  if (values.every((v) => parseNumber(v.trim()) !== null)) return "number";
  if (values.every((v) => parseBoolean(v.trim()) !== null)) return "boolean";
  if (values.every((v) => isIsoDate(v.trim()))) return "date";
  return "string";
}

export function inferColumns(rows: Record<string, string>[]): ColumnSchema[] {
  const names = new Set<string>();
  for (const row of rows) {
    for (const name of Object.keys(row)) names.add(name);
    // Checked while collecting: the next step looks at every row once per column.
    if (names.size > LIMITS.columns) throw invalid(`A table can have at most ${LIMITS.columns} columns`);
  }
  return [...names].map((name) => ({ name, type: inferType(rows.map((row) => cell(row, name)).filter(filled)) }));
}

/** Converts one row of text cells to typed values. Blank cells become null. */
export function coerceRow(row: Record<string, string>, columns: ColumnSchema[]): Record<string, unknown> {
  return Object.fromEntries(columns.map((column) => [column.name, coerceCell(cell(row, column.name), column)]));
}

function coerceCell(raw: string | undefined, column: ColumnSchema): unknown {
  if (!filled(raw)) return null;
  if (column.type === "string") return raw;
  const text = raw.trim();
  const value =
    column.type === "number" ? parseNumber(text) : column.type === "boolean" ? parseBoolean(text) : isIsoDate(text) ? text : null;
  if (value === null) {
    throw invalid(`${JSON.stringify(text.slice(0, 40))} does not fit column ${column.name}, which holds ${column.type} values`);
  }
  return value;
}
