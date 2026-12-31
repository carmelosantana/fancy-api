import { FancyError } from "@app/core";
import { isDesktop } from "./desktop";

/** How many reverse proxies in front of Fancy append to X-Forwarded-For. 0 means the header is ignored. */
function trustedProxyHops(): number {
  const hops = Number(process.env.TRUSTED_PROXY_HOPS ?? 0);
  return Number.isInteger(hops) && hops > 0 ? hops : 0;
}

/**
 * Identifies a client for rate limiting. Only the entries added by trusted
 * proxies count; anything further left was written by the client. With no
 * trusted proxy every client shares one bucket.
 */
export function clientKey(request: Request): string {
  const hops = trustedProxyHops();
  if (hops === 0) return "everyone";
  const chain = (request.headers.get("x-forwarded-for") ?? "").split(",").map((part) => part.trim());
  return chain.at(-hops) || "unknown";
}

function originMatchesHost(request: Request, origin: string): boolean {
  const forwarded = trustedProxyHops() > 0 ? request.headers.get("x-forwarded-host") : null;
  const host = forwarded ?? request.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Blocks cross-site request forgery: a change made with a cookie must come from Fancy's own pages. */
export function assertSameOrigin(request: Request): void {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const allowed = site !== null ? site === "same-origin" : origin !== null && originMatchesHost(request, origin);
  if (!allowed) throw new FancyError("forbidden", "Cross-site request refused");
}

/** MCP clients are programs and send no Origin. A browser page on another site is refused. */
export function assertNotForeignOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (origin !== null && !originMatchesHost(request, origin)) {
    throw new FancyError("forbidden", "Cross-site request refused");
  }
}

/**
 * The desktop app answers only to its own loopback address. Otherwise a website
 * could point a domain at this computer and call Fancy as if it were its own server.
 */
export function assertOwnAddress(request: Request): void {
  if (!isDesktop()) return;
  const own = ["127.0.0.1", "localhost"].map((name) => `${name}:${process.env.PORT}`);
  if (!own.includes(request.headers.get("host") ?? "")) throw new FancyError("forbidden", "Unknown address");
}
