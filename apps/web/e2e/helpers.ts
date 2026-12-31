import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { E2E_ADMIN_PASSWORD } from "./testEnv";

/** Signs in through the real form. */
export async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/admin password/i).fill(E2E_ADMIN_PASSWORD);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

/** Opens a page and waits until its scripts are running, so typed text is not lost to hydration. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

/** Issues a token as the signed-in admin. */
export async function issueToken(page: Page, scopes: string[], apis: string[] | null): Promise<string> {
  const token = await page.evaluate(
    async (body) => {
      const response = await fetch("/api/_manage/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return ((await response.json()) as { token: string }).token;
    },
    { name: "e2e", scopes, apis, expiresInDays: 1 },
  );
  expect(token).toMatch(/^fancy_/);
  return token;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export const callAs = (request: APIRequestContext, token: string, operation: string, data: object) =>
  request.post(`/api/_manage/call/${operation}`, { headers: bearer(token), data });
