import { beforeAll, describe, expect, test } from "vitest";
import { getDb, type Db } from "../db/client";
import { ensureSchema } from "../db/migrate";
import { apis, collections, records } from "../db/schema";
import type { ColumnSchema } from "../ingest/columns";
import { buildQuery, parseQuery } from "./params";
import { runQuery, getById, randomRecord } from "./build";

const COLLECTION_ID = 1;

const schema: ColumnSchema[] = [
  { name: "author", type: "string" },
  { name: "text", type: "string" },
  { name: "year", type: "number" },
];

const quotes = [
  { author: "Ada Lovelace", text: "The Analytical Engine has no pretensions", year: 1843 },
  { author: "Ada Lovelace", text: "That brain of mine is more than merely mortal", year: 1841 },
  { author: "Alan Turing", text: "Sometimes it is the people no one imagines anything of", year: 1950 },
  { author: "Alan Turing", text: "We can only see a short distance ahead", year: 1950 },
  { author: "Grace Hopper", text: "A ship in port is safe", year: 1980 },
  {
    author: "Grace Hopper",
    text: "The most dangerous phrase in the language is we have always done it this way",
    year: 1976,
  },
];

let db: Db;
let ids: number[] = [];

beforeAll(async () => {
  db = getDb(":memory:");
  await ensureSchema(db);

  const now = Date.now();

  const api = await db.insert(apis).values({
    slug: "quotes-api",
    name: "Quotes API",
    createdAt: now,
    updatedAt: now,
  });
  const apiId = Number(api.lastInsertRowid);

  const collection = await db.insert(collections).values({
    apiId,
    slug: "quotes",
    name: "Quotes",
    schema: JSON.stringify(schema),
    createdAt: now,
    updatedAt: now,
  });
  expect(Number(collection.lastInsertRowid)).toBe(COLLECTION_ID);

  ids = [];
  for (const [i, quote] of quotes.entries()) {
    const result = await db.insert(records).values({
      collectionId: COLLECTION_ID,
      data: JSON.stringify(quote),
      seq: i,
      createdAt: now,
      updatedAt: now,
    });
    ids.push(Number(result.lastInsertRowid));
  }
});

describe("parseQuery + runQuery", () => {
  test("eq filter matches by exact field value", async () => {
    const spec = parseQuery(new URLSearchParams("author=Ada+Lovelace"), schema);
    const { data, total } = await runQuery(db, COLLECTION_ID, spec, schema);
    expect(total).toBe(2);
    expect(data.every((r) => r.author === "Ada Lovelace")).toBe(true);
  });

  test("gt filter coerces numeric threshold", async () => {
    const spec = parseQuery(new URLSearchParams("year_gt=1900"), schema);
    const { data, total } = await runQuery(db, COLLECTION_ID, spec, schema);
    expect(total).toBe(4);
    expect(data.every((r) => (r.year as number) > 1900)).toBe(true);
  });

  test("contains filter matches substring", async () => {
    const spec = parseQuery(new URLSearchParams("text_contains=dangerous"), schema);
    const { data, total } = await runQuery(db, COLLECTION_ID, spec, schema);
    expect(total).toBe(1);
    expect(data[0]?.author).toBe("Grace Hopper");
  });

  test("sort=-year orders descending", async () => {
    const spec = parseQuery(new URLSearchParams("sort=-year"), schema);
    const { data } = await runQuery(db, COLLECTION_ID, spec, schema);
    const years = data.map((r) => r.year as number);
    const sorted = [...years].sort((a, b) => b - a);
    expect(years).toEqual(sorted);
    expect(years[0]).toBe(1980);
  });

  test("limit/offset paginate a deterministic sort", async () => {
    const spec = parseQuery(new URLSearchParams("sort=author&limit=2&offset=2"), schema);
    const { data, total } = await runQuery(db, COLLECTION_ID, spec, schema);
    expect(total).toBe(6);
    expect(data).toHaveLength(2);
    expect(data.every((r) => r.author === "Alan Turing")).toBe(true);
  });

  test("default limit is 25 and max is capped at 100", () => {
    expect(parseQuery(new URLSearchParams(""), schema).limit).toBe(25);
    expect(parseQuery(new URLSearchParams("limit=500"), schema).limit).toBe(100);
  });

  test("sort=random sets the random flag and does not add a field sort", () => {
    const spec = parseQuery(new URLSearchParams("sort=random"), schema);
    expect(spec.random).toBe(true);
    expect(spec.sort).toHaveLength(0);
  });

  test("sort=-random is also recognised as random", () => {
    expect(parseQuery(new URLSearchParams("sort=-random"), schema).random).toBe(true);
  });

  test("sort=random,-year keeps the field sort but random takes precedence", () => {
    const spec = parseQuery(new URLSearchParams("sort=random,-year"), schema);
    expect(spec.random).toBe(true);
    expect(spec.sort).toEqual([{ field: "year", dir: "desc" }]);
  });

  test("sort=random returns the full set without dropping rows", async () => {
    const spec = parseQuery(new URLSearchParams("sort=random&limit=100"), schema);
    const { data, total } = await runQuery(db, COLLECTION_ID, spec, schema);
    expect(total).toBe(6);
    expect(data).toHaveLength(6);
    expect(new Set(data.map((r) => r.text))).toEqual(new Set(quotes.map((q) => q.text)));
  });

  test("sort=random&limit=1 returns exactly one record", async () => {
    const spec = parseQuery(new URLSearchParams("sort=random&limit=1"), schema);
    const { data } = await runQuery(db, COLLECTION_ID, spec, schema);
    expect(data).toHaveLength(1);
    expect(quotes.map((q) => q.text)).toContain(data[0]?.text);
  });

  test("q free-text search matches across string columns", async () => {
    const spec = parseQuery(new URLSearchParams("q=Analytical"), schema);
    const { data, total } = await runQuery(db, COLLECTION_ID, spec, schema);
    expect(total).toBe(1);
    expect(data[0]?.author).toBe("Ada Lovelace");
  });

  test("unknown fields are ignored", () => {
    const spec = parseQuery(new URLSearchParams("bogus=xyz"), schema);
    expect(spec.filters).toHaveLength(0);
  });
});

