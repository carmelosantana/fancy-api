import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "@playwright/test";
import { bearer, callAs, issueToken, signIn } from "./helpers";
import { E2E_BASE_URL } from "./testEnv";

async function connect(token: string, path = "/api/mcp") {
  const client = new Client({ name: "e2e", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(path, E2E_BASE_URL), { requestInit: { headers: bearer(token) } }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]!.text;
    return result.isError ? { error: text } : JSON.parse(text);
  };
  return { client, call };
}

test("an agent can build and fill an API over MCP, within its scopes", async ({ page, request }) => {
  await signIn(page);
  const slug = `mcp-${Date.now()}`;
  const builder = await connect(await issueToken(page, ["records:read", "records:write", "apis:write"], null));
  expect(await builder.call("create_api", { slug, name: "From MCP", table: "city,people\nOslo,709000\n" })).toMatchObject({ inserted: 1 });
  await builder.call("insert_records", { api: slug, collection: "items", records: [{ city: "Bergen", people: 289000 }] });
  const page1 = await builder.call("query_records", { api: slug, collection: "items", sort: [{ field: "people" }] });
  expect(page1.data.map((r: { city: string }) => r.city)).toEqual(["Bergen", "Oslo"]);

  // Publishing was not granted, so the tool is absent and the API stays private.
  expect((await builder.client.listTools()).tools.map((t) => t.name)).not.toContain("set_api_visibility");
  expect((await request.get(`/api/${slug}/items`)).status()).toBe(401);
});

test("a per-API endpoint stays on its API", async ({ page }) => {
  await signIn(page);
  const token = await issueToken(page, ["records:read"], null);
  const { call } = await connect(token, "/api/mcp/hello-tony");
  expect((await call("list_apis")).map((api: { slug: string }) => api.slug)).toEqual(["hello-tony"]);
});

test("HTTP calls follow the same scopes as MCP", async ({ page, request }) => {
  await signIn(page);
  const token = await issueToken(page, ["records:read"], ["hello-tony"]);
  expect((await callAs(request, token, "describe_api", { api: "hello-tony" })).status()).toBe(200);
  expect((await callAs(request, token, "delete_api", { api: "hello-tony", confirm: "hello-tony" })).status()).toBe(403);
  expect((await request.post("/api/_manage/call/list_apis", { data: {} })).status()).toBe(401);
  expect((await request.get("/api/_manage/tokens", { headers: bearer(token) })).status()).toBe(403);
});
