import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ADMIN, createApi, ensureSchema, getDb, issueToken, setVisibility, type Db } from "@app/core";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", () => ({ db: async () => state.db }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));

const PASSWORD = "correct horse battery";
const HOST = "fancy.test";
let db: Db;

beforeEach(async () => {
  vi.resetModules();
  delete (globalThis as Record<string, unknown>).__fancyLimiters;
  vi.stubEnv("ADMIN_PASSWORD", PASSWORD);
  vi.stubEnv("TRUSTED_PROXY_HOPS", "");
  db = getDb(":memory:");
  state.db = db;
  await ensureSchema(db);
  const admin = { db, principal: ADMIN };
  await createApi(admin, { slug: "open", name: "Open", table: "title,year\nDune,1965\n" });
  await setVisibility(admin, { api: "open", visibility: "public" });
  await createApi(admin, { slug: "closed", name: "Closed", table: "note\nhush\n" });
});

type Init = { method?: string; headers?: Record<string, string>; body?: unknown };

function request(path: string, { method = "GET", headers = {}, body }: Init = {}): Request {
  return new Request(`http://${HOST}${path}`, {
    method,
    headers: { host: HOST, ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

/** Next resolves `params` to undefined for routes without a dynamic segment. */
const none = { params: Promise.resolve(undefined as never) };
const context = <P,>(params: P) => ({ params: Promise.resolve(params) });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const issue = async (scopes: string[], apis: string[] | null = null) =>
  (await issueToken({ db, principal: ADMIN }, { name: "t", scopes, apis, expiresInDays: 1 })).token;

const list = async (api: string, init?: Init, query = "") =>
  (await import("./[api]/[collection]/route")).GET(request(`/api/${api}/items${query}`, init), context({ api, collection: "items" }));
const call = async (operation: string, init: Init) =>
  (await import("./%5Fmanage/call/[operation]/route")).POST(
    request(`/api/_manage/call/${operation}`, { method: "POST", ...init }),
    context({ operation }),
  );
const login = async (password: string, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) =>
  (await import("./%5Fmanage/login/route")).POST(
    request("/api/_manage/login", { method: "POST", headers, body: new URLSearchParams({ password }).toString() }),
    none,
  );
/** Where the browser is sent after submitting the sign-in form. */
const outcome = async (response: Response | Promise<Response>) => {
  const { status, headers } = await response;
  return status === 303 ? headers.get("location") : status;
};
const signIn = async () => {
  const cookie = (await login(PASSWORD)).headers.get("set-cookie")!;
  return { raw: cookie, header: { cookie: cookie.split(";")[0]!, "sec-fetch-site": "same-origin" } };
};

describe("REST reads", () => {
  test("a public API answers anyone, from any origin", async () => {
    const response = await list("open");
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toEqual({ data: [{ id: 1, title: "Dune", year: 1965 }], meta: { total: 1, limit: 25, offset: 0 } });
  });

  test("a private API and a missing API give anonymous callers the same answer", async () => {
    const [closed, missing] = [await list("closed"), await list("missing")];
    expect([closed.status, missing.status]).toEqual([401, 401]);
    expect(await closed.text()).toBe(await missing.text());
    expect(closed.headers.get("www-authenticate")).toBe("Bearer");
    expect(closed.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("a private API answers a granted token, uncached and without CORS", async () => {
    const response = await list("closed", { headers: bearer(await issue(["records:read"], ["closed"])) });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("tokens without the grant, without the scope, or invalid are refused", async () => {
    expect((await list("closed", { headers: bearer(await issue(["records:read"], ["open"])) })).status).toBe(404);
    expect((await list("closed", { headers: bearer(await issue(["records:write"])) })).status).toBe(403);
    expect((await list("open", { headers: bearer("fancy_wrong") })).status).toBe(401);
    expect((await list("closed", { headers: { authorization: "Basic abc" } })).status).toBe(401);
  });

  test("a key from an older version works whatever characters it uses", async () => {
    const key = "old.key+/=~!";
    await db.$client.execute({
      sql: "INSERT INTO access_tokens (name, token_hash, hint, scopes, created_at) VALUES ('old', ?, 'legacy', '[\"records:read\"]', 1)",
      args: [createHash("sha256").update(key).digest("hex")],
    });
    expect((await list("closed", { headers: bearer(key) })).status).toBe(200);
    expect((await list("closed", { headers: bearer(`${key} x`) })).status).toBe(401);
  });

  test("tokens in the URL are not accepted", async () => {
    expect((await list("closed", {}, `?key=${await issue(["records:read"])}`)).status).toBe(401);
  });

  test("the OpenAPI document follows the same rules and does not echo the Host header", async () => {
    const { GET } = await import("./[api]/openapi.json/route");
    const open = await GET(request("/api/open/openapi.json", { headers: { host: "evil.test" } }), context({ api: "open" }));
    const document = await open.json();
    expect(document.servers).toEqual([{ url: "/api/open" }]);
    expect(Object.keys(document.paths)).toEqual(["/items", "/items/random", "/items/{id}"]);
    expect((await GET(request("/api/closed/openapi.json"), context({ api: "closed" }))).status).toBe(401);
  });
});

describe("signing in", () => {
  test("sets a hardened cookie that works until sign-out", async () => {
    expect(await outcome(login(PASSWORD))).toBe("/admin");
    const { raw, header } = await signIn();
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=lax/i);
    expect((await call("list_apis", { headers: header, body: {} })).status).toBe(200);
    const { POST } = await import("./%5Fmanage/logout/route");
    expect(await outcome(POST(request("/api/_manage/logout", { method: "POST", headers: header }), none))).toBe("/login");
    expect((await call("list_apis", { headers: header, body: {} })).status).toBe(401);
  });

  test("fails closed when no strong password is configured", async () => {
    vi.stubEnv("ADMIN_PASSWORD", "admin");
    expect(await outcome(login("admin"))).toBe("/login?error=unavailable");
  });

  test("wrong passwords are refused and then rate limited, even if the last guess is right", async () => {
    for (let i = 0; i < 10; i++) expect(await outcome(login("wrong password here"))).toBe("/login?error=unauthorized");
    const blocked = await login(PASSWORD);
    expect(await outcome(blocked)).toBe("/login?error=rate_limited");
    expect(blocked.headers.get("set-cookie")).toBeNull();
  });

  test("successful sign-ins do not use up the budget for guesses", async () => {
    for (let i = 0; i < 15; i++) expect(await outcome(login(PASSWORD))).toBe("/admin");
  });

  test("a spoofed X-Forwarded-For does not reset the limit unless a proxy is trusted", async () => {
    const attempt = (ip: string) => login("wrong password here", { "sec-fetch-site": "same-origin", "x-forwarded-for": ip });
    for (let i = 0; i < 10; i++) await attempt(`10.0.0.${i}`);
    expect(await outcome(attempt("10.0.0.99"))).toBe("/login?error=rate_limited");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    expect(await outcome(attempt("spoofed, 10.0.0.99"))).toBe("/login?error=unauthorized");
  });

  test("oversized bodies are refused", async () => {
    expect(await outcome(login("x".repeat(5_000)))).toBe("/login?error=too_large");
  });
});

describe("cross-site requests", () => {
  test("a session cookie alone cannot change anything", async () => {
    const { header } = await signIn();
    const attempt = (headers: Record<string, string>) =>
      call("create_api", { headers: { cookie: header.cookie, ...headers }, body: { slug: `s${Math.random()}`.replace(".", ""), name: "x" } });
    expect((await attempt({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await attempt({ "sec-fetch-site": "same-site" })).status).toBe(403);
    expect((await attempt({ origin: "http://evil.test" })).status).toBe(403);
    expect((await attempt({ origin: "null" })).status).toBe(403);
    expect((await attempt({})).status).toBe(403);
    expect((await attempt({ origin: `http://${HOST}` })).status).toBe(200);
  });

  test("login itself cannot be triggered from another site", async () => {
    expect((await login(PASSWORD, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });
});

describe("management calls", () => {
  test("anonymous callers are refused before the body is read", async () => {
    expect((await call("list_apis", { body: "not json" })).status).toBe(401);
  });

  test("tokens are held to their scopes", async () => {
    const headers = bearer(await issue(["records:read"]));
    expect((await call("list_apis", { headers, body: {} })).status).toBe(200);
    expect((await call("delete_api", { headers, body: { api: "open", confirm: "open" } })).status).toBe(403);
    expect((await call("nope", { headers, body: {} })).status).toBe(404);
    expect((await call("list_apis", { headers, body: "{" })).status).toBe(400);
  });

  test("tokens cannot manage tokens, whatever their scopes", async () => {
    const { ALL_SCOPES } = await import("@app/core");
    const headers = bearer(await issue(ALL_SCOPES));
    const tokens = await import("./%5Fmanage/tokens/route");
    const one = await import("./%5Fmanage/tokens/[id]/route");
    const body = { name: "x", scopes: ["records:read"], apis: null, expiresInDays: 1 };
    expect((await tokens.GET(request("/api/_manage/tokens", { headers }), none)).status).toBe(403);
    expect((await tokens.POST(request("/api/_manage/tokens", { method: "POST", headers, body }), none)).status).toBe(403);
    expect((await one.DELETE(request("/api/_manage/tokens/1", { method: "DELETE", headers }), context({ id: "1" }))).status).toBe(403);
  });

  test("a busy token is slowed down without affecting others", async () => {
    const [busy, calm] = [bearer(await issue(["records:read"])), bearer(await issue(["records:read"]))];
    // The allowance refills with time, so a slow machine would otherwise never use it up.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const statuses = [];
    for (let i = 0; i < 125; i++) statuses.push((await list("open", { headers: busy })).status);
    expect(statuses.indexOf(429)).toBe(120);
    expect((await list("open", { headers: calm })).status).toBe(200);
    clock.mockRestore();
  });

  test("export and import need the matching scopes", async () => {
    const { GET } = await import("./%5Fmanage/export/[slug]/route");
    const { POST } = await import("./%5Fmanage/import/route");
    const reader = bearer(await issue(["records:read"]));
    const file = await GET(request("/api/_manage/export/open?format=json", { headers: reader }), context({ slug: "open" }));
    expect(file.headers.get("content-disposition")).toBe('attachment; filename="open.json"');
    const body = await file.text();
    const send = (query: string, headers: Record<string, string>) =>
      POST(request(`/api/_manage/import${query}`, { method: "POST", headers, body }), none);
    expect((await send("", reader)).status).toBe(403);
    const builder = bearer(await issue(["apis:write", "records:write", "records:delete"]));
    expect((await send("", builder)).status).toBe(409);
    expect((await send("?overwrite=true", builder)).status).toBe(200);
  });
});

describe("MCP endpoint", () => {
  const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
  };
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const post = async (extra: Record<string, string>) =>
    (await import("./mcp/route")).POST(request("/api/mcp", { method: "POST", headers: { ...headers, ...extra }, body: initialize }), none);

  test("requires a token, and never accepts the admin session", async () => {
    expect((await post({})).status).toBe(401);
    expect((await post((await signIn()).header)).status).toBe(401);
    const ok = await post(bearer(await issue(["records:read"])));
    expect(ok.status).toBe(200);
    expect((await ok.json()).result.serverInfo.name).toBe("fancy");
  });

  test("refuses browser requests from other origins", async () => {
    expect((await post({ ...bearer(await issue(["records:read"])), origin: "http://evil.test" })).status).toBe(403);
  });

  test("a per-API endpoint hides APIs the token cannot reach", async () => {
    const { POST } = await import("./mcp/[api]/route");
    const init = { method: "POST", headers: { ...headers, ...bearer(await issue(["records:read"], ["open"])) }, body: initialize };
    expect((await POST(request("/api/mcp/open", init), context({ api: "open" }))).status).toBe(200);
    expect((await POST(request("/api/mcp/closed", init), context({ api: "closed" }))).status).toBe(404);
  });
});

describe("internal errors", () => {
  test("are logged but not described to the caller", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.$client.execute("DROP TABLE records");
    const response = await list("open");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Something went wrong" });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

test("every route handler is built by a wrapper that authenticates and contains errors", () => {
  const files = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("route.ts"));
  expect(files.length).toBeGreaterThan(8);
  for (const file of files) {
    const source = readFileSync(join(__dirname, file), "utf8");
    const exported = [...source.matchAll(/^export (?:const|async function|function) (GET|POST|PUT|PATCH|DELETE|OPTIONS)\b(.*)$/gm)];
    expect(exported.length, file).toBeGreaterThan(0);
    for (const [, method, rest] of exported) {
      expect(rest, `${file} ${method}`).toMatch(method === "OPTIONS" ? /= preflight;/ : /= (adminRoute|callerRoute|publicRoute|mcpRoute|openRoute)(<.*>)?\(/);
    }
    if (/openRoute/.test(source)) expect(file).toMatch(/%5Fmanage\/(login|logout)\/route\.ts$/);
  }
});

describe("in the desktop app", () => {
  const own = "127.0.0.1:32629";
  const from = (host: string) => ({ "sec-fetch-site": "same-origin", host });

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("FANCY_DESKTOP", "1");
    vi.stubEnv("PORT", "32629");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test("the session cookie works without HTTPS, which app windows insist on for Secure cookies", async () => {
    const cookie = (await login(PASSWORD, from(own))).headers.get("set-cookie")!;
    expect(cookie).toMatch(/^fancy_session=/);
    expect(cookie).toContain("HttpOnly; SameSite=Lax");
    expect(cookie).not.toContain("Secure");
  });

  test("the session lasts as long as the app is likely to run", async () => {
    const cookie = (await login(PASSWORD, from(own))).headers.get("set-cookie")!.split(";")[0]!;
    vi.useFakeTimers({ now: Date.now() + 30 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    expect((await call("list_apis", { headers: { ...from(own), cookie }, body: {} })).status).toBe(200);
  });

  test("only its own address is answered, so no website can point a domain at it", async () => {
    expect((await list("open", { headers: { host: own } })).status).toBe(200);
    expect((await list("open", { headers: { host: "localhost:32629" } })).status).toBe(200);
    for (const host of ["evil.example:32629", "127.0.0.1:80", "127.0.0.1"]) {
      expect((await list("open", { headers: { host } })).status).toBe(403);
      expect((await login(PASSWORD, from(host))).status).toBe(403);
    }
  });
});
