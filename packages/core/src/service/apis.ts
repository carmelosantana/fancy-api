import { canAccessApi, coversAllApis } from "../auth/principal";
import { FancyError, invalid } from "../errors";
import { assertColumns, checkRecords, ImportBudget, mergeColumns, validateRecord, type ColumnSchema } from "../ingest/columns";
import { coerceRow, inferColumns } from "../ingest/infer";
import { normalizeRows, parseTable } from "../ingest/table";
import { LIMITS } from "../limits";
import { assertSlug, titleFromSlug } from "../slugs";
import {
  countRecords,
  deleteApiRow,
  expectUnchanged,
  getApiBySlug,
  getCollection,
  insertApi,
  insertCollection,
  listApiRows,
  listCollections,
  setColumns,
  updateApiFields,
  type ApiRow,
  type Visibility,
} from "../store/apis";
import { auditStatements } from "../store/audit";
import { clearRecords, insertRecords } from "../store/records";
import { readRequestStats, type RequestStats } from "../store/requests";
import { commit, findApi, guard, plural, type Caller } from "./caller";

const DEFAULT_COLLECTION = "items";

export interface ApiDescription {
  slug: string;
  name: string;
  description: string | null;
  visibility: Visibility;
  collections: { slug: string; name: string; columns: ColumnSchema[]; records: number }[];
  requests: RequestStats;
}

/** Rows arrive either as delimited text with a header line or as JSON objects. */
export interface TableInput {
  table?: string;
  rows?: unknown[];
}

function readRows({ table, rows }: TableInput): Record<string, string>[] | null {
  if (table !== undefined && rows !== undefined) throw invalid("Give either table text or rows, not both");
  if (table !== undefined) return parseTable(table);
  return rows === undefined ? null : normalizeRows(rows);
}

function toRecords(rows: Record<string, string>[], columns: ColumnSchema[]): Record<string, unknown>[] {
  return checkRecords(rows, "Row", new ImportBudget(), (row) => validateRecord(coerceRow(row, columns), columns));
}

export function checkApiText(name: string, description: string | null): { name: string; description: string | null } {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > LIMITS.nameLength) throw invalid(`Name must be 1 to ${LIMITS.nameLength} characters`);
  const text = description?.trim() || null;
  if (text && text.length > LIMITS.descriptionLength) {
    throw invalid(`Description can be at most ${LIMITS.descriptionLength} characters`);
  }
  return { name: trimmed, description: text };
}

export async function assertNewApi({ db, principal }: Caller, slug: string): Promise<void> {
  if (!coversAllApis(principal)) {
    throw new FancyError("forbidden", "This token is limited to specific APIs, so it cannot create new ones");
  }
  assertSlug(slug, "API slug");
  if (await getApiBySlug(db, slug)) throw new FancyError("conflict", `An API called "${slug}" already exists`);
}

async function describe({ db }: Caller, api: ApiRow): Promise<ApiDescription> {
  const [collections, counts, requests] = await Promise.all([
    listCollections(db, api.id),
    countRecords(db, api.id),
    readRequestStats(db, api.id),
  ]);
  return {
    slug: api.slug,
    name: api.name,
    description: api.description,
    visibility: api.visibility,
    collections: collections.map(({ id, slug, name, columns }) => ({ slug, name, columns, records: counts.get(id) ?? 0 })),
    requests,
  };
}

export async function listApis(caller: Caller): Promise<ApiDescription[]> {
  await guard(caller, "records:read", "*");
  const visible = (await listApiRows(caller.db)).filter((api) => canAccessApi(caller.principal, api.id));
  return Promise.all(visible.map((api) => describe(caller, api)));
}

export async function describeApi(caller: Caller, input: { api: string }): Promise<ApiDescription> {
  await guard(caller, "records:read", input.api);
  return describe(caller, await findApi(caller, input.api));
}

export interface CreateApiInput extends TableInput {
  slug: string;
  name: string;
  description?: string | null;
  collection?: string;
}

