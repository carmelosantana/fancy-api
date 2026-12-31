import { signOut } from "@/lib/auth";
import { assertSameOrigin } from "@/lib/requestOrigin";
import { openRoute, seeOther } from "@/lib/routes";

export const POST = openRoute(async (request) => {
  assertSameOrigin(request);
  return seeOther("/login", await signOut(request));
});
