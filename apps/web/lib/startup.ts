import { randomBytes } from "node:crypto";
import { resolveAdminPassword } from "@app/core";
import { db } from "./db";

/** Runs once when the server starts: settles the admin password and migrates the database. */
export async function prepareServer(): Promise<void> {
  if (!process.env.ADMIN_PASSWORD && process.env.NODE_ENV !== "production") {
    process.env.ADMIN_PASSWORD = randomBytes(12).toString("base64url");
    console.log(`[fancy] ADMIN_PASSWORD is not set. Until this server stops, sign in with: ${process.env.ADMIN_PASSWORD}`);
  }
  const admin = resolveAdminPassword(process.env.ADMIN_PASSWORD);
  if (!admin.ok) console.error(`[fancy] Sign-in is disabled: ${admin.reason}`);

  await db().catch((error) => console.error("[fancy] The database is not ready; requests will retry", error));
}
