import { invalid } from "./errors";
import { LIMITS } from "./limits";

/** Names that would collide with `/api/_manage`, `/api/mcp` and `/api/{api}/openapi.json`. */
const RESERVED = new Set(["_manage", "mcp", "openapi.json"]);

const FORMAT = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export function assertSlug(slug: string, label: string): void {
  if (RESERVED.has(slug)) throw invalid(`${label} "${slug}" is reserved`);
  if (slug.length > LIMITS.slugLength || !FORMAT.test(slug)) {
    throw invalid(
      `${label} must be 1 to ${LIMITS.slugLength} lowercase letters, digits or hyphens, and start and end with a letter or digit`,
    );
  }
}

export function titleFromSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");
}
