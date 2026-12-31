import { parseQuery, runQuery } from "@app/core";
import { preflight, publicRoute, requireCollection } from "@/lib/routes";

export const OPTIONS = preflight;
export const GET = publicRoute<{ api: string; collection: string }>(async (request, { db, api, params }) => {
  const collection = await requireCollection(db, api, params.collection);
  const spec = parseQuery(new URL(request.url).searchParams, collection.columns);
  const { data, total } = await runQuery(db, collection.id, spec, collection.columns);
  return { data, meta: { total, limit: spec.limit, offset: spec.offset } };
});
