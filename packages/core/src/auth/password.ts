import { createHash, timingSafeEqual } from "node:crypto";

export const MIN_PASSWORD_LENGTH = 12;

export type AdminPassword = { ok: true; password: string } | { ok: false; reason: string };

/** There is no default password: without a strong one configured, nobody can sign in. */
export function resolveAdminPassword(value: string | undefined): AdminPassword {
  if (!value) return { ok: false, reason: "ADMIN_PASSWORD is not set" };
  if (value.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, reason: `ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters` };
  }
  return { ok: true, password: value };
}

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

/** Compares fixed-width digests so timing reveals neither content nor length. */
export function passwordMatches(supplied: string, expected: string): boolean {
  return timingSafeEqual(digest(supplied), digest(expected));
}