/** Creates a private API, optionally with a first collection of data. All of it or none of it. */
export async function createApi(caller: Caller, input: CreateApiInput): Promise<{ slug: string; collection: string | null; inserted: number }> {
  await guard(caller, "apis:write", input.slug);
  await assertNewApi(caller, input.slug);
  const text = checkApiText(input.name, input.description ?? null);
  const statements = [insertApi({ slug: input.slug, ...text, visibility: "private" })];

  const rows = readRows(input);
  const collection = rows ? (input.collection ?? DEFAULT_COLLECTION) : null;
  if (rows && collection) {
    await guard(caller, "records:write", input.slug);
    assertSlug(collection, "Collection slug");
    const columns = inferColumns(rows);
    assertColumns(columns);
    statements.push(
      insertCollection(input.slug, { slug: collection, name: titleFromSlug(collection), columns }),
      ...insertRecords(input.slug, collection, toRecords(rows, columns)),
    );
  }
  const inserted = rows?.length ?? 0;
  statements.push(...auditStatements(caller.principal, { action: "api.create", target: input.slug, detail: plural(inserted, "record") }));
  await commit(caller, statements);
  return { slug: input.slug, collection, inserted };
}

export interface ImportTableInput extends TableInput {
  api: string;
  collection?: string;
  mode?: "append" | "replace";
}

/**
 * Loads a table into a collection, creating it if needed. Appending never
 * changes the type of an existing column; replacing starts the collection over.
 */
export async function importTable(
  caller: Caller,
  input: ImportTableInput,
): Promise<{ collection: string; inserted: number; columns: ColumnSchema[] }> {
  const slug = input.collection ?? DEFAULT_COLLECTION;
  const target = `${input.api}/${slug}`;
  await guard(caller, "records:write", target);
  const replace = input.mode === "replace";
  if (replace) await guard(caller, "records:delete", target);

  const api = await findApi(caller, input.api);
  assertSlug(slug, "Collection slug");
  const rows = readRows(input);
  if (!rows) throw invalid("Give table text or rows to import");

  const existing = await getCollection(caller.db, api.id, slug);
  const inferred = inferColumns(rows);
  const columns = existing && !replace ? mergeColumns(existing.columns, inferred) : inferred;
  const reshaped = !existing || JSON.stringify(columns) !== JSON.stringify(existing.columns);
  if (reshaped) {
    await guard(caller, "apis:write", target);
    assertColumns(columns);
  }
  if (!existing && (await listCollections(caller.db, api.id)).length >= LIMITS.collectionsPerApi) {
    throw invalid(`An API can have at most ${LIMITS.collectionsPerApi} collections`);
  }

  const records = toRecords(rows, columns);
  await commit(caller, [
    expectUnchanged(api, existing ?? undefined),
    ...(existing ? [] : [insertCollection(api.slug, { slug, name: titleFromSlug(slug), columns })]),
    ...(existing && replace ? [clearRecords(existing.id)] : []),
    ...(existing && reshaped ? [setColumns(existing.id, columns)] : []),
    ...insertRecords(api.slug, slug, records),
    ...auditStatements(caller.principal, {
      action: replace ? "table.replace" : "table.import",
      target,
      detail: plural(records.length, "record"),
    }),
  ]);
  return { collection: slug, inserted: records.length, columns };
}

export async function updateApi(
  caller: Caller,
  input: { api: string; name?: string; description?: string | null },
): Promise<{ slug: string }> {
  await guard(caller, "apis:write", input.api);
  const api = await findApi(caller, input.api);
  if (input.name === undefined && input.description === undefined) throw invalid("Give a name or description to change");
  const text = checkApiText(input.name ?? api.name, input.description === undefined ? api.description : input.description);
  await commit(caller, [
    expectUnchanged(api),
    updateApiFields(api.id, text),
    ...auditStatements(caller.principal, { action: "api.update", target: api.slug }),
  ]);
  return { slug: api.slug };
}

export async function setVisibility(
  caller: Caller,
  input: { api: string; visibility: Visibility },
): Promise<{ slug: string; visibility: Visibility }> {
  await guard(caller, "apis:publish", input.api);
  const api = await findApi(caller, input.api);
  await commit(caller, [
    expectUnchanged(api),
    updateApiFields(api.id, { visibility: input.visibility }),
    ...auditStatements(caller.principal, { action: "api.visibility", target: api.slug, detail: input.visibility }),
  ]);
  return { slug: api.slug, visibility: input.visibility };
}

/** `confirm` must repeat the slug, so a mistaken call cannot destroy an API. */
export async function deleteApi(caller: Caller, input: { api: string; confirm: string }): Promise<{ deleted: string }> {
  await guard(caller, "apis:delete", input.api);
  const api = await findApi(caller, input.api);
  if (input.confirm !== api.slug) throw invalid("To delete an API, repeat its slug in confirm");
  await commit(caller, [
    expectUnchanged(api),
    ...deleteApiRow(api.id),
    ...auditStatements(caller.principal, { action: "api.delete", target: api.slug }),
  ]);
  return { deleted: api.slug };
}
