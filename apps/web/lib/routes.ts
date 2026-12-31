import { after } from "next/server";
import {
  authorizeRead,
  countRequest,
  FancyError,
  getCollection,
  handleMcpRequest,
  type ApiRow,
  type Caller,
  type CollectionRow,
  type Db,
} from "@app/core";
import { bearerPrincipal, requestPrincipal } from "./auth";
import { db } from "./db";
import { assertNotForeignOrigin, assertOwnAddress } from "./requestOrigin";

/**
 * Every route handler is built by one of the wrappers here. Each decides who
 * the caller is before the handler runs, and turns errors into safe responses.
 */
type Handler<P> = (request: Request, context: { params: Promise<P> }) => Promise<Response>;

const PRIVATE = { "Cache-Control": "private, no-store" };
const CORS = { "Access-Control-Allow-Origin": "*" };

function errorResponse(error: unknown, headers: Record<string, string>): Response {
  if (!(error instanceof FancyError)) {
    console.error("[fancy] request failed", error);
    return Response.json({ error: "Something went wrong" }, { status: 500, headers });
  }
  return Response.json(
    { error: error.message },
    {
      status: error.status,
      headers: {
        ...headers,
        ...(error.code === "unauthorized" ? { "WWW-Authenticate": "Bearer" } : {}),
        ...(error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : {}),
      },
    },
  );
}

/** No caller is required. Only for signing in and out. */
export function openRoute<P>(handler: (request: Request, params: P) => Promise<Response>): Handler<P> {
  return async (request, { params }) => {
    try {
      assertOwnAddress(request);
      // Next resolves `params` to undefined on routes without a dynamic segment.
      const response = await handler(request, ((await params) ?? {}) as P);
      response.headers.set("Cache-Control", PRIVATE["Cache-Control"]);
      return response;
    } catch (error) {
      return errorResponse(error, PRIVATE);
    }
  };
}

/** A token or the admin session is required. The core service checks scopes and grants. */
export function callerRoute<P>(handler: (request: Request, caller: Caller, params: P) => Promise<Response>): Handler<P> {
  return openRoute(async (request, params) => {
    const principal = await requestPrincipal(request);
    if (!principal) throw new FancyError("unauthorized", "Sign in or send an access token");
    return handler(request, { db: await db(), principal }, params);
  });
}

/** Only the signed-in admin. Tokens are refused whatever their scopes. */
export function adminRoute<P>(handler: (request: Request, caller: Caller, params: P) => Promise<Response>): Handler<P> {
  return callerRoute((request, caller, params: P) => {
    if (caller.principal.kind !== "admin") throw new FancyError("forbidden", "Only the signed-in admin can do this");
    return handler(request, caller, params);
  });
}

/** MCP takes bearer tokens only, so a browser session can never drive it. */
export function mcpRoute<P extends { api?: string }>(): Handler<P> {
  return openRoute(async (request, { api }) => {
    assertNotForeignOrigin(request);
    const principal = await bearerPrincipal(request);
    if (!principal) throw new FancyError("unauthorized", "Send an access token");
    return handleMcpRequest(request, { db: await db(), principal }, api);
  });
}

/** Read-only REST. Public APIs answer anyone from any origin; private ones need `records:read`. */
export function publicRoute<P extends { api: string }>(
  handler: (request: Request, context: { db: Db; api: ApiRow; params: P }) => Promise<unknown>,
): Handler<P> {
  return async (request, context) => {
    let headers: Record<string, string> = PRIVATE;
    try {
      assertOwnAddress(request);
      const params = await context.params;
      const database = await db();
      const api = await authorizeRead(database, await requestPrincipal(request), params.api);
      if (api.visibility === "public") headers = CORS;
      // After the response, and never at its expense.
      after(() => countRequest(database, api.id).catch(() => {}));
      return Response.json(await handler(request, { db: database, api, params }), { headers });
    } catch (error) {
      return errorResponse(error, headers);
    }
  };
}

/** Browsers may read public APIs from anywhere, but not send credentials. */
export async function preflight(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    },
  });
}

export async function requireCollection(database: Db, api: ApiRow, slug: string): Promise<CollectionRow> {
  const collection = await getCollection(database, api.id, slug);
  if (!collection) throw new FancyError("not_found", "Collection not found");
  return collection;
}

/** Reads a body while enforcing its limit, whatever Content-Length claims. */
export async function readText(request: Request, maxBytes: number): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new FancyError("too_large", `The request body can be at most ${maxBytes} bytes`);
    }
    chunks.push(next.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** A plain form post is answered with a page to go to, so signing in needs no client-side script. */
export function seeOther(location: string, cookie?: string): Response {
  return new Response(null, { status: 303, headers: { Location: location, ...(cookie ? { "Set-Cookie": cookie } : {}) } });
}

export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  const text = await readText(request, maxBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new FancyError("invalid_input", "The request body must be JSON");
  }
}
