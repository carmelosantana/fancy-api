import { createHash, randomBytes } from "node:crypto";

const PREFIX = "fancy_";

/** 256 bits of randomness. The prefix lets secret scanners recognize a leaked token. */
export function generateToken(): string {
  return PREFIX + randomBytes(32).toString("base64url");
}

/** What an `Authorization: Bearer` header may carry: visible ASCII, which covers keys from older versions too. */
export const isBearerToken = (token: string) => /^[\x21-\x7e]{1,512}$/.test(token);

/** Tokens are high-entropy, so a plain digest is safe at rest and can be looked up by index. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A few leading characters, enough to tell tokens apart without weakening them. */
export function tokenHint(token: string): string {
  return token.startsWith(PREFIX) ? `${token.slice(0, PREFIX.length + 4)}…` : "legacy";
}
