"use client";

import { useEffect, useState } from "react";
import type { ColumnSchema } from "@app/core";

function cell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function RecordsTable({
  apiSlug,
  collectionSlug,
  columns,
  limit = 8,
}: {
  apiSlug: string;
  collectionSlug: string;
  columns: ColumnSchema[];
  limit?: number;
}) {
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setError(null);
    fetch(`/api/${apiSlug}/${collectionSlug}?limit=${limit}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ data: Record<string, unknown>[]; meta: { total: number } }>;
      })
      .then((body) => {
        if (cancelled) return;
        setRows(body.data);
        setTotal(body.meta?.total ?? body.data.length);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [apiSlug, collectionSlug, limit]);

  if (error) {
    return <p className="text-sm text-bad">Couldn&apos;t load records: {error}</p>;
  }

  if (rows === null) {
    return (
      <div className="animate-pulse space-y-2">
        <div className="h-8 rounded bg-wash" />
        <div className="h-8 rounded bg-wash" />
        <div className="h-8 rounded bg-wash" />
      </div>
    );
  }

  if (rows.length === 0) {
    return <p className="text-sm text-muted">No records in this collection yet.</p>;
  }

  return (
    <div>
      <div className="overflow-hidden rounded-xl border border-rule">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-rule bg-wash/60">
                <th className="whitespace-nowrap px-3 py-2 font-mono font-medium text-muted">id</th>
                {columns.map(({ name, type }) => (
                  <th key={name} className="whitespace-nowrap px-3 py-2 font-mono font-medium text-ink">
                    <span className="flex items-center gap-2">
                      <span className="dye" data-type={type} aria-hidden="true" />
                      {name}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={String(row.id)} className="border-b border-rule last:border-0">
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">{cell(row.id)}</td>
                  {columns.map(({ name }) => (
                    <td key={name} className="whitespace-nowrap px-3 py-1.5 font-mono text-muted">
                      {cell(row[name])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {total !== null ? (
        <p className="mt-2 text-xs text-muted">
          Showing {rows.length} of {total.toLocaleString("en-US")} record{total === 1 ? "" : "s"}.
        </p>
      ) : null}
    </div>
  );
}
