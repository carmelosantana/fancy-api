import { ensureSchema, getDb, seedHelloTony } from "@app/core";
import { E2E_DB_PATH } from "./testEnv";

/** Adds the demo API to the run's own database. The server may be migrating it at the same moment. */
export default async function globalSetup() {
  const db = getDb(`file:${E2E_DB_PATH}`);
  await ensureSchema(db);
  await seedHelloTony(db, { overwrite: true });
}
