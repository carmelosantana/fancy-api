export interface JsonToken {
  text: string;
  type?: "key" | "string" | "number" | "boolean" | "null";
}

/** A string with the colon that makes it a key, a word, or a number. Everything between is punctuation. */
const TOKEN = /("(?:[^"\\]|\\.)*")(?=(:)?)|(true|false)|(null)|(-?\d[\d.eE+-]*)/g;

/** Indented JSON in pieces, so that each value can be colored by its type. */
export function jsonTokens(data: unknown): JsonToken[] {
  const json = JSON.stringify(data, null, 2);
  const tokens: JsonToken[] = [];
  let at = 0;
  for (const match of json.matchAll(TOKEN)) {
    const [text, string, colon, boolean, nothing] = match;
    if (match.index > at) tokens.push({ text: json.slice(at, match.index) });
    tokens.push({ text, type: string ? (colon ? "key" : "string") : boolean ? "boolean" : nothing ? "null" : "number" });
    at = match.index + text.length;
  }
  tokens.push({ text: json.slice(at) });
  return tokens;
}
