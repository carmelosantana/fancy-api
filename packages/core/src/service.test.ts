import { beforeEach, describe, expect, test } from "vitest";
import { ADMIN, type Principal } from "./auth/principal";
import { ALL_SCOPES, type Scope } from "./auth/scopes";
import { getDb, type Db } from "./db/client";
import { ensureSchema } from "./db/migrate";
import * as fancy from "./service";
import type { ApiSpec } from "./spec";

let db: Db;
let admin: fancy.Caller;

const token = (scopes: Scope[], apiIds: number[] | null = null): fancy.Caller => ({
  db,
  principal: { kind: "token", tokenId: 9, name: "agent", scopes: new Set(scopes), apiIds: apiIds && new Set(apiIds) } satisfies Principal,
});
const denied = (code: string) => expect.objectContaining({ code });
const BOOKS = "title,year\nDune,1965\nFoundation,1951\n";

beforeEach(async () => {
  db = getDb(":memory:");
  await ensureSchema(db);
  admin = { db, principal: ADMIN };
  await fancy.createApi(admin, { slug: "books", name: "Books", collection: "items", table: BOOKS });
  await fancy.createApi(admin, { slug: "secret", name: "Secret", collection: "items", table: "note\nhush\n" });
});

const idOf = async (slug: string) => (await fancy.findApi(admin, slug)).id;

describe("grants", () => {
  test("an API outside the grant looks exactly like one that does not exist", async () => {
    const caller = token([...ALL_SCOPES], [await idOf("books")]);
    const at = { api: "secret", collection: "items" };
    const attempts = (api: string) => [
      () => fancy.describeApi(caller, { api }),
      () => fancy.queryRecords(caller, { ...at, api }),
      () => fancy.getRecord(caller, { ...at, api, id: 3 }),
      () => fancy.insertRecords(caller, { ...at, api, records: [{ note: "x" }] }),
      () => fancy.updateRecord(caller, { ...at, api, id: 3, fields: { note: "x" } }),
      () => fancy.deleteRecord(caller, { ...at, api, id: 3 }),
      () => fancy.importTable(caller, { ...at, api, table: "note\nx\n" }),
      () => fancy.updateApi(caller, { api, name: "x" }),
      () => fancy.setVisibility(caller, { api, visibility: "public" }),
      () => fancy.deleteApi(caller, { api, confirm: api }),
      () => fancy.exportApi(caller, { api }),
    ];
    for (const attempt of [...attempts("secret"), ...attempts("missing")]) {
      await expect(attempt()).rejects.toEqual(expect.objectContaining({ code: "not_found", message: "API not found" }));
    }
    expect((await fancy.listApis(caller)).map((api) => api.slug)).toEqual(["books"]);
    expect((await fancy.queryRecords(admin, at)).data).toEqual([{ id: 3, note: "hush" }]);
  });

  test("each operation needs its own scope and nothing else grants it", async () => {
    const at = { api: "books", collection: "items" };
    const operations: [Scope, (caller: fancy.Caller) => Promise<unknown>][] = [
      ["records:read", (c) => fancy.listApis(c)],
      ["records:read", (c) => fancy.describeApi(c, { api: "books" })],
      ["records:read", (c) => fancy.queryRecords(c, at)],
      ["records:read", (c) => fancy.getRecord(c, { ...at, id: 1 })],
      ["records:read", (c) => fancy.exportApi(c, { api: "books" })],
      ["records:write", (c) => fancy.insertRecords(c, { ...at, records: [{ title: "x" }] })],
      ["records:write", (c) => fancy.updateRecord(c, { ...at, id: 1, fields: { year: 1 } })],
      ["records:write", (c) => fancy.importTable(c, { ...at, table: BOOKS })],
      ["records:delete", (c) => fancy.deleteRecord(c, { ...at, id: 1 })],
      ["apis:write", (c) => fancy.createApi(c, { slug: "new", name: "New" })],
      ["apis:write", (c) => fancy.updateApi(c, { api: "books", name: "x" })],
      ["apis:publish", (c) => fancy.setVisibility(c, { api: "books", visibility: "public" })],
      ["apis:delete", (c) => fancy.deleteApi(c, { api: "books", confirm: "books" })],
    ];
    for (const [scope, run] of operations) {
      await expect(run(token(ALL_SCOPES.filter((s) => s !== scope))), scope).rejects.toEqual(denied("forbidden"));
      await expect(run(token([scope])), scope).resolves.toBeDefined();
    }
  });

  test("write results do not reveal data to a token that cannot read", async () => {
    const caller = token(["records:write"]);
    const at = { api: "books", collection: "items" };
    expect(await fancy.insertRecords(caller, { ...at, records: [{ title: "New" }] })).toEqual({ ids: [4] });
    expect(await fancy.updateRecord(caller, { ...at, id: 1, fields: { year: 1 } })).toEqual({ id: 1 });
  });
});

