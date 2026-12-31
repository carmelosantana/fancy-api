import { ensureDbDir, ensureSchema, getDb, resolveDbConfig, type Db } from "@app/core";

/** Next bundles each route separately; `globalThis` is what they share, so there is one connection per process. */
const shared = globalThis as typeof globalThis & { __fancyDb?: Promise<Db> };

async function open(): Promise<Db> {
  const { url, authToken } = resolveDbConfig();
  ensureDbDir(url);
  const connection = getDb(url, authToken);
  await ensureSchema(connection);
  return connection;
}

/** The migrated database connection. A failed start is retried by the next request. */
export function db(): Promise<Db> {
  shared.__fancyDb ??= open().catch((error) => {
    shared.__fancyDb = undefined;
    throw error;
  });
  return shared.__fancyDb;
}
