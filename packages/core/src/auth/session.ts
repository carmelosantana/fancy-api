import { createHmac, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import type { Db } from "../db/client";
import { adminSessions } from "../db/schema";
import { auditStatements } from "../store/audit";
import { ADMIN } from "./principal";

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Sessions live in the database, so signing out really ends them. The stored id
 * is keyed by the random token over the admin password: the row reveals neither,
 * and changing the password orphans every existing session.
 */
function sessionId(token: string, password: string): string {
  return createHmac("sha256", token).update(password, "utf8").digest("hex");
}

export async function createSession(db: Db, password: string, ttlMs = SESSION_TTL_MS): Promise<{ token: string; expiresAt: number }> {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const expiresAt = now + ttlMs;
  await db.$client.batch(
    [
      { sql: "DELETE FROM admin_sessions WHERE expires_at <= ?", args: [now] },
      {
        sql: "INSERT INTO admin_sessions (id, created_at, expires_at) VALUES (?, ?, ?)",
        args: [sessionId(token, password), now, expiresAt],
      },
      ...auditStatements(ADMIN, { action: "session.start", target: "admin" }),
    ],
    "write",
  );
  return { token, expiresAt };
}

export async function verifySession(db: Db, token: string, password: string, now = Date.now()): Promise<boolean> {
  const rows = await db
    .select({ id: adminSessions.id })
    .from(adminSessions)
    .where(and(eq(adminSessions.id, sessionId(token, password)), gt(adminSessions.expiresAt, now)));
  return rows.length === 1;
}

export async function deleteSession(db: Db, token: string, password: string): Promise<void> {
  await db.$client.batch(
    [
      { sql: "DELETE FROM admin_sessions WHERE id = ?", args: [sessionId(token, password)] },
      ...auditStatements(ADMIN, { action: "session.end", target: "admin" }, { onlyIfChanged: true }),
    ],
    "write",
  );
}
