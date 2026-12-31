import type { Client } from "@libsql/client";
import { beforeEach, describe, expect, test } from "vitest";
import { createAccessToken, listAccessTokens } from "./auth/accessTokens";
import { ADMIN } from "./auth/principal";
import { ALL_SCOPES } from "./auth/scopes";
import { createSession, deleteSession, verifySession } from "./auth/session";
import { getDb, type Db } from "./db/client";
import { ensureSchema } from "./db/migrate";
import * as fancy from "./service";

let db: Db;
let admin: fancy.Caller;
const BOOKS = { slug: "books", name: "Books", table: "title,year\nDune,1965\n" };
const at = { api: "books", collection: "items" };

beforeEach(async () => {
  db = getDb(":memory:");
  await ensureSchema(db);
  admin = { db, principal: ADMIN };
  await fancy.createApi(admin, BOOKS);
});

/** A database where `change` happens once, just before `when` first matches a call. */
function interrupted(when: (method: "batch" | "execute", args: unknown[]) => boolean, change: () => Promise<unknown>): Db {
  let pending = true;
  const client = new Proxy(db.$client, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        if (pending && (key === "batch" || key === "execute") && when(key, args)) {
          pending = false;
          await change();
        }
        return (value as (...args: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as Client;
  return new Proxy(db, { get: (target, key) => (key === "$client" ? client : Reflect.get(target, key)) });
}

const beforeWrite = (change: () => Promise<unknown>) => interrupted((method, args) => method === "batch" && args[1] === "write", change);

describe("a change that loses a race", () => {
  const recreate = async () => {
    await fancy.deleteApi(admin, { api: "books", confirm: "books" });
    await fancy.createApi(admin, BOOKS);
  };
  const changes: [string, (caller: fancy.Caller) => Promise<unknown>][] = [
    ["insertRecords", (c) => fancy.insertRecords(c, { ...at, records: [{ title: "Late" }] })],
    ["importTable into a collection", (c) => fancy.importTable(c, { ...at, table: "title\nLate\n" })],
    ["importTable over a collection", (c) => fancy.importTable(c, { ...at, table: "title\nLate\n", mode: "replace" })],
    ["importTable as a new collection", (c) => fancy.importTable(c, { api: "books", collection: "extra", table: "title\nLate\n" })],
    ["importApi", (c) => fancy.importApi(c, { overwrite: true, spec: { slug: "books", name: "Late", collections: [] } })],
    ["updateApi", (c) => fancy.updateApi(c, { api: "books", name: "Late" })],
    ["setVisibility", (c) => fancy.setVisibility(c, { api: "books", visibility: "public" })],
    ["deleteApi", (c) => fancy.deleteApi(c, { api: "books", confirm: "books" })],
  ];
  test.each(changes)("%s does not touch an API that replaced the authorized one", async (_name, change) => {
    const { id } = await fancy.findApi(admin, "books");
    const principal = { kind: "token" as const, tokenId: 1, name: "agent", scopes: new Set(ALL_SCOPES), apiIds: new Set([id]) };
    await expect(change({ db: beforeWrite(recreate), principal })).rejects.toMatchObject({ code: "conflict" });
    expect(await fancy.describeApi(admin, { api: "books" })).toMatchObject({
      name: "Books",
      visibility: "private",
      collections: [{ slug: "items", records: 1 }],
    });
    expect((await fancy.listAudit(admin)).filter((entry) => entry.actor === "agent")).toEqual([]);
  });

  test("records checked against columns that have since changed are refused", async () => {
    const reshape = () => fancy.importTable(admin, { ...at, table: "title\n1965\n", mode: "replace" });
    const caller = { ...admin, db: beforeWrite(reshape) };
    await expect(fancy.insertRecords(caller, { ...at, records: [{ title: "Late" }] })).rejects.toMatchObject({ code: "conflict" });
    expect((await fancy.queryRecords(admin, at)).data).toEqual([{ id: 2, title: 1965 }]);
  });

  test("creating the same API twice at once is a conflict, not a fault", async () => {
    const other = { slug: "films", name: "Films" };
    const caller = { ...admin, db: beforeWrite(() => fancy.createApi(admin, other)) };
    await expect(fancy.createApi(caller, other)).rejects.toMatchObject({ code: "conflict" });
  });

  test("an export neither skips nor repeats records while others are deleted", async () => {
    const table = `n\n${Array.from({ length: 6_000 }, (_, i) => i).join("\n")}\n`;
    await fancy.createApi(admin, { slug: "big", name: "Big", table });
    const { data } = await fancy.queryRecords(admin, { api: "big", collection: "items", limit: 1 });
    let pages = 0;
    const secondPage = interrupted(
      (method, args) => method === "execute" && JSON.stringify(args).includes("SELECT id, data, seq FROM records") && ++pages === 2,
      () => fancy.deleteRecord(admin, { api: "big", collection: "items", id: Number(data[0]!.id) }),
    );
    const { records } = (await fancy.exportApi({ ...admin, db: secondPage }, { api: "big" })).collections[0]!;
    expect(pages).toBe(2);
    expect(records.map((record) => record.n)).toEqual(Array.from({ length: 6_000 }, (_, i) => i));
  });
});

describe("access changes and their audit entries succeed or fail together", () => {
  const PASSWORD = "correct horse battery";
  const grant = { name: "agent", scopes: ["records:read"], apiIds: null, expiresAt: null };
  const breakAudit = () =>
    db.$client.execute("CREATE TRIGGER broken BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END");

  test("issuing a token", async () => {
    await breakAudit();
    await expect(fancy.issueToken(admin, { name: "x", scopes: ["records:read"], apis: null, expiresInDays: 1 })).rejects.toThrow();
    expect(await listAccessTokens(db)).toEqual([]);
  });

  test("revoking a token", async () => {
    const { record } = await createAccessToken(db, grant);
    await breakAudit();
    await expect(fancy.revokeToken(admin, record.id)).rejects.toThrow();
    expect((await listAccessTokens(db))[0]!.revokedAt).toBeNull();
  });

  test("signing in", async () => {
    await breakAudit();
    await expect(createSession(db, PASSWORD)).rejects.toThrow();
    expect((await db.$client.execute("SELECT id FROM admin_sessions")).rows).toEqual([]);
  });

  test("signing out, which is recorded only if there was a session", async () => {
    const { token } = await createSession(db, PASSWORD);
    await deleteSession(db, "unknown", PASSWORD);
    const actions = async () => (await fancy.listAudit(admin)).map((entry) => entry.action);
    expect(await actions()).not.toContain("session.end");
    await deleteSession(db, token, PASSWORD);
    expect((await actions())[0]).toBe("session.end");
    expect(await verifySession(db, token, PASSWORD)).toBe(false);
  });
});
