import type { InStatement } from "@libsql/client";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { accessTokens } from "../db/schema";
import { invalid } from "../errors";
import { LIMITS } from "../limits";
import type { Principal } from "./principal";
import { isScope, type Scope } from "./scopes";
import { generateToken, hashToken, tokenHint } from "./token";

export interface AccessTokenRecord {
  id: number;
  name: string;
  hint: string;
  scopes: Scope[];
  apiIds: number[] | null;
  createdAt: number;
  expiresAt: number | null;
  lastUsedAt: number | null;
  revokedAt: number | null;
}

export interface CreateAccessTokenInput {
  name: string;
  scopes: string[];
  apiIds: number[] | null;
  expiresAt: number | null;
}

/** Writing `last_used_at` on every call would turn each read into a write. */
const LAST_USED_RESOLUTION_MS = 60_000;

function toRecord(row: typeof accessTokens.$inferSelect): AccessTokenRecord {
  const { tokenHash: _secret, ...rest } = row;
  return {
    ...rest,
    scopes: (JSON.parse(row.scopes) as unknown[]).filter(isScope),
    apiIds: row.apiIds === null ? null : (JSON.parse(row.apiIds) as number[]),
  };
}

/**
 * Creates a token. The secret is returned here and cannot be recovered later.
 * `alongside` runs in the same transaction, for the audit entry.
 */
export async function createAccessToken(
  db: Db,
  input: CreateAccessTokenInput,
  alongside: InStatement[] = [],
): Promise<{ token: string; record: AccessTokenRecord }> {
  const name = input.name.trim();
  if (!name || name.length > LIMITS.nameLength) throw invalid(`Token name must be 1 to ${LIMITS.nameLength} characters`);
  if (input.scopes.length === 0 || !input.scopes.every(isScope)) throw invalid("Choose at least one valid scope");
  if (input.apiIds && (input.apiIds.length === 0 || !input.apiIds.every(Number.isSafeInteger))) {
    throw invalid("Choose at least one API, or grant all of them");
  }
  const now = Date.now();
  if (input.expiresAt !== null && !(Number.isSafeInteger(input.expiresAt) && input.expiresAt > now)) {
    throw invalid("Expiry must be in the future");
  }

  const token = generateToken();
  const record = {
    name,
    hint: tokenHint(token),
    scopes: [...new Set(input.scopes.filter(isScope))],
    apiIds: input.apiIds && [...new Set(input.apiIds)],
    createdAt: now,
    expiresAt: input.expiresAt,
  };
  const [inserted] = await db.$client.batch(
    [
      {
        sql: `INSERT INTO access_tokens (name, token_hash, hint, scopes, api_ids, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        args: [
          name,
          hashToken(token),
          record.hint,
          JSON.stringify(record.scopes),
          record.apiIds && JSON.stringify(record.apiIds),
          now,
          record.expiresAt,
        ],
      },
      ...alongside,
    ],
    "write",
  );
  return { token, record: { id: Number(inserted!.rows[0]!.id), ...record, lastUsedAt: null, revokedAt: null } };
}

export async function listAccessTokens(db: Db): Promise<AccessTokenRecord[]> {
  return (await db.select().from(accessTokens).orderBy(desc(accessTokens.id))).map(toRecord);
}

/** Returns false when the token does not exist or was already revoked. `alongside` runs in the same transaction. */
export async function revokeAccessToken(db: Db, id: number, alongside: InStatement[] = []): Promise<boolean> {
  const [update] = await db.$client.batch(
    [{ sql: "UPDATE access_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", args: [Date.now(), id] }, ...alongside],
    "write",
  );
  return update!.rowsAffected > 0;
}

/** Resolves a presented token to its caller, or null if it is not currently valid. */
export async function authenticateToken(db: Db, token: string, now = Date.now()): Promise<Principal | null> {
  const [row] = await db.select().from(accessTokens).where(eq(accessTokens.tokenHash, hashToken(token)));
  if (!row || row.revokedAt !== null || (row.expiresAt !== null && row.expiresAt <= now)) return null;

  const stale = now - LAST_USED_RESOLUTION_MS;
  if (row.lastUsedAt === null || row.lastUsedAt < stale) {
    await db
      .update(accessTokens)
      .set({ lastUsedAt: now })
      .where(and(eq(accessTokens.id, row.id), or(isNull(accessTokens.lastUsedAt), lt(accessTokens.lastUsedAt, stale))));
  }

  const { id, name, scopes, apiIds } = toRecord(row);
  return { kind: "token", tokenId: id, name, scopes: new Set(scopes), apiIds: apiIds && new Set(apiIds) };
}
