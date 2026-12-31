import { describe, expect, test } from "vitest";
import { mergeColumns, validateRecord, type ColumnSchema } from "./columns";
import { inferColumns } from "./infer";
import { normalizeRows, parseTable } from "./table";

describe("parseTable", () => {
  test("parses comma, tab and quoted input", () => {
    expect(parseTable("name,age\nAda,36\n")).toEqual([{ name: "Ada", age: "36" }]);
    expect(parseTable("name\tage\nAda\t36\n")).toEqual([{ name: "Ada", age: "36" }]);
    expect(parseTable('name,bio\nAda,"Countess, mathematician"\n')).toEqual([
      { name: "Ada", bio: "Countess, mathematician" },
    ]);
  });

  test("parses a single column", () => {
    expect(parseTable("name\nAda\nGrace")).toEqual([{ name: "Ada" }, { name: "Grace" }]);
  });

  test("fills short rows and rejects rows wider than the header", () => {
    expect(parseTable("a,b\n1\n")).toEqual([{ a: "1", b: "" }]);
    expect(parseTable("a,b\n1,2,,\n")).toEqual([{ a: "1", b: "2" }]);
    expect(() => parseTable("a,b\n1,2,3\n")).toThrow(/row 1/i);
  });

  test("renames blank, repeated and reserved headers", () => {
    expect(parseTable("id,name,name,\n9,a,b,c\n")).toEqual([
      { source_id: "9", name: "a", name_2: "b", column_4: "c" },
    ]);
  });

  test("rejects unsafe headers and unterminated quotes", () => {
    expect(() => parseTable("__proto__,a\n1,2\n")).toThrow(/__proto__/);
    expect(() => parseTable('a"b,c\n1,2\n')).toThrow(/column/i);
    expect(() => parseTable('a,b\n"1,2\n')).toThrow(/quote/i);
  });

  test("requires at least one data row", () => {
    expect(() => parseTable("a,b\n")).toThrow(/at least one row/i);
  });
});

describe("normalizeRows", () => {
  test("turns JSON scalars into cells", () => {
    expect(normalizeRows([{ id: 4, n: 1.5, ok: true, none: null }])).toEqual([
      { source_id: "4", n: "1.5", ok: "true", none: "" },
    ]);
  });

  test("rejects nested values rather than storing [object Object]", () => {
    expect(() => normalizeRows([{ a: { b: 1 } }])).toThrow(/nested/i);
    expect(() => normalizeRows(["x"])).toThrow(/object/i);
  });
});

describe("mergeColumns", () => {
  const existing: ColumnSchema[] = [{ name: "year", type: "number" }, { name: "title", type: "string" }];

  test("keeps existing columns and appends new ones", () => {
    expect(mergeColumns(existing, [{ name: "year", type: "string" }, { name: "isbn", type: "string" }])).toEqual([
      ...existing,
      { name: "isbn", type: "string" },
    ]);
  });
});

describe("validateRecord", () => {
  const columns: ColumnSchema[] = [
    { name: "title", type: "string" },
    { name: "year", type: "number" },
    { name: "read", type: "boolean" },
    { name: "on", type: "date" },
  ];

  test("fills missing fields with null", () => {
    expect(validateRecord({ title: "Dune", year: 1965 }, columns)).toEqual({ title: "Dune", year: 1965, read: null, on: null });
  });

  test("a partial update only carries the given fields", () => {
    expect(validateRecord({ year: 1966 }, columns, { partial: true })).toEqual({ year: 1966 });
    expect(() => validateRecord({}, columns, { partial: true })).toThrow(/at least one/i);
  });

  test("rejects unknown fields, the record id, wrong types and oversized text", () => {
    for (const bad of [
      { titel: "x" },
      { id: 5 },
      { year: "1965" },
      { year: Number.NaN },
      { read: "yes" },
      { on: "tomorrow" },
      { title: { nested: true } },
      { title: "x".repeat(20_001) },
      JSON.parse('{"__proto__": "x"}'),
    ]) {
      expect(() => validateRecord(bad, columns), JSON.stringify(bad).slice(0, 40)).toThrow();
    }
  });
});

test("a table with far too many columns is refused quickly", { timeout: 2_000 }, () => {
  const rows = Array.from({ length: 20_000 }, (_, i) => ({ [`c${i}`]: "1" }));
  expect(() => inferColumns(rows)).toThrow(/at most 100 columns/);
  expect(() => normalizeRows([Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`c${i}`, 1]))])).toThrow(/at most 100 columns/);
});
