import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

/**
 * Opens a SQLite database: `file:` and a path, or `:memory:` in tests. Do not import
 * `@libsql/client/web`: the Next standalone tracer drops it, which crash-loops the Docker image.
 */
export function getDb(url: string) {
  return drizzle(createClient({ url }), { schema });
}

export type Db = ReturnType<typeof getDb>;
