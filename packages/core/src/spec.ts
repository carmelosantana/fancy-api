import { parse, stringify } from "yaml";
import { z } from "zod";
import { invalid, invalidShape } from "./errors";
import { COLUMN_TYPES } from "./ingest/columns";

/** The portable file format. `config` in files from older versions is ignored. */
const specSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string().optional(),
  collections: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      schema: z.array(z.object({ name: z.string(), type: z.enum(COLUMN_TYPES) })),
      records: z.array(z.record(z.string(), z.unknown())),
    }),
  ),
});

export type ApiSpec = z.infer<typeof specSchema>;

export function serializeSpec(spec: ApiSpec, format: "yaml" | "json"): string {
  return format === "json" ? JSON.stringify(spec, null, 2) : stringify(spec);
}

/** Parses YAML or JSON (which is valid YAML) into a spec with the right shape. */
export function parseSpec(text: string): ApiSpec {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    throw invalid(`Not valid YAML or JSON: ${(error as Error).message.split("\n")[0]}`);
  }
  const result = specSchema.safeParse(document);
  if (!result.success) throw invalidShape(result.error);
  return result.data;
}
