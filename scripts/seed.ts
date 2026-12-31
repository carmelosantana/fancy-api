/**
 * Adds the public `hello-tony` demo API to the database the web app uses.
 *
 *   pnpm seed                     # does nothing if the demo is already there
 *   SEED_OVERWRITE=1 pnpm seed    # restores the demo's original quotes
 *
 * The database is chosen exactly as the app chooses it: see `resolveDbConfig()`.
 */
import { ensureDbDir, ensureSchema, getDb, resolveDbConfig, seedHelloTony } from "@app/core";

async function main() {
  const { url, authToken } = resolveDbConfig();
  ensureDbDir(url);
  const db = getDb(url, authToken);
  await ensureSchema(db);
  const quotes = await seedHelloTony(db, { overwrite: process.env.SEED_OVERWRITE === "1" });
  console.log(quotes === 0 ? "[seed] hello-tony is already there" : `[seed] added hello-tony with ${quotes} quotes`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("[seed] failed:", error);
    process.exit(1);
  });
