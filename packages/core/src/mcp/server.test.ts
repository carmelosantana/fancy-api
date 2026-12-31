import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ADMIN, type Principal } from "../auth/principal";
import { ALL_SCOPES, type Scope } from "../auth/scopes";
import { getDb, type Db } from "../db/client";
import { ensureSchema } from "../db/migrate";
import * as fancy from "../service";
import { handleMcpRequest } from "./server";

let db: Db;

beforeEach(async () => {
  db = getDb(":memory:");
  await ensureSchema(db);
  const admin = { db, principal: ADMIN };
  await fancy.createApi(admin, { slug: "books", name: "Books", table: "title,year\nDune,1965\n" });
  await fancy.createApi(admin, { slug: "secret", name: "Secret", table: "note\nhush\n" });
});

async function connect(scopes: readonly Scope[], options: { apiIds?: number[]; pinnedApi?: string } = {}) {
  const principal: Principal = {
    kind: "token",
    tokenId: 1,
    name: "t3",
    scopes: new Set(scopes),
    apiIds: options.apiIds ? new Set(options.apiIds) : null,
  };
  const client = new Client({ name: "test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://fancy.test/api/mcp"), {
      fetch: (url, init) => handleMcpRequest(new Request(url, init), { db, principal }, options.pinnedApi),
    }),
  );
  const names = async () => (await client.listTools()).tools.map((tool) => tool.name).sort();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [{ text }] = result.content as [{ text: string }];
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };
  return { client, names, call };
}

describe("tools follow the token's scopes", () => {
  test("a read token sees only read tools", async () => {
    const { names } = await connect(["records:read"]);
    expect(await names()).toEqual(["describe_api", "get_record", "list_apis", "query_records"]);
  });

  test("a full token sees every tool, and none of them manage tokens", async () => {
    const { names } = await connect(ALL_SCOPES);
    const tools = await names();
    expect(tools).toEqual([
      "create_api", "delete_api", "delete_record", "describe_api", "get_record", "import_table", "insert_records",
      "list_apis", "query_records", "set_api_visibility", "update_api", "update_record",
    ]);
    expect(tools.join()).not.toMatch(/token/);
  });

  test("a hidden tool cannot be called by name", async () => {
    const { call } = await connect(["records:read"]);
    await expect(call("delete_api", { api: "books", confirm: "books" })).rejects.toThrow(/not found/i);
    expect(await call("describe_api", { api: "books" })).toMatchObject({ slug: "books" });
  });

  test("tools declare whether they are read-only or destructive", async () => {
    const { client } = await connect(ALL_SCOPES);
    const hints = Object.fromEntries((await client.listTools()).tools.map((t) => [t.name, t.annotations]));
    expect(hints.query_records).toMatchObject({ readOnlyHint: true });
    expect(hints.delete_api).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(hints.insert_records).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });
});

describe("driving Fancy end to end", () => {
  test("create, fill, query, edit, publish and delete an API", async () => {
    const { call } = await connect(ALL_SCOPES);
    expect(await call("create_api", { slug: "films", name: "Films" })).toEqual({ slug: "films", collection: null, inserted: 0 });
    await call("import_table", { api: "films", collection: "list", table: "title,year\nAlien,1979\nHeat,1995\n" });
    expect(await call("insert_records", { api: "films", collection: "list", records: [{ title: "Ran", year: 1985 }] })).toEqual({ ids: [5] });
    const recent = await call("query_records", {
      api: "films",
      collection: "list",
      filters: [{ field: "year", op: "gt", value: 1980 }],
      sort: [{ field: "year", direction: "desc" }],
    });
    expect(recent.data.map((r: { title: string }) => r.title)).toEqual(["Heat", "Ran"]);
    await call("update_record", { api: "films", collection: "list", id: 5, fields: { year: 1986 } });
    expect(await call("get_record", { api: "films", collection: "list", id: 5 })).toEqual({ id: 5, title: "Ran", year: 1986 });
    await call("delete_record", { api: "films", collection: "list", id: 5 });
    expect(await call("set_api_visibility", { api: "films", visibility: "public" })).toEqual({ slug: "films", visibility: "public" });
    await call("delete_api", { api: "films", confirm: "films" });
    expect((await call("list_apis")).map((a: { slug: string }) => a.slug)).toEqual(["books", "secret"]);
  });
});

describe("an endpoint pinned to one API", () => {
  test("cannot be talked into reading another API", async () => {
    const { call } = await connect(["records:read"], { pinnedApi: "books" });
    const args = { collection: "items", api: "secret", apiSlug: "secret" };
    expect((await call("query_records", args)).data).toEqual([{ id: 1, title: "Dune", year: 1965 }]);
    expect((await call("list_apis")).map((a: { slug: string }) => a.slug)).toEqual(["books"]);
  });

  test("does not ask for an api argument and cannot create APIs", async () => {
    const { client, names } = await connect(ALL_SCOPES, { pinnedApi: "books" });
    expect(await names()).not.toContain("create_api");
    for (const tool of (await client.listTools()).tools) {
      expect(Object.keys(tool.inputSchema.properties ?? {}), tool.name).not.toContain("api");
    }
  });

  test("refuses a token that was not granted that API", async () => {
    const response = await handleMcpRequest(
      new Request("http://fancy.test/api/mcp/secret", { method: "POST", body: "{}" }),
      { db, principal: { kind: "token", tokenId: 1, name: "t", scopes: new Set(ALL_SCOPES), apiIds: new Set([1]) } },
      "secret",
    ).catch((error) => error);
    expect(response).toMatchObject({ code: "not_found" });
  });
});

describe("failures", () => {
  test("explain caller mistakes but hide internal errors", async () => {
    const { call } = await connect(ALL_SCOPES);
    await expect(call("query_records", { api: "books", collection: "items", filters: [{ field: "yeer", value: 1 }] })).rejects.toThrow(
      /Unknown field "yeer"/,
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.$client.execute("DROP TABLE request_counts");
    await expect(call("list_apis")).rejects.toThrow(/^Something went wrong$/);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  test("only POST is served, since requests are stateless", async () => {
    const caller = { db, principal: ADMIN };
    for (const method of ["GET", "DELETE"]) {
      expect((await handleMcpRequest(new Request("http://fancy.test/api/mcp", { method }), caller)).status).toBe(405);
    }
  });
});
