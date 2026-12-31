import { listCollections, openApiDocument } from "@app/core";
import { preflight, publicRoute } from "@/lib/routes";

export const OPTIONS = preflight;
export const GET = publicRoute<{ api: string }>(async (_request, { db, api }) =>
  openApiDocument(api, await listCollections(db, api.id)),
);
