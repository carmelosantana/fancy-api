/** Everything a token can be allowed to do. Scopes never imply one another. */
export const SCOPES = {
  "records:read": "See APIs and schemas, and read records",
  "records:write": "Insert and update records",
  "records:delete": "Delete records",
  "apis:write": "Create APIs and collections, and change names and columns",
  "apis:publish": "Make a private API public, or a public one private",
  "apis:delete": "Delete whole APIs",
} as const;

export type Scope = keyof typeof SCOPES;

export const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

export function isScope(value: unknown): value is Scope {
  return typeof value === "string" && Object.hasOwn(SCOPES, value);
}
