import { z } from "zod";
import {
  createAccessToken,
  listAccessTokens,
  revokeAccessToken,
  type AccessTokenRecord,
} from "../auth/accessTokens";
import { FancyError, invalidShape } from "../errors";
import { listApiRows } from "../store/apis";
import { auditStatements } from "../store/audit";
import type { Caller } from "./caller";

const DAY_MS = 86_400_000;

const tokenRequest = z.strictObject({
  name: z.string(),
  scopes: z.array(z.string()),
  /** API slugs, or null for every API. */
  apis: z.array(z.string()).min(1, "Choose at least one API").nullable(),
  /** null never expires. */
  expiresInDays: z.number().int().min(1).max(365).nullable(),
});

/** Tokens are managed by the signed-in admin only, so a token can never widen its own access. */
function requireAdmin({ principal }: Caller): void {
  if (principal.kind !== "admin") throw new FancyError("forbidden", "Only the signed-in admin can manage tokens");
}

export interface TokenView extends AccessTokenRecord {
  /** Slugs of the APIs granted that still exist, or null for every API. */
  apis: string[] | null;
}

export async function issueToken(caller: Caller, input: unknown): Promise<{ token: string; record: AccessTokenRecord }> {
  requireAdmin(caller);
  const parsed = tokenRequest.safeParse(input);
  if (!parsed.success) throw invalidShape(parsed.error);
  const { name, scopes, apis, expiresInDays } = parsed.data;

  let apiIds: number[] | null = null;
  if (apis) {
    const idBySlug = new Map((await listApiRows(caller.db)).map((api) => [api.slug, api.id]));
    apiIds = apis.map((slug) => {
      const id = idBySlug.get(slug);
      if (id === undefined) throw new FancyError("not_found", `API not found: ${slug}`);
      return id;
    });
  }
  const expiresAt = expiresInDays === null ? null : Date.now() + expiresInDays * DAY_MS;
  const detail = `${[...new Set(scopes)].join(" ")} on ${apis ? apis.join(" ") : "all APIs"}`;
  return createAccessToken(
    caller.db,
    { name, scopes, apiIds, expiresAt },
    auditStatements(caller.principal, { action: "token.create", target: name.trim(), detail }),
  );
}

export async function listTokens(caller: Caller): Promise<TokenView[]> {
  requireAdmin(caller);
  const slugById = new Map((await listApiRows(caller.db)).map((api) => [api.id, api.slug]));
  return (await listAccessTokens(caller.db)).map((token) => ({
    ...token,
    apis: token.apiIds && token.apiIds.flatMap((id) => slugById.get(id) ?? []),
  }));
}

export async function revokeToken(caller: Caller, id: number): Promise<void> {
  requireAdmin(caller);
  const audit = auditStatements(caller.principal, { action: "token.revoke", target: `token ${id}` }, { onlyIfChanged: true });
  if (!(await revokeAccessToken(caller.db, id, audit))) throw new FancyError("not_found", "No active token with that id");
}
