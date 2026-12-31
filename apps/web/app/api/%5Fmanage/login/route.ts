import { FancyError, LIMITS } from "@app/core";
import { signIn } from "@/lib/auth";
import { assertSameOrigin } from "@/lib/requestOrigin";
import { openRoute, readText, seeOther } from "@/lib/routes";

export const POST = openRoute(async (request) => {
  assertSameOrigin(request);
  try {
    const form = new URLSearchParams(await readText(request, LIMITS.loginBodyBytes));
    return seeOther("/admin", await signIn(request, form.get("password") ?? ""));
  } catch (error) {
    if (error instanceof FancyError) return seeOther(`/login?error=${error.code}`);
    throw error;
  }
});
