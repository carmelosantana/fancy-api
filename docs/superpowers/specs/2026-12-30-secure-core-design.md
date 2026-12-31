# Secure core: design review and rewrite

**Date:** 2026-12-30
**Status:** Implemented on `rewrite/secure-core`
**Goal:** Fancy should be safe to leave running and easy to drive from an agent such as T3 Code, with each agent given only the access it needs.

## Problems found in the previous version

| Problem | Effect | Now |
|---|---|---|
| The MCP route let client arguments replace the API in its URL, and MCP reads needed no token | Anyone could read any API, including ones protected by a read key | MCP always needs a token; the pinned API cannot be replaced |
| An API without a write token accepted writes from anyone | Imported and seeded APIs were writable by the public | Every write needs a scope |
| Admin pages were protected only by Next.js middleware | A middleware bypass exposed every API | Each page and route authenticates for itself |
| The admin password defaulted to `admin` (`change-me` in Docker) | Unconfigured instances were open | No default; sign-in stays off without 12 characters |
| Sign-in attempts were unlimited | Password guessing | Limited, refunded on success |
| Read keys were stored in plaintext, compared with `!==`, and accepted in the URL | Keys leaked through backups and logs | Hashed tokens, header only |
| Re-importing a spec deleted and recreated the API | Its keys vanished, silently making it public | Contents are replaced in place |
| A data column called `id` replaced the record's id | Agents could change the wrong record | `id` is reserved; the column becomes `source_id` |
| Appending a table overwrote the column types | Existing data stopped matching its schema | Types are kept; a misfit rejects the import |
| Export stopped at 10,000 records without saying so | Backups lost data | Exports everything |
| `request_log` grew by a row per request | Anyone could fill the disk | One counter per API per day |
| Request bodies and records had no size limits | Memory exhaustion | `limits.ts` |

## Decisions

| Topic | Decision | Reason |
|---|---|---|
| Visibility | APIs are private until published | Publishing should be deliberate |
| Access | Named tokens with scopes, chosen APIs, expiry and revocation | One all-or-nothing token per API could not express least privilege |
| Scopes | Six, none implying another | A token's list is exactly what it can do |
| Token management | Signed-in admin only | A token must not be able to widen its own access |
| Management over HTTP | One endpoint, `POST /api/_manage/call/{tool}`, generated from the MCP tool table | One place for validation and authorization, and few routes to secure |
| REST | `/api/{api}/…` stays read-only | Unchanged from v1 |
| Authorization | In `packages/core/src/service`, not in routes | MCP, HTTP and the admin UI cannot disagree |
| Unreachable APIs | Reported exactly like missing ones | Names can be sensitive |
| Sessions | Random token, stored hashed, 24 hours, ended by sign-out or a password change | Replaces signed cookies and `SESSION_SECRET`, which could not be revoked |
| CSRF | Cookie-authenticated changes need `Sec-Fetch-Site: same-origin`, or a matching `Origin` | Tokens are not ambient, so they are exempt |
| Audit | Written in the same transaction as the change; no record contents; newest 10,000 kept | Agents act unattended |
| Concurrency | A change starts by confirming, in its own transaction, that the API and columns it was checked against still exist | Otherwise a slow write could land in an API that replaced the authorized one |
| Scripts | Nonce-based CSP, no inline or third-party scripts | Stored data is untrusted |
| Dependencies | Removed `mcp-handler` (with redis), `canvas-confetti`, `drizzle-kit` and `sharp` | Unused or replaceable |
| Badges and confetti | Removed | A v1 non-goal that had crept in |
| Website | Removed; `/` opens the admin | It gets a home of its own, so this repo is only the app |
| Look | The website's colors, type and bow tie, by day and night | The admin and its website should read as one thing. Each column type has one color everywhere |
| Storage | One local SQLite file. Remote libsql servers and the way to run on Vercel are gone | A second way to store data doubled what had to be right, for nobody who asked. One file is easy to back up, move and open with other tools |

