import {
  ADMIN,
  authenticateToken,
  createSession,
  deleteSession,
  FancyError,
  isBearerToken,
  passwordMatches,
  RateLimiter,
  resolveAdminPassword,
  SESSION_TTL_MS,
  verifySession,
  type Principal,
} from "@app/core";
import { db } from "./db";
import { isDesktop } from "./desktop";
import { assertSameOrigin, clientKey } from "./requestOrigin";

/** App windows drop Secure cookies on a loopback address, so the desktop app does without. Nothing leaves the computer there. */
const secure = process.env.NODE_ENV === "production" && !isDesktop();

/** The desktop app has a new password at each start, which ends its sessions, and nobody to ask for it in between. */
const sessionTtlMs = () => (isDesktop() ? 365 * SESSION_TTL_MS : SESSION_TTL_MS);

/** The `__Host-` prefix makes browsers insist on Secure, this exact host, and path `/`. */
export const SESSION_COOKIE = secure ? "__Host-fancy_session" : "fancy_session";

const cookie = (value: string, maxAgeSeconds: number) =>
  `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;

/** Shared across Next's separately bundled routes, so one budget covers them all. */
const shared = globalThis as typeof globalThis & { __fancyLimiters?: { signIn: RateLimiter; token: RateLimiter } };
const limiters = () =>
  (shared.__fancyLimiters ??= {
    signIn: new RateLimiter({ burst: 10, refillMs: 60_000 }),
    token: new RateLimiter({ burst: 120, refillMs: 100 }),
  });

function spend(limiter: RateLimiter, key: string): void {
  const result = limiter.take(key);
  if (!result.ok) throw new FancyError("rate_limited", "Too many requests; try again shortly", result.retryAfterSeconds);
}

/** Resolves an `Authorization: Bearer` header. Null when absent; an invalid token is an error, never anonymous. */
export async function bearerPrincipal(request: Request): Promise<Principal | null> {
  const header = request.headers.get("authorization");
  if (header === null) return null;
  const token = /^Bearer +(\S+)$/i.exec(header)?.[1];
  const principal = token && isBearerToken(token) ? await authenticateToken(await db(), token) : null;
  if (principal?.kind !== "token") {
    throw new FancyError("unauthorized", "The access token is invalid, expired or revoked");
  }
  spend(limiters().token, String(principal.tokenId));
  return principal;
}

export async function isSignedIn(token: string | undefined): Promise<boolean> {
  const admin = resolveAdminPassword(process.env.ADMIN_PASSWORD);
  return Boolean(token) && admin.ok && verifySession(await db(), token!, admin.password);
}

function sessionToken(request: Request): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, value] = part.trim().split("=", 2);
    if (name === SESSION_COOKIE) return value;
  }
  return undefined;
}

/** The caller behind a request, by token or admin session, or null if it carries neither. */
export async function requestPrincipal(request: Request): Promise<Principal | null> {
  const bearer = await bearerPrincipal(request);
  if (bearer) return bearer;
  if (!(await isSignedIn(sessionToken(request)))) return null;
  if (request.method !== "GET" && request.method !== "HEAD") assertSameOrigin(request);
  return ADMIN;
}

/** Checks the password and returns the session cookie to set. */
export async function signIn(request: Request, password: string): Promise<string> {
  const admin = resolveAdminPassword(process.env.ADMIN_PASSWORD);
  if (!admin.ok) throw new FancyError("unavailable", `Sign-in is disabled: ${admin.reason}`);
  // Spend before checking, so parallel guesses cannot slip past, and only guesses stay spent.
  const client = clientKey(request);
  spend(limiters().signIn, client);
  if (!passwordMatches(password, admin.password)) throw new FancyError("unauthorized", "Wrong password");
  limiters().signIn.refund(client);
  const { token } = await createSession(await db(), admin.password, sessionTtlMs());
  return cookie(token, sessionTtlMs() / 1000);
}

/** Ends the session on the server and returns the cookie that clears it. */
export async function signOut(request: Request): Promise<string> {
  const token = sessionToken(request);
  const admin = resolveAdminPassword(process.env.ADMIN_PASSWORD);
  if (token && admin.ok) await deleteSession(await db(), token, admin.password);
  return cookie("", 0);
}
