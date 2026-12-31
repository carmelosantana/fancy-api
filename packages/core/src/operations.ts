import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Scope } from "./auth/scopes";
import { FancyError, invalidShape } from "./errors";
import { LIMITS } from "./limits";
import { OPS } from "./query/params";
import * as fancy from "./service";
import type { Caller } from "./service";

/**
 * Everything a program can do with Fancy. MCP tools and the HTTP call endpoint
 * are both generated from this one table.
 */
export interface Operation {
  name: string;
  /** Used to offer only what a token can do. The service enforces it regardless. */
  scope: Scope;
  description: string;
  input: z.ZodRawShape;
  annotations: ToolAnnotations;
  run: (caller: Caller, args: never) => Promise<unknown>;
}

function operation<Shape extends z.ZodRawShape>(definition: {
  name: string;
  scope: Scope;
  description: string;
  input: Shape;
  annotations: ToolAnnotations;
  run: (caller: Caller, args: z.infer<z.ZodObject<Shape>>) => Promise<unknown>;
}): Operation {
  return definition;
}

const READ: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const ADD: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const CHANGE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const api = z.string().describe("API slug");
const collection = z.string().describe("Collection slug");
const id = z.number().int().positive().describe("Record id");
const fields = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));
const table = z.string().describe("CSV, TSV or pasted table text. The first line is the header.");
const rows = z.array(fields).max(LIMITS.rowsPerImport).describe("Rows as JSON objects, instead of table text");

export const OPERATIONS: Operation[] = [
  operation({
    name: "list_apis",
    scope: "records:read",
    description: "List the APIs this token can reach, with their collections, columns, record counts and traffic.",
    input: {},
    annotations: READ,
    run: (caller) => fancy.listApis(caller),
  }),
  operation({
    name: "describe_api",
    scope: "records:read",
    description: "Show one API: visibility, collections, column names and types, record counts and traffic.",
    input: { api },
    annotations: READ,
    run: (caller, args) => fancy.describeApi(caller, args),
  }),
  operation({
    name: "query_records",
    scope: "records:read",
    description: "Filter, sort, search and page through a collection. Unknown field names are an error.",
    input: {
      api,
      collection,
      filters: z
        .array(
          z.object({
            field: z.string(),
            op: z.enum(OPS).default("eq"),
            value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number(), z.boolean()]))]),
          }),
        )
        .max(LIMITS.filters)
        .optional()
        .describe("All filters must match. `in` takes an array."),
      sort: z.array(z.object({ field: z.string(), direction: z.enum(["asc", "desc"]).default("asc") })).max(5).optional(),
      search: z.string().max(LIMITS.searchLength).optional().describe("Text to find in any text column"),
      limit: z.number().int().min(1).max(LIMITS.pageSize).optional().describe(`Default ${LIMITS.defaultPageSize}`),
      offset: z.number().int().min(0).max(LIMITS.offset).optional(),
    },
    annotations: READ,
    run: (caller, args) => fancy.queryRecords(caller, args),
  }),
  operation({
    name: "get_record",
    scope: "records:read",
    description: "Read one record by id.",
    input: { api, collection, id },
    annotations: READ,
    run: (caller, args) => fancy.getRecord(caller, args),
  }),
  operation({
    name: "insert_records",
    scope: "records:write",
    description: "Add records whose fields match the collection's columns. All are added or none. Returns the new ids.",
    input: { api, collection, records: z.array(fields).min(1).max(LIMITS.recordsPerInsert) },
    annotations: ADD,
    run: (caller, args) => fancy.insertRecords(caller, args),
  }),
  operation({
    name: "update_record",
    scope: "records:write",
    description: "Change the given fields of one record and leave the rest as they are.",
    input: { api, collection, id, fields },
    annotations: CHANGE,
    run: (caller, args) => fancy.updateRecord(caller, args),
  }),
  operation({
    name: "import_table",
    scope: "records:write",
    description:
      "Load a table into a collection. New collections or columns also need apis:write; mode `replace` deletes the current records first and also needs records:delete.",
    input: { api, collection: collection.optional(), table: table.optional(), rows: rows.optional(), mode: z.enum(["append", "replace"]).optional() },
    annotations: { ...ADD, destructiveHint: true },
    run: (caller, args) => fancy.importTable(caller, args),
  }),
  operation({
    name: "delete_record",
    scope: "records:delete",
    description: "Permanently delete one record.",
    input: { api, collection, id },
    annotations: CHANGE,
    run: (caller, args) => fancy.deleteRecord(caller, args),
  }),
  operation({
    name: "create_api",
    scope: "apis:write",
    description: "Create a private API, optionally with a first collection of data (which also needs records:write).",
    input: {
      slug: z.string().describe("Lowercase letters, digits and hyphens"),
      name: z.string(),
      description: z.string().optional(),
      collection: collection.optional(),
      table: table.optional(),
      rows: rows.optional(),
    },
    annotations: ADD,
    run: (caller, args) => fancy.createApi(caller, args),
  }),
  operation({
    name: "update_api",
    scope: "apis:write",
    description: "Change an API's name or description.",
    input: { api, name: z.string().optional(), description: z.string().nullable().optional() },
    annotations: CHANGE,
    run: (caller, args) => fancy.updateApi(caller, args),
  }),
  operation({
    name: "set_api_visibility",
    scope: "apis:publish",
    description: "Make an API public (anyone can read every record, without a token) or private. Confirm with the user before publishing.",
    input: { api, visibility: z.enum(["private", "public"]) },
    annotations: CHANGE,
    run: (caller, args) => fancy.setVisibility(caller, args),
  }),
  operation({
    name: "delete_api",
    scope: "apis:delete",
    description: "Permanently delete an API and all of its records. Repeat the slug in `confirm`.",
    input: { api, confirm: z.string() },
    annotations: CHANGE,
    run: (caller, args) => fancy.deleteApi(caller, args),
  }),
];

/** Validates untyped input and runs the named operation. Unknown properties are rejected, not ignored. */
export async function runOperation(caller: Caller, name: string, input: unknown): Promise<unknown> {
  const found = OPERATIONS.find((candidate) => candidate.name === name);
  if (!found) throw new FancyError("not_found", "Unknown operation");
  const parsed = z.strictObject(found.input).safeParse(input);
  if (!parsed.success) throw invalidShape(parsed.error);
  return found.run(caller, parsed.data as never);
}
