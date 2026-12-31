import Papa from "papaparse";
import { invalid } from "../errors";
import { LIMITS } from "../limits";
import { assertColumnName } from "./columns";

/**
 * Gives every header a usable, unique name. A column called `id` becomes
 * `source_id`, because `id` always means the record's own identifier.
 */
function columnNames(headers: string[]): string[] {
  const used = new Set<string>();
  return headers.map((header, index) => {
    const trimmed = header.trim();
    const base = trimmed === "" ? `column_${index + 1}` : trimmed === "id" ? "source_id" : trimmed;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    assertColumnName(name);
    used.add(name);
    return name;
  });
}

function assertColumnCount(count: number): void {
  if (count > LIMITS.columns) throw invalid(`A table can have at most ${LIMITS.columns} columns`);
}

function assertRowCount(count: number): void {
  if (count === 0) throw invalid("Provide at least one row of data below the header");
  if (count > LIMITS.rowsPerImport) throw invalid(`An import can have at most ${LIMITS.rowsPerImport} rows`);
}

/** Parses pasted or uploaded text whose first line is a header. The delimiter is detected. */
export function parseTable(text: string): Record<string, string>[] {
  const { data, errors } = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    skipEmptyLines: true,
    delimitersToGuess: [",", "\t", ";", "|"],
    preview: LIMITS.rowsPerImport + 2,
  });
  const problem = errors.find((error) => error.type === "Quotes");
  if (problem) throw invalid(`Row ${problem.row ?? 0}: unclosed or misplaced quote`);

  const [header = [], ...body] = data;
  assertColumnCount(header.length);
  const names = columnNames(header);
  assertRowCount(body.length);

  return body.map((cells, index) => {
    if (cells.slice(names.length).some((cell) => cell.trim() !== "")) {
      throw invalid(`Row ${index + 1} has more cells than the header`);
    }
    return Object.fromEntries(names.map((name, column) => [name, (cells[column] ?? "").trim()]));
  });
}

/** Turns JSON objects into the same text rows a pasted table produces, so both are typed identically. */
export function normalizeRows(rows: unknown[]): Record<string, string>[] {
  assertRowCount(rows.length);
  return rows.map((row, index) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) throw invalid(`Row ${index + 1} must be an object`);
    const entries = Object.entries(row);
    assertColumnCount(entries.length);
    const names = columnNames(entries.map(([key]) => key));
    return Object.fromEntries(
      entries.map(([, value], column) => {
        if (typeof value === "object" && value !== null) {
          throw invalid(`Row ${index + 1}: ${names[column]} holds a nested value; use text, numbers, booleans or null`);
        }
        return [names[column], value === null ? "" : String(value)];
      }),
    );
  });
}
