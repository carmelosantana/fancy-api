import { beforeEach, describe, expect, test } from "vitest";
import { getDb, type Db } from "../db/client";
import { ensureSchema } from "../db/migrate";
import { authenticateToken, createAccessToken, listAccessTokens, revokeAccessToken } from "./accessTokens";
import { canAccessApi, hasScope, requireScope, restrictTo } from "./principal";
import { resolveAdminPassword, passwordMatches } from "./password";
import { createSession, deleteSession, verifySession } from "./session";
import { RateLimiter } from "./rateLimit";

let db: Db;
beforeEach(async () => {
  db = getDb(":memory:");
  await ensureSchema(db);
});

const HOUR = 3_600_000;

describe("access tokens", () => {
  test("authenticates to exactly the scopes and APIs it was granted", async () => {
    const { token } = await createAccessToken(db, { name: "t3", scopes: ["records:read"], apiIds: [7], expiresAt: null });
    expect(token).toMatch(/^fancy_[A-Za-z0-9_-]{43}$/);
    const principal = await authenticateToken(db, token);
    if (principal?.kind !== "token") throw new Error("expected a token principal");
    expect([...principal.scopes]).toEqual(["records:read"]);
    expect(canAccessApi(principal, 7)).toBe(true);
    expect(canAccessApi(principal, 8)).toBe(false);
  });

  test("stores only a hash and never lists the secret", async () => {
    const { token, record } = await createAccessToken(db, { name: "t3", scopes: ["records:read"], apiIds: null, expiresAt: null });
    const rows = await db.$client.execute("SELECT * FROM access_tokens");
    expect(JSON.stringify(rows.rows)).not.toContain(token);
    expect(JSON.stringify([record, ...(await listAccessTokens(db))])).not.toContain(token.slice(12));
  });

  test("rejects unknown, expired and revoked tokens", async () => {
    expect(await authenticateToken(db, "fancy_nope")).toBeNull();
    const expired = await createAccessToken(db, { name: "x", scopes: ["records:read"], apiIds: null, expiresAt: Date.now() + HOUR });
    expect(await authenticateToken(db, expired.token, Date.now() + 2 * HOUR)).toBeNull();
    expect(await revokeAccessToken(db, expired.record.id)).toBe(true);
    expect(await authenticateToken(db, expired.token)).toBeNull();
    expect(await revokeAccessToken(db, expired.record.id)).toBe(false);
  });

  test("rejects empty names, empty or unknown scopes, empty grants and past expiry", async () => {
    const ok = { name: "x", scopes: ["records:read"], apiIds: null, expiresAt: null };
    for (const bad of [
      { ...ok, name: " " },
      { ...ok, scopes: [] },
      { ...ok, scopes: ["root"] },
      { ...ok, apiIds: [] },
      { ...ok, apiIds: [1.5] },
      { ...ok, expiresAt: Date.now() - 1 },
    ]) {
      await expect(createAccessToken(db, bad)).rejects.toMatchObject({ code: "invalid_input" });
    }
  });
});

describe("principals", () => {
  test("scopes do not imply one another", async () => {
    const { token } = await createAccessToken(db, { name: "w", scopes: ["records:write"], apiIds: null, expiresAt: null });
    const principal = (await authenticateToken(db, token))!;
    expect(hasScope(principal, "records:read")).toBe(false);
    expect(() => requireScope(principal, "records:delete")).toThrow(/records:delete/);
  });

  test("restrictTo only ever narrows access", async () => {
    const { token } = await createAccessToken(db, { name: "n", scopes: ["records:read"], apiIds: [1], expiresAt: null });
    const principal = (await authenticateToken(db, token))!;
    expect(canAccessApi(restrictTo(principal, 1), 1)).toBe(true);
    expect(canAccessApi(restrictTo(principal, 2), 2)).toBe(false);
  });
});

describe("admin password", () => {
  test("fails closed when unset, a known default, or short", () => {
    for (const value of [undefined, "", "admin", "change-me", "changeme", "short-pass"]) {
      expect(resolveAdminPassword(value)).toMatchObject({ ok: false });
    }
    expect(resolveAdminPassword("correct horse battery")).toEqual({ ok: true, password: "correct horse battery" });
  });

  test("compares exactly", () => {
    expect(passwordMatches("correct horse battery", "correct horse battery")).toBe(true);
    expect(passwordMatches("correct horse batterz", "correct horse battery")).toBe(false);
  });
});

describe("admin sessions", () => {
  const PASSWORD = "correct horse battery";

  test("verify until they expire or are signed out", async () => {
    const { token } = await createSession(db, PASSWORD);
    expect(await verifySession(db, token, PASSWORD)).toBe(true);
    expect(await verifySession(db, token, PASSWORD, Date.now() + 25 * HOUR)).toBe(false);
    await deleteSession(db, token, PASSWORD);
    expect(await verifySession(db, token, PASSWORD)).toBe(false);
  });

  test("changing the password ends existing sessions", async () => {
    const { token } = await createSession(db, PASSWORD);
    expect(await verifySession(db, token, "a different password")).toBe(false);
  });

  test("the database never holds the session token", async () => {
    const { token } = await createSession(db, PASSWORD);
    expect(JSON.stringify((await db.$client.execute("SELECT * FROM admin_sessions")).rows)).not.toContain(token);
  });
});

describe("rate limiter", () => {
  test("allows a burst, then refills over time, per key", () => {
    const limiter = new RateLimiter({ burst: 2, refillMs: 1000 });
    expect(limiter.take("a", 0)).toEqual({ ok: true });
    expect(limiter.take("a", 0)).toEqual({ ok: true });
    expect(limiter.take("a", 0)).toEqual({ ok: false, retryAfterSeconds: 1 });
    expect(limiter.take("b", 0)).toEqual({ ok: true });
    expect(limiter.take("a", 1000)).toEqual({ ok: true });
  });

  test("holds a bounded number of keys", () => {
    const limiter = new RateLimiter({ burst: 1, refillMs: 1000, maxKeys: 3 });
    for (let i = 0; i < 50; i++) limiter.take(`k${i}`, 0);
    expect(limiter.size).toBeLessThanOrEqual(3);
  });
});