describe("creating APIs", () => {
  test("APIs start private", async () => {
    expect((await fancy.describeApi(admin, { api: "books" })).visibility).toBe("private");
  });

  test("a token limited to certain APIs cannot create new ones", async () => {
    const caller = token(["apis:write"], [await idOf("books")]);
    await expect(fancy.createApi(caller, { slug: "new", name: "New" })).rejects.toEqual(denied("forbidden"));
  });

  test("creating with data also needs records:write", async () => {
    await expect(
      fancy.createApi(token(["apis:write"]), { slug: "new", name: "New", collection: "items", table: BOOKS }),
    ).rejects.toEqual(denied("forbidden"));
  });

  test("rejects duplicate, reserved and malformed slugs", async () => {
    await expect(fancy.createApi(admin, { slug: "books", name: "Again" })).rejects.toEqual(denied("conflict"));
    for (const slug of ["", "mcp", "_manage", "Has-Caps", "a b", "-a", "a".repeat(65)]) {
      await expect(fancy.createApi(admin, { slug, name: "X" }), slug).rejects.toEqual(denied("invalid_input"));
    }
    await expect(
      fancy.createApi(admin, { slug: "ok", name: "X", collection: "openapi.json", table: BOOKS }),
    ).rejects.toEqual(denied("invalid_input"));
  });

  test("leaves nothing behind when the data is invalid", async () => {
    await expect(fancy.createApi(admin, { slug: "bad", name: "Bad", table: "a,b\n1,2,3\n" })).rejects.toThrow();
    await expect(fancy.findApi(admin, "bad")).rejects.toEqual(denied("not_found"));
  });
});

describe("importing tables", () => {
  const at = { api: "books", collection: "items" };
  const columns = async () => (await fancy.describeApi(admin, { api: "books" })).collections[0]!.columns;

  test("appending keeps existing columns and their types", async () => {
    await fancy.importTable(admin, { ...at, table: "title\n1984\n" });
    expect(await columns()).toEqual([{ name: "title", type: "string" }, { name: "year", type: "number" }]);
    expect((await fancy.queryRecords(admin, at)).data.at(-1)).toMatchObject({ title: "1984", year: null });
  });

  test("a cell that does not fit stops the whole import", async () => {
    await expect(fancy.importTable(admin, { ...at, table: "title,year\nOk,1\nBad,soon\n" })).rejects.toThrow(/year/);
    expect((await fancy.queryRecords(admin, at)).total).toBe(2);
  });

  test("changing columns or adding a collection needs apis:write", async () => {
    const caller = token(["records:write"]);
    await expect(fancy.importTable(caller, { ...at, table: "isbn\nx\n" })).rejects.toEqual(denied("forbidden"));
    await expect(fancy.importTable(caller, { ...at, collection: "more", table: "a\nx\n" })).rejects.toEqual(denied("forbidden"));
  });

  test("replacing needs records:delete and re-infers the columns", async () => {
    await expect(
      fancy.importTable(token(["records:write", "apis:write"]), { ...at, table: "a\n1\n", mode: "replace" }),
    ).rejects.toEqual(denied("forbidden"));
    await fancy.importTable(admin, { ...at, table: "a\n1\n", mode: "replace" });
    expect(await columns()).toEqual([{ name: "a", type: "number" }]);
    expect((await fancy.queryRecords(admin, at)).data).toEqual([{ id: 4, a: 1 }]);
  });
});

