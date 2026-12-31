import { FancyError, randomRecord } from "@app/core";
import { preflight, publicRoute, requireCollection } from "@/lib/routes";

export const OPTIONS = preflight;
export const GET = publicRoute<{ api: string; collection: string }>(async (_request, { db, api, params }) => {
  const data = await randomRecord(db, (await requireCollection(db, api, params.collection)).id);
  if (!data) throw new FancyError("not_found", "The collection is empty");
  return { data };
});
