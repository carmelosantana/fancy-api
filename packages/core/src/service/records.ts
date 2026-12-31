import { FancyError, invalid } from "../errors";
import { assertRecordSize, checkRecords, ImportBudget, validateRecord } from "../ingest/columns";
import { LIMITS } from "../limits";
import { getById, runQuery } from "../query/build";
import { buildQuery, type QueryInput } from "../query/params";
import { expectUnchanged } from "../store/apis";
import { auditStatements } from "../store/audit";
import { deleteRecordRow, getRawRecord, insertRecords as insertStatements, replaceRecord } from "../store/records";
import { commit, findCollection, guard, plural, type Caller, type CollectionRef } from "./caller";

const at = (ref: CollectionRef) => `${ref.api}/${ref.collection}`;
const missing = () => new FancyError("not_found", "Record not found");

export async function queryRecords(
  caller: Caller,
  input: CollectionRef & QueryInput,
): Promise<{ data: Record<string, unknown>[]; total: number; limit: number; offset: number }> {
  await guard(caller, "records:read", at(input));
  const { collection } = await findCollection(caller, input);
  const spec = buildQuery(input, collection.columns);
  const page = await runQuery(caller.db, collection.id, spec, collection.columns);
  return { ...page, limit: spec.limit, offset: spec.offset };
}

export async function getRecord(caller: Caller, input: CollectionRef & { id: number }): Promise<Record<string, unknown>> {
  await guard(caller, "records:read", at(input));
  const { collection } = await findCollection(caller, input);
  const record = await getById(caller.db, collection.id, input.id);
  if (!record) throw missing();
  return record;
}

/** All records are inserted, or none. Results carry ids only: writing does not imply reading. */
export async function insertRecords(
  caller: Caller,
  input: CollectionRef & { records: Record<string, unknown>[] },
): Promise<{ ids: number[] }> {
  await guard(caller, "records:write", at(input));
  const { api, collection, target } = await findCollection(caller, input);
  const { length } = input.records;
  if (length === 0 || length > LIMITS.recordsPerInsert) throw invalid(`Give 1 to ${LIMITS.recordsPerInsert} records`);

  const records = checkRecords(input.records, "Record", new ImportBudget(), (record) => validateRecord(record, collection.columns));
  const inserts = insertStatements(api.slug, collection.slug, records);
  const [, ...results] = await commit(caller, [
    expectUnchanged(api, collection),
    ...inserts,
    ...auditStatements(caller.principal, { action: "records.insert", target, detail: plural(length, "record") }),
  ]);
  const ids = results.slice(0, inserts.length).flatMap(({ rows }) => rows.map((row) => Number(row.id)));
  return { ids: ids.sort((a, b) => a - b) };
}

/** Changes only the given fields. */
export async function updateRecord(
  caller: Caller,
  input: CollectionRef & { id: number; fields: Record<string, unknown> },
): Promise<{ id: number }> {
  await guard(caller, "records:write", at(input));
  const { collection, target } = await findCollection(caller, input);
  const fields = validateRecord(input.fields, collection.columns, { partial: true });

  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await getRawRecord(caller.db, collection.id, input.id);
    if (before === null) throw missing();
    const after = { ...(JSON.parse(before) as Record<string, unknown>), ...fields };
    assertRecordSize(after);
    const [update] = await commit(caller, [
      replaceRecord(collection.id, input.id, before, after),
      ...auditStatements(caller.principal, { action: "records.update", target, detail: `id ${input.id}` }, { onlyIfChanged: true }),
    ]);
    if (update!.rowsAffected > 0) return { id: input.id };
  }
  throw new FancyError("conflict", "The record kept changing; try again");
}

export async function deleteRecord(caller: Caller, input: CollectionRef & { id: number }): Promise<{ deleted: number }> {
  await guard(caller, "records:delete", at(input));
  const { collection, target } = await findCollection(caller, input);
  const [removal] = await commit(caller, [
    deleteRecordRow(collection.id, input.id),
    ...auditStatements(caller.principal, { action: "records.delete", target, detail: `id ${input.id}` }, { onlyIfChanged: true }),
  ]);
  if (removal!.rowsAffected === 0) throw missing();
  return { deleted: input.id };
}
