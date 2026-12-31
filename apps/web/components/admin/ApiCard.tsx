import Link from "next/link";
import type { ApiDescription } from "@app/core";
import { VisibilityBadge } from "@/components/ui/VisibilityBadge";

export function ApiCard({ api }: { api: ApiDescription }) {
  const records = api.collections.reduce((sum, collection) => sum + collection.records, 0);
  const stats = [
    { label: "collection", value: api.collections.length },
    { label: "record", value: records },
    { label: "request", value: api.requests.total },
  ];
  const columns = api.collections.flatMap((collection) => collection.columns);
  return (
    <Link
      href={`/admin/apis/${api.slug}`}
      className="card flex flex-col gap-4 overflow-hidden p-5 pt-0 transition hover:border-ink/40"
      data-testid={`api-card-${api.slug}`}
    >
      {/* Like the bow tie: one stripe for each column, colored by its type. */}
      <div className="-mx-5 flex h-3 gap-0.5" aria-hidden="true">
        {columns.map(({ type }, index) => (
          <span key={index} className="stripe flex-1" data-type={type} />
        ))}
      </div>
      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="truncate text-xl text-ink">{api.name}</h3>
          <VisibilityBadge visibility={api.visibility} />
        </div>
        <p className="mt-0.5 truncate font-mono text-xs text-muted">/api/{api.slug}</p>
        {api.description ? <p className="mt-2 line-clamp-2 text-sm text-muted">{api.description}</p> : null}
      </div>
      <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-rule pt-3">
        {stats.map(({ label, value }) => (
          <div key={label} className="flex flex-col-reverse">
            <dt className="text-xs text-muted">
              {label}
              {value === 1 ? "" : "s"}
            </dt>
            <dd className="text-xl font-semibold tracking-tight text-ink" data-testid={`${label}s-count`}>
              {value.toLocaleString("en-US")}
            </dd>
          </div>
        ))}
      </dl>
    </Link>
  );
}
