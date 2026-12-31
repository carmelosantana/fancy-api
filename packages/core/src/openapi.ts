import type { ColumnSchema, ColumnType } from "./ingest/columns";
import { LIMITS } from "./limits";
import type { ApiRow, CollectionRow } from "./store/apis";

const TYPES: Record<ColumnType, object> = {
  string: { type: "string" },
  number: { type: "number" },
  boolean: { type: "boolean" },
  date: { type: "string", format: "date-time" },
};

const query = (name: string, schema: object, description?: string) => ({ name, in: "query", schema, ...(description ? { description } : {}) });

function filterParameters(column: ColumnSchema) {
  const ops = column.type === "string" ? ["ne", "contains", "in"] : ["ne", "gt", "gte", "lt", "lte", "in"];
  return [
    query(column.name, TYPES[column.type], `${column.name} equals`),
    ...ops.map((op) => query(`${column.name}_${op}`, op === "in" ? { type: "string" } : TYPES[column.type], `${column.name} ${op}`)),
  ];
}

const json = (description: string, properties: object) => ({
  description,
  content: { "application/json": { schema: { type: "object", properties } } },
});

/** Describes an API's read endpoints. The server URL is relative, so it never repeats a caller-supplied host. */
export function openApiDocument(api: ApiRow, collections: CollectionRow[]): object {
  const paths: Record<string, object> = {};
  for (const { slug, name, columns } of collections) {
    const record = {
      type: "object",
      properties: { id: { type: "integer" }, ...Object.fromEntries(columns.map((c) => [c.name, TYPES[c.type]])) },
    };
    const integer = { type: "integer" };
    paths[`/${slug}`] = {
      get: {
        summary: `List ${name}`,
        operationId: `list_${slug}`,
        parameters: [
          ...columns.flatMap(filterParameters),
          query("sort", { type: "string" }, "Comma-separated columns; prefix with - to reverse. `random` shuffles."),
          query("limit", { type: "integer", minimum: 1, maximum: LIMITS.pageSize, default: LIMITS.defaultPageSize }),
          query("offset", { type: "integer", minimum: 0, maximum: LIMITS.offset, default: 0 }),
          query("q", { type: "string", maxLength: LIMITS.searchLength }, "Search every text column"),
        ],
        responses: {
          "200": json("A page of records", {
            data: { type: "array", items: record },
            meta: { type: "object", properties: { total: integer, limit: integer, offset: integer } },
          }),
        },
      },
    };
    paths[`/${slug}/random`] = {
      get: {
        summary: `Get a random record from ${name}`,
        operationId: `random_${slug}`,
        responses: { "200": json("One record", { data: record }), "404": { description: "The collection is empty" } },
      },
    };
    paths[`/${slug}/{id}`] = {
      get: {
        summary: `Get one record from ${name}`,
        operationId: `get_${slug}`,
        parameters: [{ name: "id", in: "path", required: true, schema: integer }],
        responses: { "200": json("One record", { data: record }), "404": { description: "No such record" } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: api.name, ...(api.description ? { description: api.description } : {}), version: "1.0.0" },
    servers: [{ url: `/api/${api.slug}` }],
    ...(api.visibility === "private"
      ? { components: { securitySchemes: { token: { type: "http", scheme: "bearer" } } }, security: [{ token: [] }] }
      : {}),
    paths,
  };
}
