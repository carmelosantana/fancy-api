import { revokeToken } from "@app/core";
import { adminRoute } from "@/lib/routes";

export const DELETE = adminRoute<{ id: string }>(async (_request, caller, { id }) => {
  await revokeToken(caller, Number(id));
  return Response.json({ ok: true });
});
