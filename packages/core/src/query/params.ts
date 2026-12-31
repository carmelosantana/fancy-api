import { invalid } from "../errors";
import type { ColumnSchema } from "../ingest/columns";
import { parseBoolean, parseNumber } from "../ingest/infer";
import { LIMITS } from "../limits";

export const OPS = ["eq", "ne", "gt", "gte", "lt", "lte", "contains", "in"] as const;
export type Op = (typeof OPS)[number];

type Scalar = string | number | boolean;

export interface Filter {
  field: string;
  op: Op;
  value: Scalar | Scalar[];
}

export interface QuerySpec {
  filters: Filter[];
  sort: { field: string; dir: "asc" | "desc" }[];
  /** `sort=random` takes precedence over field sorts. */
  random?: boolean;
  limit: number;
  offset: number;
  q?: string;
}

const RESERVED_PARAMS = new Set(["sort", "limit", "offset", "q"]);
const OP_SUFFIX = /^(.+)_(gt|gte|lt|lte|ne|contains|in)$/;

function comparable(raw: unknown, column: ColumnSchema): Scalar {
  if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
    throw invalid(`Filter on ${column.name} needs a text, number or boolean value`);
  }
  if (column.type === "number") {
    const value = typeof raw === "number" ? raw : parseNumber(String(raw).trim());
    if (value === null || !Number.isFinite(value)) throw invalid(`${column.name} is a number column`);
    return value;
  }
  if (column.type === "boolean") {
    const value = typeof raw === "boolean" ? raw : parseBoolean(String(raw).trim());
    if (value === null) throw invalid(`${column.name} is a true/false column`);
    return value;
  }
  // ISO dates compare correctly as text.
  return typeof raw === "string" ? raw.trim() : String(raw);
}

function toFilter(column: ColumnSchema, op: Op, raw: unknown): Filter {
  if (op === "in") {
    const values = Array.isArray(raw) ? raw : [raw];
    if (values.length > LIMITS.inValues) throw invalid(`${column.name}: at most ${LIMITS.inValues} values`);
    return { field: column.name, op, value: values.map((value) => comparable(value, column)) };
  }
  if (op === "contains") {
    if (typeof raw !== "string") throw invalid(`${column.name}: contains needs text`);
    return { field: column.name, op, value: raw.trim() };
  }
  return { field: column.name, op, value: comparable(raw, column) };
}

function checkBounds(spec: QuerySpec): QuerySpec {
  if (spec.filters.length > LIMITS.filters) throw invalid(`At most ${LIMITS.filters} filters`);
  if (spec.q && spec.q.length > LIMITS.searchLength) throw invalid(`Search text: at most ${LIMITS.searchLength} characters`);
  if (spec.offset > LIMITS.offset) throw invalid(`Offset can be at most ${LIMITS.offset}`);
  return spec;
}

function pageSize(limit: number | undefined): number {
  return limit !== undefined && Number.isFinite(limit) && limit >= 1
    ? Math.min(Math.floor(limit), LIMITS.pageSize)
    : LIMITS.defaultPageSize;
}

function pageOffset(offset: number | undefined): number {
  return offset !== undefined && Number.isFinite(offset) && offset >= 0 ? Math.floor(offset) : 0;
}

/** URL form, for the REST API. Parameters that are not columns are ignored, so clients can add their own. */
export function parseQuery(params: URLSearchParams, columns: ColumnSchema[]): QuerySpec {
  const byName = new Map(columns.map((column) => [column.name, column]));
  const sort = (params.get("sort") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => ({ field: part.replace(/^-/, ""), dir: part.startsWith("-") ? ("desc" as const) : ("asc" as const) }));
  const isRandom = (field: string) => field.toLowerCase() === "random" && !byName.has(field);

  const filters: Filter[] = [];
  for (const [key, value] of params) {
    if (RESERVED_PARAMS.has(key)) continue;
    const exact = byName.get(key);
    const [, field, op] = OP_SUFFIX.exec(key) ?? [];
    const column = exact ?? byName.get(field ?? "");
    if (!column) continue;
    const effective = exact ? "eq" : (op as Op);
    filters.push(toFilter(column, effective, effective === "in" ? value.split(",") : value));
  }

  return checkBounds({
    filters,
    sort: sort.filter(({ field }) => byName.has(field)),
    ...(sort.some(({ field }) => isRandom(field)) ? { random: true } : {}),
    limit: pageSize(params.has("limit") ? Number(params.get("limit")) : undefined),
    offset: pageOffset(params.has("offset") ? Number(params.get("offset")) : undefined),
    ...(params.get("q") ? { q: params.get("q")! } : {}),
  });
}

export interface QueryInput {
  filters?: { field: string; op?: Op; value: unknown }[];
  sort?: { field: string; direction?: "asc" | "desc" }[];
  search?: string;
  limit?: number;
  offset?: number;
}

/**
 * Structured form, for agents. A misspelled field is an error here: silently
 * ignoring it would return every record and look like a valid answer.
 */
export function buildQuery(input: QueryInput, columns: ColumnSchema[]): QuerySpec {
  const byName = new Map(columns.map((column) => [column.name, column]));
  const column = (field: string) => {
    const found = byName.get(field);
    if (!found) throw invalid(`Unknown field ${JSON.stringify(field.slice(0, 64))}. Fields are: ${[...byName.keys()].join(", ")}`);
    return found;
  };
  return checkBounds({
    filters: (input.filters ?? []).map(({ field, op = "eq", value }) => toFilter(column(field), op, value)),
    sort: (input.sort ?? []).map(({ field, direction = "asc" }) => ({ field: column(field).name, dir: direction })),
    limit: pageSize(input.limit),
    offset: pageOffset(input.offset),
    ...(input.search ? { q: input.search } : {}),
  });
}
