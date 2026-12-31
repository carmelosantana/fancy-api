import { LIMITS, runOperation } from "@app/core";
import { callerRoute, readJson } from "@/lib/routes";

/** Every MCP tool, as `POST /api/_manage/call/{tool}` with the same arguments in a JSON body. */
export const POST = callerRoute<{ operation: string }>(async (request, caller, { operation }) =>
  Response.json(await runOperation(caller, operation, await readJson(request, LIMITS.importBodyBytes))),
);
