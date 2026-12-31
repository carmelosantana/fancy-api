import { expect, test } from "vitest";
import { jsonTokens } from "./jsonTokens";

const DATA = { data: [{ id: 1, trail: 'Mount "B": 4, true', miles: -4.4e-7, open: true, note: null, tags: [] }], meta: {} };

test("the tokens are the indented JSON, unchanged", () => {
  expect(jsonTokens(DATA).map(({ text }) => text).join("")).toBe(JSON.stringify(DATA, null, 2));
});

test("each value has its type, and text that looks like JSON stays text", () => {
  const typed = jsonTokens(DATA).filter(({ type }) => type && type !== "key").map(({ text, type }) => [text, type]);
  expect(typed).toEqual([
    ["1", "number"],
    ['"Mount \\"B\\": 4, true"', "string"],
    ["-4.4e-7", "number"],
    ["true", "boolean"],
    ["null", "null"],
  ]);
  expect(jsonTokens(DATA).filter(({ type }) => type === "key").map(({ text }) => text)).toContain('"trail"');
});
