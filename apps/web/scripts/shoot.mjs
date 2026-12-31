#!/usr/bin/env node
/**
 * Retakes the product screenshots in docs/screenshots/ from a running, freshly
 * seeded instance:
 *
 *   ADMIN_PASSWORD=… BASE_URL=http://127.0.0.1:3000 node apps/web/scripts/shoot.mjs
 */
import { chromium } from "@playwright/test";
import { fileURLToPath } from "node:url";

const { ADMIN_PASSWORD, BASE_URL = "http://127.0.0.1:3000" } = process.env;
if (!ADMIN_PASSWORD) throw new Error("Set ADMIN_PASSWORD");

const SAMPLES = [
  ["Trail conditions", "trail\tmiles\topen\tchecked\nBreakneck Ridge\t3.2\tyes\t2026-12-27\nMount Beacon\t4.4\tyes\t2026-12-28\nStorm King\t2.5\tno\t2026-12-28"],
  ["Farm stands", "stand,town,zip,open_from,cash_only\nMaple Lane,Newburgh,12550,2026-05-01,yes\nOrchard Hill,Cornwall,12518,2026-06-15,no"],
  ["Ferry times", "from,to,leaves,minutes,runs_on_sunday\nNewburgh,Beacon,06:45,10,no\nBeacon,Newburgh,07:00,10,no\nNewburgh,Beacon,07:15,10,no"],
  ["Tool library", "tool,copies,out,due\nPost hole digger,2,1,2027-01-04\nTile saw,1,0,\nOrbital sander,4,2,2027-01-09"],
  ["Reading list", "title,author,year,finished\nThe Dispossessed,Ursula K. Le Guin,1974,yes\nPiranesi,Susanna Clarke,2020,no"],
];

const shots = fileURLToPath(new URL("../../../docs/screenshots/", import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ baseURL: BASE_URL, viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
const open = async (path) => {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
};
/** Saves the page by day and by night. */
const shoot = async (name, height = 860, width = 1280) => {
  for (const [part, colorScheme] of [["day", "light"], ["night", "dark"]]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.screenshot({ path: `${shots}${name}-${part}.png`, clip: { x: 0, y: 0, width, height } });
  }
};
const fillForm = async ([name, table]) => {
  await open("/admin/new");
  await page.getByTestId("api-name-input").fill(name);
  await page.getByTestId("table-paste-textarea").fill(table);
  await page.getByTestId("table-preview").waitFor();
};

try {
  await open("/login");
  await page.getByLabel(/admin password/i).fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL(/\/admin$/);

  for (const sample of SAMPLES.toReversed()) {
    await fillForm(sample);
    if (sample === SAMPLES[0]) await shoot("create");
    await page.getByTestId("create-api-submit").click();
    await page.waitForURL(/\/admin\/apis\//);
  }

  await open("/admin");
  await shoot("dashboard", 640);
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot("dashboard-phone", 650, 390);
  await page.setViewportSize({ width: 1280, height: 860 });

  await open("/admin/access?api=trail-conditions");
  await page.getByLabel("Name", { exact: true }).fill("T3 Code");
  await page.getByRole("button", { name: "Edit records" }).click();
  await shoot("access");

  await open("/admin/apis/hello-tony");
  const playground = page.getByTestId("query-playground-section");
  await playground.getByRole("button", { name: "Add filter" }).click();
  await playground.getByPlaceholder("value").fill("Maya Angelou");
  await playground.getByTestId("filter-playground-send").click();
  await playground.getByText("HTTP 200").waitFor();
  await playground.evaluate((section) => scrollTo(0, section.getBoundingClientRect().top + scrollY - 24));
  await shoot("playground");
} finally {
  await browser.close();
}
