import { canAccessApi, requireScope, type Principal } from "../auth/principal";
import type { Db } from "../db/client";
import { FancyError } from "../errors";
import { getApiBySlug, type ApiRow } from "../store/apis";
import { readAudit, type AuditEntry } from "../store/audit";
import type { Caller } from "./caller";

export { findApi, type Caller, type CollectionRef } from "./caller";
export * from "./apis";
export * from "./records";
export * from "./spec";
export * from "./tokens";

/**
 * Decides whether a REST read may proceed. Without credentials a private API
 * and a missing one give the same answer, so names cannot be discovered.
 */
export async function authorizeRead(db: Db, principal: Principal | null, slug: string): Promise<ApiRow> {
  const api = await getApiBySlug(db, slug);
  if (api?.visibility === "public") return api;
  if (!principal) throw new FancyError("unauthorized", "Send an access token with the records:read scope");
  requireScope(principal, "records:read");
  if (!api || !canAccessApi(principal, api.id)) throw new FancyError("not_found", "API not found");
  return api;
}

export async function listAudit({ db, principal }: Caller, limit = 50): Promise<AuditEntry[]> {
  if (principal.kind !== "admin") throw new FancyError("forbidden", "Only the admin can read the audit log");
  return readAudit(db, limit);
}