describe("getById / randomRecord", () => {
  test("getById returns the matching record with injected id", async () => {
    const targetId = ids[0] as number;
    const record = await getById(db, COLLECTION_ID, targetId);
    expect(record).not.toBeNull();
    expect(record?.id).toBe(targetId);
    expect(record?.author).toBe("Ada Lovelace");
  });

  test("getById returns null for a missing id", async () => {
    const record = await getById(db, COLLECTION_ID, 999999);
    expect(record).toBeNull();
  });

  test("randomRecord returns one of the seeded records", async () => {
    const record = await randomRecord(db, COLLECTION_ID);
    expect(record).not.toBeNull();
    expect(ids).toContain(record?.id);
  });
});

describe("query hardening", () => {
  beforeAll(async () => {
    for (const id of [77, 78]) {
      await db.insert(collections).values({ id, apiId: 1, slug: `odd-${id}`, name: "Odd", schema: "[]", createdAt: 1, updatedAt: 1 });
    }
  });

  const search = (qs: string) => runQuery(db, COLLECTION_ID, parseQuery(new URLSearchParams(qs), schema), schema);

  test("treats % and _ as literal characters", async () => {
    expect((await search("text_contains=%25")).total).toBe(0);
    expect((await search("author_contains=Ada_Lovelace")).total).toBe(0);
    expect((await search("q=%25")).total).toBe(0);
  });

  test("rejects a value that cannot be compared with its column", () => {
    expect(() => parseQuery(new URLSearchParams("year_lt=soon"), schema)).toThrow(/year/);
  });

  test("bounds filters, in-lists, search text and offsets", () => {
    const parse = (qs: string) => () => parseQuery(new URLSearchParams(qs), schema);
    expect(parse(Array.from({ length: 21 }, (_, i) => `year_ne=${i}`).join("&"))).toThrow(/filters/);
    expect(parse(`year_in=${Array.from({ length: 101 }, (_, i) => i).join(",")}`)).toThrow(/values/);
    expect(parse(`q=${"x".repeat(201)}`)).toThrow(/characters/);
    expect(parse("offset=99999999")).toThrow(/offset/i);
  });

  test("a column whose name ends in an operator suffix can still be matched", () => {
    const spec = parseQuery(new URLSearchParams("price_gt=5"), [{ name: "price_gt", type: "number" }]);
    expect(spec.filters).toEqual([{ field: "price_gt", op: "eq", value: 5 }]);
  });

  test("reads columns whose names contain JSON path syntax", async () => {
    const odd: ColumnSchema[] = [{ name: "a.b[0]", type: "string" }];
    const inserted = await db.insert(records).values({
      collectionId: 77, data: JSON.stringify({ "a.b[0]": "hit" }), seq: 0, createdAt: 1, updatedAt: 1,
    });
    const spec = buildQuery({ filters: [{ field: "a.b[0]", op: "eq", value: "hit" }] }, odd);
    expect((await runQuery(db, 77, spec, odd)).data).toEqual([{ id: Number(inserted.lastInsertRowid), "a.b[0]": "hit" }]);
  });

  test("a stored `id` field cannot impersonate the record id", async () => {
    const inserted = await db.insert(records).values({
      collectionId: 78, data: JSON.stringify({ id: 1, name: "x" }), seq: 0, createdAt: 1, updatedAt: 1,
    });
    const id = Number(inserted.lastInsertRowid);
    expect(await getById(db, 78, id)).toEqual({ id, source_id: 1, name: "x" });
  });

  test("structured queries reject unknown fields instead of returning everything", () => {
    expect(() => buildQuery({ filters: [{ field: "auther", op: "eq", value: "x" }] }, schema)).toThrow(/auther/);
    expect(() => buildQuery({ sort: [{ field: "nope" }] }, schema)).toThrow(/nope/);
    expect(buildQuery({ limit: 5000 }, schema).limit).toBe(100);
  });
});
