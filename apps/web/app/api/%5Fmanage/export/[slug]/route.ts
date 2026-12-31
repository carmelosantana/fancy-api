import { exportApi, serializeSpec } from "@app/core";
import { callerRoute } from "@/lib/routes";

export const GET = callerRoute<{ slug: string }>(async (request, caller, { slug }) => {
  const format = new URL(request.url).searchParams.get("format") === "json" ? "json" : "yaml";
  const spec = await exportApi(caller, { api: slug });
  return new Response(serializeSpec(spec, format), {
    headers: {
      "Content-Type": `application/${format}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="${spec.slug}.${format}"`,
    },
  });
});