describe("records", () => {
  const at = { api: "books", collection: "items" };

  test("keep insertion order across calls", async () => {
    await fancy.insertRecords(admin, { ...at, records: [{ title: "C" }, { title: "D" }] });
    await fancy.insertRecords(admin, { ...at, records: [{ title: "E" }] });
    const { data } = await fancy.queryRecords(admin, at);
    expect(data.map((r) => r.title)).toEqual(["Dune", "Foundation", "C", "D", "E"]);
  });

  test("one bad record rejects the batch and says which", async () => {
    await expect(fancy.insertRecords(admin, { ...at, records: [{ title: "ok" }, { titel: "x" }] })).rejects.toThrow(/record 2.*titel/i);
    await expect(fancy.insertRecords(admin, { ...at, records: [] })).rejects.toEqual(denied("invalid_input"));
    await expect(
      fancy.insertRecords(admin, { ...at, records: Array.from({ length: 1001 }, () => ({ title: "x" })) }),
    ).rejects.toEqual(denied("invalid_input"));
    expect((await fancy.queryRecords(admin, at)).total).toBe(2);
  });

  test("a record is only reachable through its own collection", async () => {
    await expect(fancy.getRecord(admin, { ...at, id: 3 })).rejects.toEqual(denied("not_found"));
    await expect(fancy.updateRecord(admin, { ...at, id: 3, fields: { title: "x" } })).rejects.toEqual(denied("not_found"));
    await expect(fancy.deleteRecord(admin, { ...at, id: 3 })).rejects.toEqual(denied("not_found"));
  });

  test("updates merge, deletes remove", async () => {
    await fancy.updateRecord(admin, { ...at, id: 1, fields: { year: 1966 } });
    expect(await fancy.getRecord(admin, { ...at, id: 1 })).toEqual({ id: 1, title: "Dune", year: 1966 });
    await fancy.deleteRecord(admin, { ...at, id: 1 });
    await expect(fancy.getRecord(admin, { ...at, id: 1 })).rejects.toEqual(denied("not_found"));
  });
});

describe("deleting an API", () => {
  test("needs the slug repeated and removes only that API", async () => {
    await expect(fancy.deleteApi(admin, { api: "books", confirm: "secret" })).rejects.toEqual(denied("invalid_input"));
    await fancy.deleteApi(admin, { api: "books", confirm: "books" });
    expect((await fancy.listApis(admin)).map((a) => a.slug)).toEqual(["secret"]);
    expect((await db.$client.execute("SELECT COUNT(*) AS n FROM records")).rows[0]!.n).toBe(1);
  });
});

describe("public reads", () => {
  test("a private API and a missing one are indistinguishable without credentials", async () => {
    const attempt = (slug: string) => fancy.authorizeRead(db, null, slug).catch((e) => ({ code: e.code, message: e.message }));
    expect(await attempt("books")).toEqual(await attempt("missing"));
    expect(await attempt("books")).toMatchObject({ code: "unauthorized" });
  });

  test("public APIs need no credentials; private ones need a grant and records:read", async () => {
    await fancy.setVisibility(admin, { api: "books", visibility: "public" });
    expect((await fancy.authorizeRead(db, null, "books")).slug).toBe("books");
    const reader = token(["records:read"], [await idOf("books")]).principal;
    await expect(fancy.authorizeRead(db, reader, "secret")).rejects.toEqual(denied("not_found"));
    await expect(fancy.authorizeRead(db, token(["records:write"]).principal, "secret")).rejects.toEqual(denied("forbidden"));
    expect((await fancy.authorizeRead(db, token(["records:read"]).principal, "secret")).slug).toBe("secret");
  });
});

describe("audit log", () => {
  test("records who changed what, and refused attempts, without record contents", async () => {
    const caller = token(["records:write"]);
    await fancy.insertRecords(caller, { api: "books", collection: "items", records: [{ title: "PRIVATE-TEXT" }] });
    await fancy.deleteRecord(caller, { api: "books", collection: "items", id: 1 }).catch(() => {});
    const entries = await fancy.listAudit(admin);
    expect(entries[0]).toMatchObject({ actor: "agent", tokenId: 9, action: "denied", target: "books/items", detail: "records:delete" });
    expect(entries[1]).toMatchObject({ actor: "agent", action: "records.insert", target: "books/items", detail: "1 record" });
    expect(JSON.stringify(entries)).not.toContain("PRIVATE-TEXT");
  });

  test("is only visible to the admin", async () => {
    await expect(fancy.listAudit(token([...ALL_SCOPES]))).rejects.toEqual(denied("forbidden"));
  });
});

