import { LibsqlError, type InStatement, type ResultSet } from "@libsql/client";
import { canAccessApi, hasScope, requireScope, type Principal } from "../auth/principal";
import type { Scope } from "../auth/scopes";
import type { Db } from "../db/client";
import { FancyError } from "../errors";
import { getApiBySlug, getCollection, type ApiRow, type CollectionRow } from "../store/apis";
import { auditStatements } from "../store/audit";

/** Every operation in this folder takes a caller and authorizes it before touching data. */
export interface Caller {
  db: Db;
  principal: Principal;
}

export interface CollectionRef {
  api: string;
  collection: string;
}

/** Throws unless the caller holds `scope`. Refusals are logged, since a valid token overreaching is worth noticing. */
export async function guard({ db, principal }: Caller, scope: Scope, target: string): Promise<void> {
  if (hasScope(principal, scope)) return;
  await db.$client.batch(auditStatements(principal, { action: "denied", target, detail: scope }), "write");
  requireScope(principal, scope);
}

/** An API outside the caller's grant is reported exactly like one that does not exist. */
export async function findApi({ db, principal }: Caller, slug: string): Promise<ApiRow> {
  const api = await getApiBySlug(db, slug);
  if (!api || !canAccessApi(principal, api.id)) throw new FancyError("not_found", "API not found");
  return api;
}

export async function findCollection(
  caller: Caller,
  ref: CollectionRef,
): Promise<{ api: ApiRow; collection: CollectionRow; target: string }> {
  const api = await findApi(caller, ref.api);
  const collection = await getCollection(caller.db, api.id, ref.collection);
  if (!collection) throw new FancyError("not_found", "Collection not found");
  return { api, collection, target: `${api.slug}/${collection.slug}` };
}

/** Applies a change together with its audit entry. Losing a race to another change is a conflict, not a fault. */
export async function commit({ db }: Caller, statements: InStatement[]): Promise<ResultSet[]> {
  try {
    return await db.$client.batch(statements, "write");
  } catch (error) {
    if (error instanceof LibsqlError && error.code.startsWith("SQLITE_CONSTRAINT")) {
      throw new FancyError("conflict", "This was changed by someone else at the same time; look again before retrying");
    }
    throw error;
  }
}

export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
