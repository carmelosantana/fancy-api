import { coversAllApis } from "../auth/principal";
import { invalid } from "../errors";
import { assertColumns, checkRecords, ImportBudget, validateRecord } from "../ingest/columns";
import { LIMITS } from "../limits";
import { assertSlug } from "../slugs";
import type { ApiSpec } from "../spec";
import {
  deleteCollections,
  expectUnchanged,
  getApiBySlug,
  insertApi,
  insertCollection,
  listCollections,
  updateApiFields,
} from "../store/apis";
import { auditStatements } from "../store/audit";
import { insertRecords, readAllRecords } from "../store/records";
import { assertNewApi, checkApiText } from "./apis";
import { commit, findApi, guard, plural, type Caller } from "./caller";

/** A portable copy of an API's shape and data. It never carries tokens, ids or visibility. */
export async function exportApi(caller: Caller, input: { api: string }): Promise<ApiSpec> {
  await guard(caller, "records:read", input.api);
  const api = await findApi(caller, input.api);
  const collections: ApiSpec["collections"] = [];
  for (const { id, slug, name, columns } of await listCollections(caller.db, api.id)) {
    collections.push({ slug, name, schema: columns, records: await readAllRecords(caller.db, id) });
  }
  return { slug: api.slug, name: api.name, ...(api.description ? { description: api.description } : {}), collections };
}

function checkCollections(spec: ApiSpec): ApiSpec["collections"] {
  if (spec.collections.length > LIMITS.collectionsPerApi) {
    throw invalid(`An API can have at most ${LIMITS.collectionsPerApi} collections`);
  }
  if (new Set(spec.collections.map((c) => c.slug)).size !== spec.collections.length) {
    throw invalid("Collection slugs must be unique");
  }
  const budget = new ImportBudget();
  return spec.collections.map((collection) => {
    assertSlug(collection.slug, "Collection slug");
    assertColumns(collection.schema);
    const records = checkRecords(collection.records, `${collection.slug}, record`, budget, (record) =>
      validateRecord(record, collection.schema),
    );
    return { ...collection, name: checkApiText(collection.name, null).name, records };
  });
}

/**
 * Creates an API from a spec. Overwriting replaces the contents of an existing
 * API in place, so its visibility and the tokens granted to it are unaffected.
 */
export async function importApi(
  caller: Caller,
  input: { spec: ApiSpec; overwrite?: boolean },
): Promise<{ slug: string; records: number }> {
  const { spec } = input;
  await guard(caller, "apis:write", spec.slug);
  await guard(caller, "records:write", spec.slug);

  let current = null;
  if (input.overwrite) {
    await guard(caller, "records:delete", spec.slug);
    // A token limited to certain APIs cannot create one, so it gets the same answer for a missing API as for a hidden one.
    const creates = coversAllApis(caller.principal) && !(await getApiBySlug(caller.db, spec.slug));
    if (!creates) current = await findApi(caller, spec.slug);
  }
  if (!current) await assertNewApi(caller, spec.slug);

  const text = checkApiText(spec.name, spec.description ?? null);
  const collections = checkCollections(spec);
  const total = collections.reduce((sum, { records }) => sum + records.length, 0);
  await commit(caller, [
    ...(current
      ? [expectUnchanged(current), ...deleteCollections(current.id), updateApiFields(current.id, text)]
      : [insertApi({ slug: spec.slug, ...text, visibility: "private" })]),
    ...collections.flatMap((collection) => [
      insertCollection(spec.slug, { slug: collection.slug, name: collection.name, columns: collection.schema }),
      ...insertRecords(spec.slug, collection.slug, collection.records),
    ]),
    ...auditStatements(caller.principal, {
      action: current ? "spec.overwrite" : "spec.import",
      target: spec.slug,
      detail: plural(total, "record"),
    }),
  ]);
  return { slug: spec.slug, records: total };
}