describe("spec import and export", () => {
  test("round-trips and keeps identity, visibility and grants on overwrite", async () => {
    await fancy.setVisibility(admin, { api: "books", visibility: "public" });
    const before = await fancy.findApi(admin, "books");
    const spec = await fancy.exportApi(admin, { api: "books" });
    spec.collections[0]!.records.push({ title: "Emma", year: 1815 });
    await expect(fancy.importApi(admin, { spec })).rejects.toEqual(denied("conflict"));
    await fancy.importApi(admin, { spec, overwrite: true });
    const after = await fancy.findApi(admin, "books");
    expect([after.id, after.visibility]).toEqual([before.id, "public"]);
    expect((await fancy.exportApi(admin, { api: "books" })).collections).toEqual(spec.collections);
  });

  test("overwriting needs records:delete, and a new import starts private", async () => {
    const spec = await fancy.exportApi(admin, { api: "books" });
    const caller = token(["apis:write", "records:write"]);
    await expect(fancy.importApi(caller, { spec, overwrite: true })).rejects.toEqual(denied("forbidden"));
    await fancy.importApi(caller, { spec: { ...spec, slug: "copy" } });
    expect((await fancy.findApi(admin, "copy")).visibility).toBe("private");
  });

  test("does not tell a limited token which other API names are taken", async () => {
    const spec = await fancy.exportApi(admin, { api: "books" });
    const grant = [await idOf("books")];
    for (const scopes of [[...ALL_SCOPES], ["apis:write", "records:write"] as Scope[]]) {
      for (const overwrite of [true, false]) {
        const attempt = (slug: string) => fancy.importApi(token(scopes, grant), { spec: { ...spec, slug }, overwrite }).catch(String);
        expect(await attempt("secret")).toBe(await attempt("missing"));
      }
    }
    await fancy.importApi(token([...ALL_SCOPES], grant), { spec, overwrite: true });
  });

  test("an invalid record rejects the import and names its place", async () => {
    const spec = await fancy.exportApi(admin, { api: "books" });
    spec.collections[0]!.records[1]!.year = "soon";
    await expect(fancy.importApi(admin, { spec, overwrite: true })).rejects.toThrow(/items.*record 2.*year/i);
    expect((await fancy.queryRecords(admin, { api: "books", collection: "items" })).total).toBe(2);
  });

  test("limits what a small request can expand to", async () => {
    const wide = Array.from({ length: 100 }, (_, i) => ({ name: `${i}`.padEnd(64, "x"), type: "string" as const }));
    const collection = (slug: string, count: number, schema = wide.slice(0, 1)) => ({
      slug,
      name: slug,
      schema,
      records: Array.from({ length: count }, () => ({})),
    });
    const load = (...collections: ApiSpec["collections"]) =>
      fancy.importApi(admin, { spec: { slug: "sparse", name: "Sparse", collections } });
    await expect(load(collection("a", 50_000, wide))).rejects.toThrow(/at most 32 MB/);
    await expect(load(collection("a", 30_000), collection("b", 30_000))).rejects.toThrow(/at most 50000 records/);
    const rows = [Object.fromEntries(wide.map(({ name }) => [name, "x"])), ...Array.from({ length: 49_999 }, () => ({}))];
    await expect(fancy.createApi(admin, { slug: "sparse", name: "Sparse", rows })).rejects.toThrow(/at most 32 MB/);
  });

  test("exports every record, past a single page", async () => {
    const table = `n\n${Array.from({ length: 12_000 }, (_, i) => i).join("\n")}\n`;
    await fancy.createApi(admin, { slug: "big", name: "Big", collection: "items", table });
    const { records } = (await fancy.exportApi(admin, { api: "big" })).collections[0]!;
    expect(records).toHaveLength(12_000);
    expect(records.at(-1)).toEqual({ n: 11_999 });
  });
});
