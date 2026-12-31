# AGENTS.md

Guardrails for anyone (human or agent) changing Fancy. Why things are this way:
[`docs/superpowers/specs/2026-12-30-secure-core-design.md`](docs/superpowers/specs/2026-12-30-secure-core-design.md).

## Architecture
- This repo is the app: the API, the MCP server and their admin. The website lives elsewhere, and `/` opens the admin.
- **`packages/core`** holds all logic and knows nothing about Next.js. **`apps/web`** is a thin binding.
- **`apps/desktop`** is a Tauri shell that starts `apps/web` with its own Node.js and shows it in a window.
  It holds no logic of Fancy's own. Read [its README](apps/desktop/README.md) before changing it.
- `service/` is the only way to reach data on a caller's behalf. Every function takes a `Caller` and
  authorizes before it reads or writes. `store/` is plain SQL and trusts its arguments, so call it
  only from `service/`.
- `operations.ts` is the one table behind both the MCP tools and `POST /api/_manage/call/{tool}`.
  Add a capability there, not as a new route.
- Small, focused files. Tests first, next to the source (`*.test.ts`).

## Hard rules
- **`/api/{api}/…` is read-only.** Writes go through the service, over MCP or `/api/_manage`.
- **Scopes never imply one another**, and tokens can never create, list or revoke tokens.
- **An API a caller cannot reach looks exactly like one that does not exist.**
- **Every route handler is built by a wrapper in `apps/web/lib/routes.ts`**, and every admin page gets
  its database access from `requireAdminPage()`. `middleware.ts` sets the CSP and is not an auth check.
- **MCP accepts bearer tokens only**, never the admin session.
- **SQL:** field names and values are bound parameters. Never interpolate caller input.
- **Secrets** are stored hashed and shown once. Exports and the audit log never contain them, and the
  audit log never contains record contents.
- **Mutations write their audit entry in the same `batch`.** Do not use `client.transaction()`: it
  discards `:memory:` databases, which the tests use.
- **A change to an existing API starts its batch with `expectUnchanged(api, collection?)`** and runs
  through `commit()`. Access is checked before the batch, and the API may be replaced in between.
- **Errors:** throw `FancyError` for anything a caller may see. Everything else becomes a generic 500.
- **Limits** on caller input live in `limits.ts`.
- **Migrations** are append-only. Never edit one that has shipped.
- **Dependencies:** no native builds. Lockfile changes need a reason; see `pnpm-workspace.yaml`.

## Desktop app
- `FANCY_DESKTOP=1` is for the desktop app only. It drops `Secure` from the session cookie, so it must also
  keep answering only `127.0.0.1` and `localhost` on its own port.
- **The page gets no access to the app:** no Tauri commands, plugins or capabilities. The buttons on the
  shell's own page are links, handled in `navigation.rs`.
- The server gets only the environment variables listed in `server.rs`.
- Everything a build downloads is in `scripts/downloads.json`, with its checksum. Crates are at least two weeks old.
- The Mac app is signed by a person, from a build made on GitHub. `mac/sign.sh` runs nothing of that build.
- The port stays the same between starts. Agents are set up with it.

## Storage and queries
- `apis → collections → records(data JSON)`, in SQLite through `@libsql/client`: a local file
  (`DATABASE_PATH`) or a remote libsql server (`DATABASE_URL` + `DATABASE_AUTH_TOKEN`). One instance only.
- The list envelope is `{ data, meta: { total, limit, offset } }`. `limit` defaults to 25, at most 100.
- REST ignores unknown query parameters. The structured MCP query rejects unknown fields.
- `id` always means the record's own id. Reserved slugs: `_manage`, `mcp`, `openapi.json`.

## Next.js gotchas
- Management routes live in `app/api/%5Fmanage/…`, because Next treats a literal `_manage` as private.
- `params` resolves to `undefined` on routes with no dynamic segment.
- Every page renders per request, because its scripts need a fresh CSP nonce.
- Do not import `@libsql/client/web`: the standalone tracer drops it and the Docker image crash-loops.
- Browser code imports `@app/core` as types only, or by deep path, to keep the database driver out.

## Before you ship
- `pnpm test`, `pnpm typecheck` and `pnpm e2e` pass. `pnpm e2e` builds first and uses a temporary database.
- If the desktop app or what it shows changed: `cargo test` in `apps/desktop/src-tauri`
  (after `node scripts/prepare.mjs` in `apps/desktop`), and `pnpm desktop:e2e`.
- A deployment needs a persistent `/data` volume and HTTPS.
- License: **AGPL-3.0**.
