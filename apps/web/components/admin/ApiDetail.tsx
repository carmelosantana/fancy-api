"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ApiDescription } from "@app/core";
import { FilterPlayground } from "@/components/admin/FilterPlayground";
import { RecordsTable } from "@/components/admin/RecordsTable";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CopyButton } from "@/components/ui/CopyButton";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { VisibilityBadge } from "@/components/ui/VisibilityBadge";
import { call, messageOf } from "@/lib/client";

export function ApiDetail({ api }: { api: ApiDescription }) {
  const router = useRouter();
  const [origin, setOrigin] = useState("");
  const [active, setActive] = useState(api.collections[0]?.slug);
  const [confirming, setConfirming] = useState<"visibility" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setOrigin(window.location.origin), []);

  const isPublic = api.visibility === "public";
  const base = `${origin}/api/${api.slug}`;
  const collection = api.collections.find((c) => c.slug === active);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  const changeVisibility = () =>
    run(async () => {
      await call("set_api_visibility", { api: api.slug, visibility: isPublic ? "private" : "public" });
    });
  const remove = () =>
    run(async () => {
      await call("delete_api", { api: api.slug, confirm: api.slug });
      router.push("/admin");
    });

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-6 py-10">
      <section className="card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-4xl text-ink">{api.name}</h1>
              <VisibilityBadge visibility={api.visibility} />
            </div>
            {api.description ? <p className="mt-2 max-w-xl text-sm text-muted">{api.description}</p> : null}
            <p className="mt-2 max-w-xl text-sm text-muted">
              {isPublic
                ? "Anyone with the address can read every record."
                : "Reading needs an access token with the records:read scope."}{" "}
              {api.requests.total.toLocaleString("en-US")} requests served.
            </p>
          </div>
          <button type="button" className="btn-secondary" onClick={() => setConfirming("visibility")}>
            {isPublic ? "Make private" : "Make public"}
          </button>
        </div>
        <div className="mt-4 empty:hidden">
          <ErrorNote message={error} />
        </div>
      </section>

      {api.collections.length > 1 ? (
        <div className="flex flex-wrap gap-1 rounded-xl border border-rule bg-wash/40 p-1">
          {api.collections.map((c) => (
            <button
              key={c.slug}
              type="button"
              aria-pressed={c.slug === active}
              onClick={() => setActive(c.slug)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                c.slug === active ? "bg-ink text-card" : "text-muted hover:bg-wash hover:text-ink"
              }`}
            >
              {c.name}
            </button>
          ))}
        </div>
      ) : null}

      {collection ? (
        <>
          <section className="card p-6">
            <h2 className="mb-3 text-lg text-ink">Endpoints</h2>
            <div className="space-y-2" data-testid="endpoint-list">
              {[
                { label: "List", url: `${base}/${collection.slug}` },
                { label: "Random", url: `${base}/${collection.slug}/random` },
                { label: "By id", url: `${base}/${collection.slug}/{id}` },
                { label: "OpenAPI", url: `${base}/openapi.json` },
              ].map(({ label, url }) => (
                <div
                  key={label}
                  className="flex items-center justify-between gap-2 rounded-lg border border-rule bg-wash/40 px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-16 shrink-0 text-xs text-muted">{label}</span>
                    <span className="break-all font-mono text-xs text-ink">{url}</span>
                  </div>
                  <CopyButton value={url} />
                </div>
              ))}
            </div>
          </section>

          <section className="card p-6">
            <h2 className="mb-3 text-lg text-ink">Records</h2>
            <RecordsTable key={collection.slug} apiSlug={api.slug} collectionSlug={collection.slug} columns={collection.columns} />
          </section>

          <section className="card p-6" data-testid="query-playground-section">
            <h2 className="mb-3 text-lg text-ink">Try a query</h2>
            <FilterPlayground
              key={collection.slug}
              apiSlug={api.slug}
              collectionSlug={collection.slug}
              columns={collection.columns}
              isPublic={isPublic}
            />
          </section>
        </>
      ) : (
        <p className="card p-6 text-sm text-muted">This API has no collections yet.</p>
      )}

      <section className="card p-6">
        <h2 className="mb-1 text-lg text-ink">Connect an agent</h2>
        <p className="mb-4 max-w-xl text-sm text-muted">
          Create a token limited to this API and to what the agent needs, then add Fancy to it as an MCP server.
        </p>
        <Link href={`/admin/access?api=${api.slug}`} className="btn-primary">
          Create a token
        </Link>
      </section>

      <section className="card flex flex-wrap items-center gap-3 p-6">
        <a href={`/api/_manage/export/${api.slug}?format=yaml`} className="btn-secondary">
          Export YAML
        </a>
        <a href={`/api/_manage/export/${api.slug}?format=json`} className="btn-secondary">
          Export JSON
        </a>
        <button type="button" onClick={() => setConfirming("delete")} className="btn-danger ml-auto">
          Delete API
        </button>
      </section>

      <ConfirmDialog
        open={confirming === "visibility"}
        title={isPublic ? `Make "${api.name}" private?` : `Make "${api.name}" public?`}
        body={
          isPublic
            ? "Apps that read it without a token will stop working."
            : "Anyone will be able to read every record in every collection, without a token."
        }
        confirmLabel={isPublic ? "Make private" : "Make public"}
        danger={!isPublic}
        loading={busy}
        onConfirm={changeVisibility}
        onCancel={() => setConfirming(null)}
      />
      <ConfirmDialog
        open={confirming === "delete"}
        title={`Delete "${api.name}"?`}
        body="This permanently deletes the API, its collections and every record. Export it first if you may need it."
        confirmLabel="Delete permanently"
        danger
        loading={busy}
        onConfirm={remove}
        onCancel={() => setConfirming(null)}
      />
    </main>
  );
}
