import { issueToken, LIMITS, listTokens } from "@app/core";
import { adminRoute, readJson } from "@/lib/routes";

export const GET = adminRoute(async (_request, caller) => Response.json({ tokens: await listTokens(caller) }));

export const POST = adminRoute(async (request, caller) =>
  Response.json(await issueToken(caller, await readJson(request, LIMITS.jsonBodyBytes)), { status: 201 }),
);
