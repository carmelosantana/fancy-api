import type { InStatement } from "@libsql/client";
import { desc } from "drizzle-orm";
import type { Principal } from "../auth/principal";
import type { Db } from "../db/client";
import { auditLog } from "../db/schema";
import { LIMITS } from "../limits";

export type AuditEntry = typeof auditLog.$inferSelect;

const MAX_FIELD = 200;

/**
 * Statements that record one action, to run in the same transaction as the
 * change itself. `detail` holds counts and ids, never record contents. The
 * oldest entries are dropped so the log cannot grow without bound.
 */
export function auditStatements(
  principal: Principal,
  entry: { action: string; target: string; detail?: string },
  options: { onlyIfChanged?: boolean } = {},
): InStatement[] {
  const isToken = principal.kind === "token";
  return [
    {
      sql: `INSERT INTO audit_log (ts, actor, token_id, action, target, detail)
        SELECT ?, ?, ?, ?, ?, ? ${options.onlyIfChanged ? "WHERE changes() > 0" : ""}`,
      args: [
        Date.now(),
        isToken ? principal.name : "admin",
        isToken ? principal.tokenId : null,
        entry.action,
        entry.target.slice(0, MAX_FIELD),
        entry.detail?.slice(0, MAX_FIELD) ?? null,
      ],
    },
    { sql: "DELETE FROM audit_log WHERE id <= (SELECT MAX(id) FROM audit_log) - ?", args: [LIMITS.auditEntries] },
  ];
}

export async function readAudit(db: Db, limit: number): Promise<AuditEntry[]> {
  return db.select().from(auditLog).orderBy(desc(auditLog.id)).limit(limit);
}
