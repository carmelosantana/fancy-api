import { importApi, LIMITS, parseSpec } from "@app/core";
import { callerRoute, readText } from "@/lib/routes";

/** The body is a spec file exactly as exported. Replacing an existing API needs `?overwrite=true`. */
export const POST = callerRoute(async (request, caller) => {
  const overwrite = new URL(request.url).searchParams.get("overwrite") === "true";
  const spec = parseSpec(await readText(request, LIMITS.importBodyBytes));
  return Response.json(await importApi(caller, { spec, overwrite }));
});
