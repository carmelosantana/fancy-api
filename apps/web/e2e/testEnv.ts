import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A throwaway database per run, never the one in `data/`. The variable carries its path to Playwright's worker processes. */
process.env.FANCY_E2E_DB ??= join(mkdtempSync(join(tmpdir(), "fancy-e2e-")), "e2e.db");

export const E2E_DB_PATH = process.env.FANCY_E2E_DB;
export const E2E_PORT = 3411;
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;
export const E2E_ADMIN_PASSWORD = "e2e-admin-password";
