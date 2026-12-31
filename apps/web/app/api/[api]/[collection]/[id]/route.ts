import { FancyError, getById } from "@app/core";
import { preflight, publicRoute, requireCollection } from "@/lib/routes";

export const OPTIONS = preflight;
export const GET = publicRoute<{ api: string; collection: string; id: string }>(async (_request, { db, api, params }) => {
  const collection = await requireCollection(db, api, params.collection);
  const data = /^\d{1,15}$/.test(params.id) ? await getById(db, collection.id, Number(params.id)) : null;
  if (!data) throw new FancyError("not_found", "Record not found");
  return { data };
});
