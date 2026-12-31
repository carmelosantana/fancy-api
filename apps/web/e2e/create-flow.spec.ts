import { expect, test } from "@playwright/test";
import { open, signIn } from "./helpers";

test("paste a table, get a private API, publish it, delete it", async ({ page, request }) => {
  await signIn(page);
  await open(page, "/admin/new");
  const slug = `e2e-books-${Date.now()}`;
  await page.getByTestId("api-name-input").fill("E2E Books");
  await page.getByTestId("api-slug-input").fill(slug);
  await page.getByTestId("table-paste-textarea").fill("title\tauthor\tyear\nDune\tFrank Herbert\t1965\nEmma\tJane Austen\t1815");
  await expect(page.getByTestId("table-preview")).toContainText("year number");
  await page.getByTestId("create-api-submit").click();

  await expect(page).toHaveURL(new RegExp(`/admin/apis/${slug}$`));
  await expect(page.getByTestId("endpoint-list")).toContainText(`/api/${slug}/items`);
  await expect(page.getByRole("cell", { name: "Frank Herbert" })).toBeVisible();
  expect((await request.get(`/api/${slug}/items`)).status()).toBe(401);

  await page.getByRole("button", { name: "Make public" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Make public" }).click();
  await expect(page.getByText("Anyone with the address can read every record.")).toBeVisible();
  const response = await request.get(`/api/${slug}/items?sort=year`);
  expect((await response.json()).data.map((r: { title: string }) => r.title)).toEqual(["Emma", "Dune"]);

  await page.getByRole("button", { name: "Delete API" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete permanently" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByTestId(`api-card-${slug}`)).toHaveCount(0);
});

test("a malformed table is explained before anything is sent", async ({ page }) => {
  await signIn(page);
  await open(page, "/admin/new");
  await page.getByTestId("api-name-input").fill("Broken");
  await page.getByTestId("table-paste-textarea").fill("a,b\n1,2,3");
  await expect(page.locator("form").getByRole("alert")).toContainText("Row 1 has more cells than the header");
  await expect(page.getByTestId("create-api-submit")).toBeDisabled();
});
