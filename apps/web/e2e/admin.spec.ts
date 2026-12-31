import { expect, test } from "@playwright/test";
import { bearer, open, signIn } from "./helpers";

test("the address opens the app: there is no website here", async ({ request }) => {
  const root = await request.get("/", { maxRedirects: 0 });
  expect(root.status()).toBe(307);
  expect(root.headers().location).toBe("/admin");
  expect((await request.get("/shots/dashboard.png")).status()).toBe(404);
});

test("admin pages and their data need a session", async ({ page, request }) => {
  for (const path of ["/admin", "/admin/new", "/admin/access", "/admin/apis/hello-tony"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login$/);
  }
  // The internal header that once let a request skip Next.js middleware must gain nothing.
  const skipped = await request.get("/admin", {
    headers: { "x-middleware-subrequest": "middleware:middleware:middleware:middleware:middleware" },
    maxRedirects: 0,
  });
  expect(await skipped.text()).not.toContain("Hello Tony");
});

test("pages run under a strict script policy without violations", async ({ page }) => {
  const problems: string[] = [];
  const report = (problem: string) => problems.push(`${new URL(page.url()).pathname}: ${problem}`);
  page.on("console", (message) => {
    if (/content security policy|hydrat/i.test(message.text())) report(message.text());
  });
  page.on("pageerror", (error) => report(error.message));

  const response = await page.goto("/login");
  const policy = response!.headers()["content-security-policy"]!;
  expect(policy).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(policy).not.toMatch(/script-src[^;]*unsafe/);

  await signIn(page);
  for (const path of ["/admin", "/admin/new", "/admin/access", "/admin/apis/hello-tony"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(problems).toEqual([]);
});

test("signing out ends the session on the server", async ({ page, context }) => {
  await signIn(page);
  const cookies = await context.cookies();
  expect(cookies).toHaveLength(1);
  expect(cookies[0]).toMatchObject({ name: "__Host-fancy_session", httpOnly: true, secure: true, sameSite: "Lax" });
  await page.getByRole("button", { name: /sign out/i }).click();
  await expect(page).toHaveURL(/\/login$/);

  await context.addCookies(cookies);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login$/);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("sign-in works, and a wrong password is explained without appearing in the URL", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel(/admin password/i).fill("not the password");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByRole("alert")).toHaveText("Wrong password.");
    expect(page.url()).not.toContain("not");
    await signIn(page);
  });
});

test("the dashboard shows each API with its visibility", async ({ page }) => {
  await signIn(page);
  const card = page.getByTestId("api-card-hello-tony");
  await expect(card).toContainText("Public");
  await expect(card.getByTestId("records-count")).toHaveText("22");
});

test("create a token in the browser, use it, then revoke it", async ({ page, request }) => {
  await signIn(page);
  await open(page, "/admin/access?api=hello-tony");
  await page.getByLabel("Name", { exact: true }).fill("Browser made");
  await expect(page.getByLabel("Hello Tony")).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /records:read/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /records:write/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Create token" }).click();

  const token = (await page.getByTestId("new-token").locator("code").first().textContent())!.trim();
  expect(token).toMatch(/^fancy_/);
  expect((await request.get("/api/hello-tony/quotes", { headers: bearer(token) })).status()).toBe(200);

  await page.reload();
  await expect(page.locator("body")).not.toContainText(token);
  const row = page.getByTestId("token-list").getByRole("listitem").filter({ hasText: "Browser made" });
  await row.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("button", { name: "Revoke token" }).click();
  await expect(row).toContainText("Revoked");
  expect((await request.get("/api/hello-tony/quotes", { headers: bearer(token) })).status()).toBe(401);
  await expect(page.getByTestId("activity-log")).toContainText("token.revoke");
});
