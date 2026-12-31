import { beforeEach, describe, expect, test } from "vitest";
import { authenticateToken } from "./auth/accessTokens";
import { ADMIN, type Principal } from "./auth/principal";
import { getDb, type Db } from "./db/client";
import { ensureSchema } from "./db/migrate";
import { runOperation } from "./operations";
import * as fancy from "./service";

let db: Db;
let admin: fancy.Caller;

beforeEach(async () => {
  db = getDb(":memory:");
  await ensureSchema(db);
  admin = { db, principal: ADMIN };
  await fancy.createApi(admin, { slug: "books", name: "Books", table: "title\nDune\n" });
});

describe("runOperation", () => {
  test("validates input before running", async () => {
    expect(await runOperation(admin, "get_record", { api: "books", collection: "items", id: 1 })).toEqual({ id: 1, title: "Dune" });
    for (const input of [null, [], {}, { api: "books", collection: "items", id: "1" }, { api: "books", collection: "items", id: 1, extra: true }]) {
      await expect(runOperation(admin, "get_record", input)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });

  test("unknown and inherited names are not operations", async () => {
    for (const name of ["nope", "constructor", "__proto__"]) {
      await expect(runOperation(admin, name, {})).rejects.toMatchObject({ code: "not_found" });
    }
  });
});

describe("issuing tokens", () => {
  const request = { name: "t3", scopes: ["records:read"], apis: ["books"], expiresInDays: 30 };

  test("resolves API slugs and records who issued and revoked", async () => {
    const { token, record } = await fancy.issueToken(admin, request);
    expect(Math.abs(record.expiresAt! - record.createdAt - 30 * 86_400_000)).toBeLessThan(1_000);
    const principal = (await authenticateToken(db, token)) as Extract<Principal, { kind: "token" }>;
    expect([...principal.apiIds!]).toEqual([1]);
    await fancy.revokeToken(admin, record.id);
    expect(await authenticateToken(db, token)).toBeNull();
    expect((await fancy.listAudit(admin)).slice(0, 2).map((e) => e.action)).toEqual(["token.revoke", "token.create"]);
  });

  test("a token can never issue, list or revoke tokens", async () => {
    const { token } = await fancy.issueToken(admin, { ...request, scopes: ["records:read", "apis:write", "apis:delete"], apis: null });
    const caller = { db, principal: (await authenticateToken(db, token))! };
    await expect(fancy.issueToken(caller, request)).rejects.toMatchObject({ code: "forbidden" });
    await expect(fancy.listTokens(caller)).rejects.toMatchObject({ code: "forbidden" });
    await expect(fancy.revokeToken(caller, 1)).rejects.toMatchObject({ code: "forbidden" });
  });

  test("rejects unknown APIs, unknown tokens and malformed requests", async () => {
    await expect(fancy.issueToken(admin, { ...request, apis: ["nope"] })).rejects.toMatchObject({ code: "not_found" });
    await expect(fancy.revokeToken(admin, 99)).rejects.toMatchObject({ code: "not_found" });
    for (const bad of [{}, { ...request, expiresInDays: 0 }, { ...request, scopes: "records:read" }, { ...request, apis: [] }]) {
      await expect(fancy.issueToken(admin, bad)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });
});
