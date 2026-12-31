import { FancyError } from "../errors";
import type { Scope } from "./scopes";

/** Who is making a call. The admin is the signed-in person; tokens are programs. */
export type Principal =
  | { kind: "admin" }
  | {
      kind: "token";
      tokenId: number;
      name: string;
      scopes: ReadonlySet<Scope>;
      /** null grants every API, including ones created later. */
      apiIds: ReadonlySet<number> | null;
    };

export const ADMIN: Principal = { kind: "admin" };

export function hasScope(principal: Principal, scope: Scope): boolean {
  return principal.kind === "admin" || principal.scopes.has(scope);
}

export function requireScope(principal: Principal, scope: Scope): void {
  if (!hasScope(principal, scope)) {
    throw new FancyError("forbidden", `This token does not have the ${scope} scope`);
  }
}

export function canAccessApi(principal: Principal, apiId: number): boolean {
  return principal.kind === "admin" || principal.apiIds === null || principal.apiIds.has(apiId);
}

/** True when the caller may act on APIs that do not exist yet. */
export function coversAllApis(principal: Principal): boolean {
  return principal.kind === "admin" || principal.apiIds === null;
}

/** The same caller limited to one API. An API it could not reach stays unreachable. */
export function restrictTo(principal: Principal, apiId: number): Principal {
  if (principal.kind === "admin") return principal;
  return { ...principal, apiIds: new Set(canAccessApi(principal, apiId) ? [apiId] : []) };
}