## Upgrading

Migrations run once at start, in one transaction. Back up the database first.

- APIs that anyone could read stay public. APIs with a read key become private.
- A write token keeps working at `/api/mcp/{api}`, with read, write and delete on that API.
- A read key keeps working as a `records:read` token, sent as `Authorization: Bearer`. The `x-api-key` header and `?key=` are gone.
- Two rare keys do not carry over: one containing spaces or non-ASCII characters, and one that was also another API's write token, which keeps only the write access. Each appears under **Access** as `token.dropped`.
- Old read keys are cleared from the tables, but traces can remain in unused parts of the database file and in backups.
- A data column called `id` becomes `source_id`, or `source_id_2` and so on if that is taken.
- The old version let agents store fields that were not in the schema. They are kept, but an export containing them is rejected on import until the schema lists them.
- A database on a libsql server (`DATABASE_URL`) has to be copied to a SQLite file first. Until then requests fail and the log says why. Starting on an empty file would look like lost data.
- `SESSION_SECRET` is no longer used. `ADMIN_PASSWORD` must be at least 12 characters.
- The old `request_log` table is summarized into daily counts and left in place, unused.
- MCP tools changed: `list_records` and `insert_record` are covered by `query_records` and `insert_records`, and arguments are named `api` instead of `apiSlug`.

## Known limits

- Rate limits are in memory. They fit the single-instance design and start over with the server.
- Without `TRUSTED_PROXY_HOPS`, all clients share one sign-in budget, so someone guessing can delay the admin's sign-in. Existing sessions are unaffected.
- Anonymous reads of public APIs are not rate limited. Use the reverse proxy for that.
- An export is built in memory, so a very large API needs enough of it. Records changed during an export may appear as they were before or after.
- One import takes at most 10 MB of input, 50,000 records and 32 MB of stored data, so a larger export cannot be loaded back in one piece.
- Refusals for a missing scope are logged. Failed sign-ins, invalid tokens and requests for APIs outside a grant are not, because anyone could use them to push real entries out of the log.
- Under heavy load, React occasionally reports hydration error 418 on an admin page that is still arriving, and draws that page again. The cause is unknown: the HTML is sent in the right order, and complete page loads did not reproduce it. It can fail the script policy browser test.
- A token that can write learns the collection's column names from validation errors.

## Independent review

Daybreak Blue (`gpt-6.1-sol`) reviewed the rewrite by reading the code. Every defect it confirmed is fixed and has a test:

| Severity | Finding | Fix |
|---|---|---|
| High | A write could land in an API deleted and recreated after authorization | `expectUnchanged` opens every such batch |
| Medium | Importing with `overwrite` told a limited token which names were taken | Same answer for hidden and missing APIs |
| Medium | A small import could expand to hundreds of megabytes | `ImportBudget` |
| Medium | Token and session changes could persist without an audit entry | One batch for both; sign-out is logged too |
| Medium | Upgrading a table with both `id` and `source_id` hid the original `id` | Moves to a free name |
| Low | A secret shared between a read key and a write token lost access silently | Logged as `token.dropped` |
| Low | Read keys with characters such as `.` or `+` were refused | Any visible ASCII is accepted |

While fixing these, a table with thousands of distinct column names was found to block the server for seconds. It is now refused while columns are being collected.

It then reviewed the desktop app:

| Severity | Finding | Answer |
|---|---|---|
| High | The Mac account that builds could run code as the one that signs | The build comes from GitHub, is signed by checksum with a script from GitHub, and is never run by the signer |
| Medium | While Fancy is closed, another account on the computer can answer at its address and collect tokens | Accepted and documented. Preventing it needs a certificate that every agent trusts |
| Low | Test commands were kept out of releases only by a check after the build | Such a release does not compile |
| Low | The buttons of the app's own page also worked from Fancy's pages | They count only while the server is not running |
