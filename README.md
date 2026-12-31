# Fancy

**Paste data. Get a fancy API.**

Fancy turns a table you paste or a CSV you upload into a queryable REST API,
with filtering, sorting, pagination, search and an OpenAPI document. APIs are
private until you publish them. AI agents such as T3 Code can build and edit
them over [MCP](https://modelcontextprotocol.io) or HTTP, using tokens that
allow only what you choose. It runs on your own machine or server, on SQLite.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](LICENSE)
![Built with Next.js](https://img.shields.io/badge/Next.js-15-black)
![SQLite](https://img.shields.io/badge/SQLite-libsql-informational)
![pnpm workspaces](https://img.shields.io/badge/pnpm-workspaces-yellow)

Repo: [github.com/carmelosantana/fancy-api](https://github.com/carmelosantana/fancy-api)

---

## Screenshots

**Dashboard**
![Fancy admin dashboard listing APIs with their visibility and counts](docs/screenshots/dashboard-day.png)

**Create an API from a table**
![New API form previewing a pasted table and its column types](docs/screenshots/create-day.png)

**Give an agent scoped access**
![Access page choosing what a token can do and on which APIs](docs/screenshots/access-day.png)

**Try a query**
![Query playground showing a filtered request and its JSON response](docs/screenshots/playground-day.png)

## Install

### Desktop app

| Computer | Download |
|---|---|
| Mac with Apple silicon, macOS 13.5 or newer | [Fancy-mac-arm64.dmg](https://github.com/carmelosantana/fancy-api/releases/latest/download/Fancy-mac-arm64.dmg) |
| Ubuntu 22.04, Debian 12 or newer | [Fancy-linux-x64.deb](https://github.com/carmelosantana/fancy-api/releases/latest/download/Fancy-linux-x64.deb) |
| Other Linux from 2022 or newer | [Fancy-linux-x64.AppImage](https://github.com/carmelosantana/fancy-api/releases/latest/download/Fancy-linux-x64.AppImage) |

Open it and paste a table. There is no password, no terminal and no account. Your
APIs live in one file on your computer, and only this computer can reach them.

Closing the window keeps Fancy running in the tray, so your agents can still
connect. The address stays the same: `http://127.0.0.1:32629`, unless another
program already has it. New versions are not installed by themselves; the tray
menu has **Look for a new version**.

### Docker

```bash
cp .env.example .env    # then set ADMIN_PASSWORD, at least 12 characters
make up
```

Open [http://localhost:3000](http://localhost:3000) and sign in with that
password. There is no default password. Fancy listens on localhost only unless
you set `BIND_ADDRESS`.

The first start adds a public demo API:

```bash
curl http://localhost:3000/api/hello-tony/quotes/random
```

`make logs` follows the server, and `make down` stops it and keeps your data.

### Local development

```bash
make dev
```

This installs dependencies, adds the demo to `./data/app.db` and starts Next.js
on localhost. Unless you set `ADMIN_PASSWORD`, a password for that session is
printed in the terminal.

### On a server

See [Deploy on Dokploy / Coolify](#deploy-on-dokploy--coolify). To keep the data
on another machine, see [Remote database](#remote-database).

## Creating an API

Choose **New API** in the admin, then paste a table, upload a CSV or import a
spec. Fancy works out each column's type and shows you before storing anything.
Values that a number would corrupt, such as ZIP codes with a leading zero, stay
text. A column called `id` becomes `source_id`, because `id` is the record's own.

A spec is a portable copy of an API: its columns and records, but never its
tokens or visibility.

```yaml
slug: hello-tony
name: Hello Tony
collections:
  - slug: quotes
    name: Quotes
    schema:
      - { name: author, type: string }
      - { name: year, type: number }
    records:
      - { author: Winston Churchill, year: 1941 }
```

A column's `type` is `string`, `number`, `boolean` or `date`.

## Drive it from T3 Code or another agent

1. In the admin, open **Access** and create a token. Pick what it can do, which
   APIs it covers and when it expires.
2. Add an MCP server to your agent with the URL `http://localhost:3000/api/mcp`
   and the header `Authorization: Bearer <token>`. The page shows the right URL
   for your copy of Fancy, such as `http://127.0.0.1:32629/api/mcp` for the desktop app.

In T3 Code that is an MCP server entry with those two values. Other clients take:

```json
{
  "mcpServers": {
    "fancy": {
      "type": "http",
      "url": "http://localhost:3000/api/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

An agent only sees the tools its token allows:

| Scope | Tools |
|---|---|
| `records:read` | `list_apis`, `describe_api`, `query_records`, `get_record` |
| `records:write` | `insert_records`, `update_record`, `import_table` |
| `records:delete` | `delete_record`, and replacing a table's contents |
| `apis:write` | `create_api`, `update_api`, and adding collections or columns |
| `apis:publish` | `set_api_visibility` |
| `apis:delete` | `delete_api` |

Creating APIs needs a token that covers all APIs. To hold any token to a single
API, use `/api/mcp/{api}`.

**Over HTTP**, every tool is also a call with the same arguments:

```bash
curl http://localhost:3000/api/_manage/call/insert_records \
  -H "Authorization: Bearer $FANCY_TOKEN" -H "Content-Type: application/json" \
  -d '{"api": "books", "collection": "items", "records": [{"title": "Dune", "year": 1965}]}'
```

`GET /api/_manage/export/{api}?format=yaml` downloads a spec, and
`POST /api/_manage/import` loads one (`?overwrite=true` replaces an existing API).

## Security

- APIs start private. Reading one needs a token with `records:read`.
- Tokens are stored hashed, shown once, limited to chosen scopes and APIs, and
  can expire or be revoked. Only the signed-in admin can create them.
- Changes appear under **Access**, along with attempts by a token to go beyond its
  scopes. Record contents are never logged.
- Sign-in attempts are limited. Behind a reverse proxy, set
  `TRUSTED_PROXY_HOPS` so the limit applies per client.
- Anonymous reads of public APIs are not rate limited. Do that in your proxy.
- In the desktop app, "public" means that any program on your computer can read
  the API, and so can any website you visit, if it knows the address.
- While the desktop app is closed, another account on the same computer could
  answer at its address and collect the tokens your agents send. If you share the
  computer with someone you do not trust, keep Fancy running or stop the agents.

Upgrading from an earlier version? Back up your database, then read
[what changes](docs/superpowers/specs/2026-12-30-secure-core-design.md#upgrading).

## Query syntax

Every collection can be read at `/api/{api}/{collection}`, plus `/{id}` and
`/random`, with an OpenAPI document at `/api/{api}/openapi.json`. For a private
API, add `-H "Authorization: Bearer <token>"`.
Responses are shaped `{ data, meta: { total, limit, offset } }` (a single
object, no `meta`, for `/{id}` and `/random`).

| Syntax | Meaning |
|---|---|
| `field=value` | Equals |
| `field_gt=value` / `field_gte=value` | Greater than / or equal |
| `field_lt=value` / `field_lte=value` | Less than / or equal |
| `field_ne=value` | Not equal |
| `field_contains=value` | Substring match |
| `field_in=a,b,c` | In a set |
| `sort=field,-other` | Sort ascending by `field`, then descending by `other` |
| `limit=n` | Page size (default `25`, max `100`) |
| `offset=n` | Page offset |
| `q=text` | Free-text search across the collection's string columns |

Examples against the seeded `hello-tony` demo:

```bash
# List, filtered and sorted
curl "http://localhost:3000/api/hello-tony/quotes?topic=perseverance&sort=-year"

# Pagination
curl "http://localhost:3000/api/hello-tony/quotes?limit=5&offset=10"

# Free-text search
curl "http://localhost:3000/api/hello-tony/quotes?q=courage"

# One random record — handy for a "quote of the day" widget
curl "http://localhost:3000/api/hello-tony/quotes/random"

# A single record by id
curl "http://localhost:3000/api/hello-tony/quotes/1"

# OpenAPI document for the whole api
curl "http://localhost:3000/api/hello-tony/openapi.json"
```

## Self-hosting

- **Persistence** — the sqlite database lives at `DATABASE_PATH` inside the
  container (default `/data/app.db`), backed by the named `fancy-data`
  Docker volume. `make down` stops the stack without touching it; `make
  clean` deletes it (with a confirmation prompt).
- **Admin password** — set `ADMIN_PASSWORD`, at least 12 characters. Changing it
  signs everyone out.
- **Address** — `WEB_PORT` and `BIND_ADDRESS` choose where the app is published
  on the host. The default is `127.0.0.1:3000`.
- **Seeding** — `SEED_ON_START=1` (the default with Compose) seeds the `hello-tony` demo
  on every start; it's idempotent, so this is safe to leave on. Set it to
  `0` for a blank instance.

## Deploy on Dokploy / Coolify

Fancy is a single Docker container plus one sqlite file, which maps cleanly
onto either platform. Two supported paths:

### Option A — Dockerfile app (recommended)

Point the platform at this repo (or a fork) and let it build `Dockerfile`
directly — no compose file needed.

1. **App type**: "Dockerfile" / "Application from Git", build context = repo
   root, dockerfile path = `Dockerfile`.
2. **Port**: the container listens on `3000` — tell the platform to route to
   that port.
3. **Volume — required**: attach a persistent volume mounted at **`/data`**.
   The sqlite database lives at `/data/app.db`; without a persistent mount
   at that path, every redeploy starts from an empty database. This is the
   single most important setting for either platform.
4. **Environment**: set the variables from the table below.
5. **Domain**: add a domain and enable HTTPS (see the HTTPS note below).

### Option B — Docker Compose

Point the platform at `docker-compose.yml` and let it deploy the `web`
service as-is.

1. Set the same environment variables (below) on the `web` service.
2. Map your domain to service `web`, container port `3000`.
3. The `ports:` mapping publishes the app on localhost for local use. A PaaS
   proxy reaches the container over its internal network instead.

### Environment

| Variable | Required | Notes |
|---|---|---|
| `ADMIN_PASSWORD` | Yes | At least 12 characters. Without it nobody can sign in. |
| `TRUSTED_PROXY_HOPS` | Recommended | `1` behind Traefik, Caddy or nginx, so sign-in limits apply per client. Add one for each further proxy, such as Cloudflare. The proxy must set `X-Forwarded-Host` itself, and nothing else may reach Fancy's port directly. |
| `SEED_ON_START` | No | `1` adds the public `hello-tony` demo if it is missing. On in `docker-compose.yml`, off for a plain Dockerfile app. |
| `DATABASE_PATH` | No | Defaults to `/data/app.db`. Keep it inside the persistent volume. |

### HTTPS note

The session cookie is only sent over HTTPS (or to localhost), so sign-in does
not work over plain HTTP by IP address. Dokploy and Coolify set up HTTPS for you.

### Scaling note

Fancy's storage is a single sqlite file (via libsql), not a networked
database — run **one instance only**. Multiple replicas pointed at the same
`/data` volume will corrupt or race on writes.

## Remote database

Instead of a local file, Fancy can use a remote libsql server: a hosted one such
as Turso, or your own `sqld` from `docker-compose.sqld.yml`:

```bash
docker compose -f docker-compose.sqld.yml up -d
```

It starts with **no auth** and is reachable from its own machine only. Anyone who
can reach it can read and rewrite everything, so before opening it up, put it
behind a TLS reverse proxy and turn on JWT auth as described in that file.

| Variable | Notes |
|---|---|
| `DATABASE_URL` | Such as `libsql://your-host`, or `http://127.0.0.1:8899` for `sqld` on the same machine. Replaces `DATABASE_PATH`. |
| `DATABASE_AUTH_TOKEN` | That database's token. Leave unset without auth. |

To add the demo API to it, run `pnpm seed` with the same two variables.

## Architecture

- **`packages/core`** is the engine: parsing, storage, queries, tokens, the
  authorization service and the MCP server. It does not depend on Next.js.
- **`apps/web`** is the Next.js app: the admin, the read API, the management API
  and the MCP endpoint. `/` opens the admin. Fancy's website is not in this repo.
- **`apps/desktop`** is the desktop app: a small [Tauri](https://tauri.app) shell that
  runs `apps/web` with its own Node.js. See [its README](apps/desktop/README.md).

Data lives in SQLite, as a local file or on a remote libsql server. Run one
instance only.

## Development

| Target | Does |
|---|---|
| `make install` | `pnpm install` |
| `make dev` | Seed the local DB, then run `next dev` |
| `make build` | Production build (`next build`) |
| `make test` | Unit tests (Vitest) |
| `make e2e` | Build, then run the Playwright end-to-end suite |
| `make seed` | Populate the `hello-tony` demo against the local DB |
| `make typecheck` | Typecheck every workspace package |
| `make desktop` | Build the desktop app for this computer |
| `make desktop-e2e` | Build the desktop app and drive its real window |
| `make up` | Build (if needed) and start the Docker stack |
| `make down` | Stop the stack (keeps data) |
| `make logs` | Follow the web service's logs |
| `make restart` | Restart the web service |
| `make clean` | Stop the stack and delete the data volume (confirms first) |
| `make nuke` | `clean`, plus prune this project's build caches/images |

Run `make` (or `make help`) to print this from the terminal.

## Testing

`make test` runs the unit and route tests, and `make e2e` drives a production
build with a browser and a real MCP client against a temporary database.
`make desktop-e2e` does the same with the desktop app's own window.

## Contributing

Design constraints and the decisions behind them live in [AGENTS.md](AGENTS.md) —
read it before making changes.

## License

[AGPL-3.0](LICENSE). If you run a modified version of Fancy as a network
service, the AGPL requires you to make your modified source available to
users of that service.
