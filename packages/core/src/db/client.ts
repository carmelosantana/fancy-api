import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

/**
 * Open a libsql client + drizzle instance for either storage mode:
 *
 *  - **Local file** (`file:` / `:memory:`) — the default; native libsql.
 *  - **Remote** (`libsql://`, `http(s)://`, `ws(s)://`) — a self-hosted `sqld`
 *    or Turso database, authenticated with `authToken`. The libsql client
 *    speaks the remote hrana protocol (no native binding involved on the
 *    query path), so this works on hosts without a persistent disk.
 *
 * The one `@libsql/client` handles both — verified against a live `sqld` over
 * HTTP — so there's no URL-scheme branching and, importantly, no
 * `@libsql/client/web` subpath (whose file the Next standalone tracer drops,
 * which crash-loops the Docker image). `authToken` is ignored for file URLs.
 * Nothing downstream (query builder, repo, MCP, ingest) knows which mode is active.
 */
export function getDb(url?: string, authToken?: string) {
  const dbUrl = url ?? "file:./data/app.db";
  const client = createClient({
    url: dbUrl === ":memory:" ? ":memory:" : dbUrl,
    ...(authToken ? { authToken } : {}),
  });
  return drizzle(client, { schema });
}

export type Db = ReturnType<typeof getDb>;
