import type { Db } from "../db/client";

export interface RequestStats {
  total: number;
  /** Days with traffic, as YYYY-MM-DD in UTC, oldest first. */
  byDay: { date: string; count: number }[];
}

/** One counter per API per day: enough for the dashboard, and bounded however much traffic arrives. */
export async function countRequest(db: Db, apiId: number, now = Date.now()): Promise<void> {
  await db.$client.execute({
    sql: `INSERT INTO request_counts (api_id, day, count) VALUES (?, ?, 1)
      ON CONFLICT (api_id, day) DO UPDATE SET count = count + 1`,
    args: [apiId, new Date(now).toISOString().slice(0, 10)],
  });
}

export async function readRequestStats(db: Db, apiId: number): Promise<RequestStats> {
  const { rows } = await db.$client.execute({
    sql: "SELECT day, count FROM request_counts WHERE api_id = ? ORDER BY day",
    args: [apiId],
  });
  const byDay = rows.map((row) => ({ date: String(row.day), count: Number(row.count) }));
  return { total: byDay.reduce((sum, { count }) => sum + count, 0), byDay };
}
