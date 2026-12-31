"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
// Deep imports keep the database driver out of the browser bundle.
import { inferColumns } from "@app/core/src/ingest/infer";
import { parseTable } from "@app/core/src/ingest/table";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { call, messageOf, send } from "@/lib/client";
import { slugify } from "@/lib/slug";

const SAMPLE = "title\tauthor\tyear\nThe Left Hand of Darkness\tUrsula K. Le Guin\t1969\nDune\tFrank Herbert\t1965";
const PREVIEW_ROWS = 5;

type Source = "table" | "spec";

/** The same parser the server uses, so what is previewed is what gets stored. */
function readTable(text: string) {
  try {
    const rows = parseTable(text);
    return { columns: inferColumns(rows), rows, error: null };
  } catch (error) {
    return { columns: [], rows: [], error: messageOf(error) };
  }
}

export function NewApiForm() {
  const router = useRouter();
  const [source, setSource] = useState<Source>("table");
  const [name, setName] = useState("");
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const slug = customSlug ?? slugify(name);
  const table = useMemo(() => (source === "table" && text.trim() ? readTable(text) : null), [source, text]);
  const ready = source === "spec" ? text.trim() !== "" : Boolean(name.trim() && slug && table && !table.error);

  function choose(next: Source) {
    setSource(next);
    setText("");
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created =
        source === "spec"
          ? await send<{ slug: string }>("/api/_manage/import", { method: "POST", body: text })
          : await call<{ slug: string }>("create_api", {
              slug,
              name: name.trim(),
              ...(description.trim() ? { description: description.trim() } : {}),
              table: text,
            });
      router.push(`/admin/apis/${created.slug}`);
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-4xl text-ink">New API</h1>
      <p className="mt-1 text-sm text-muted">It starts private. You can make it public afterwards.</p>

      <form onSubmit={submit} className="card mt-6 space-y-5 p-6">
        <div className="flex gap-1 rounded-xl border border-rule bg-wash/40 p-1">
          {(["table", "spec"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={source === option}
              onClick={() => choose(option)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                source === option ? "bg-ink text-card" : "text-muted hover:bg-wash hover:text-ink"
              }`}
            >
              {option === "table" ? "From a table" : "From an exported spec"}
            </button>
          ))}
        </div>

        {source === "table" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm text-muted">
              <span>Name</span>
              <input
                className="input"
                placeholder="Sci-fi books"
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="api-name-input"
              />
            </label>
            <label className="space-y-1.5 text-sm text-muted">
              <span>Address</span>
              <input
                className="input font-mono"
                placeholder="sci-fi-books"
                value={slug}
                onChange={(e) => setCustomSlug(e.target.value.toLowerCase())}
                data-testid="api-slug-input"
              />
            </label>
            <label className="space-y-1.5 text-sm text-muted sm:col-span-2">
              <span>Description (optional)</span>
              <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="data" className="text-sm text-muted">
              {source === "table" ? "Paste a table or CSV. The first row is the header." : "Paste an exported YAML or JSON file."}
            </label>
            <div className="flex items-center gap-3 text-xs">
              {source === "table" ? (
                <button type="button" className="text-muted underline hover:text-ink" onClick={() => setText(SAMPLE)}>
                  Use sample data
                </button>
              ) : null}
              <label className="cursor-pointer text-muted underline hover:text-ink">
                Choose a file
                <input
                  type="file"
                  className="sr-only"
                  accept={source === "table" ? ".csv,.tsv,.txt" : ".yaml,.yml,.json"}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) setText(await file.text());
                  }}
                />
              </label>
            </div>
          </div>
          <textarea
            id="data"
            className="input h-44 font-mono [tab-size:18]"
            placeholder={source === "table" ? SAMPLE : "slug: sci-fi-books\nname: Sci-fi books\ncollections:\n  - …"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            data-testid="table-paste-textarea"
          />
        </div>

        {table && !table.error ? <Preview {...table} /> : null}
        <ErrorNote message={error ?? table?.error ?? null} />

        <button type="submit" disabled={!ready || busy} className="btn-primary" data-testid="create-api-submit">
          {busy ? "Creating…" : "Create API"}
        </button>
      </form>
    </main>
  );
}

function Preview({ columns, rows }: Pick<ReturnType<typeof readTable>, "columns" | "rows">) {
  return (
    <div className="overflow-x-auto rounded-xl border border-rule" data-testid="table-preview">
      <table className="w-full text-left font-mono text-xs">
        <thead>
          <tr className="border-b border-rule bg-wash/60">
            {columns.map(({ name, type }) => (
              <th key={name} className="whitespace-nowrap px-3 py-2 font-medium text-ink">
                <span className="flex items-center gap-2">
                  <span className="dye" data-type={type} aria-hidden="true" />
                  <span>
                    {name} <span className="font-normal text-muted">{type}</span>
                  </span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, PREVIEW_ROWS).map((row, index) => (
            <tr key={index} className="border-b border-rule last:border-0">
              {columns.map(({ name }) => (
                <td key={name} className="max-w-xs truncate px-3 py-1.5 text-muted">
                  {row[name]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-3 py-2 text-xs text-muted">
        {rows.length.toLocaleString("en-US")} row{rows.length === 1 ? "" : "s"}
      </p>
    </div>
  );
}
