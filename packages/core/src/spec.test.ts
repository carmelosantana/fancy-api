import { describe, expect, test } from "vitest";
import { parseSpec, serializeSpec, type ApiSpec } from "./spec";

const spec: ApiSpec = {
  slug: "quotes",
  name: "Quotes",
  collections: [
    { slug: "items", name: "Items", schema: [{ name: "year", type: "number" }], records: [{ year: 1843 }, { year: null }] },
  ],
};

describe("spec files", () => {
  test("round-trip through YAML and JSON", () => {
    expect(parseSpec(serializeSpec(spec, "yaml"))).toEqual(spec);
    expect(parseSpec(serializeSpec(spec, "json"))).toEqual(spec);
  });

  test("drop `config`, where older files could carry a read key", () => {
    expect(parseSpec(JSON.stringify({ ...spec, config: { readKey: "secret" } }))).toEqual(spec);
  });

  test("reject malformed input with a short reason", () => {
    for (const text of ["a: b: c: - [", "plain text", "{}", "slug: foo"]) {
      expect(() => parseSpec(text)).toThrow(expect.objectContaining({ code: "invalid_input" }));
    }
    expect(() => parseSpec("slug: a\nname: 3\ncollections: []")).toThrow(/name/);
  });

  test("reject alias expansion bombs", () => {
    const bomb = ["a0: &a0 [x,x,x,x,x,x,x,x,x,x]"];
    for (let i = 1; i < 10; i++) bomb.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(",")}]`);
    expect(() => parseSpec(bomb.join("\n"))).toThrow(expect.objectContaining({ code: "invalid_input" }));
  });
});
