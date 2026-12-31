import { expect, test } from "vitest";
import { ADMIN } from "./auth/principal";
import { getDb } from "./db/client";
import { ensureSchema } from "./db/migrate";
import { seedHelloTony } from "./seed";
import { authorizeRead, queryRecords } from "./service";
import { countRequest, readRequestStats } from "./store/requests";

async function freshDb() {
  const db = getDb(":memory:");
  await ensureSchema(db);
  return db;
}

test("seeds a public demo once, and again only on request", async () => {
  const db = await freshDb();
  const quotes = () => queryRecords({ db, principal: ADMIN }, { api: "hello-tony", collection: "quotes", limit: 100 });

  expect(await seedHelloTony(db)).toBe(22);
  expect((await authorizeRead(db, null, "hello-tony")).name).toBe("Hello Tony");
  expect((await quotes()).data[0]).toMatchObject({ author: "Winston Churchill", year: 1941 });

  expect(await seedHelloTony(db)).toBe(0);
  expect(await seedHelloTony(db, { overwrite: true })).toBe(22);
  expect((await quotes()).total).toBe(22);
});

test("requests are counted per UTC day", async () => {
  const db = await freshDb();
  const noon = Date.UTC(2026, 0, 2, 12);
  for (const at of [noon, noon + 1, noon + 86_400_000]) await countRequest(db, 5, at);
  expect(await readRequestStats(db, 5)).toEqual({
    total: 3,
    byDay: [{ date: "2026-01-02", count: 2 }, { date: "2026-01-03", count: 1 }],
  });
});
