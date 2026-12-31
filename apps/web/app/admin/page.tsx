import Link from "next/link";
import { listApis } from "@app/core";
import { ApiCard } from "@/components/admin/ApiCard";
import { AdminNav } from "@/components/NavBar";
import { requireAdminPage } from "@/lib/page";

export default async function AdminPage() {
  const apis = await listApis(await requireAdminPage());
  const open = apis.filter((api) => api.visibility === "public").length;

  return (
    <div>
      <AdminNav current="apis" />
      <main className="mx-auto max-w-6xl px-6 py-10">
        <h1 className="text-4xl text-ink">Your APIs</h1>
        {apis.length === 0 ? (
          <div className="card mt-8 flex flex-col items-center gap-3 px-6 py-20 text-center">
            <h2 className="text-lg font-semibold text-ink">No APIs yet</h2>
            <p className="max-w-sm text-sm text-muted">Paste a table, upload a CSV or import a spec to create one.</p>
            <Link href="/admin/new" className="btn-primary mt-2 px-5 py-2.5">
              Create your first API
            </Link>
          </div>
        ) : (
          <>
            <p className="mb-8 mt-1 text-sm text-muted">
              {apis.length} total, {open} readable by anyone
            </p>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {apis.map((api) => (
                <ApiCard key={api.slug} api={api} />
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
