import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN, type Caller } from "@app/core";
import { isSignedIn, SESSION_COOKIE } from "./auth";
import { db } from "./db";

/** The only way an admin page gets database access, so a page cannot forget to check. */
export async function requireAdminPage(): Promise<Caller> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!(await isSignedIn(token))) redirect("/login");
  return { db: await db(), principal: ADMIN };
}
