"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { Scope, TokenView } from "@app/core";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { Timestamp } from "@/components/ui/Timestamp";
import { messageOf, send, sendJson } from "@/lib/client";

const PRESETS: { label: string; scopes: Scope[] }[] = [
  { label: "Read only", scopes: ["records:read"] },
  { label: "Edit records", scopes: ["records:read", "records:write"] },
  { label: "Build APIs", scopes: ["records:read", "records:write", "apis:write"] },
];

const EXPIRY = [
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
  { label: "1 year", days: 365 },
  { label: "Never", days: null },
];

interface Props {
  tokens: TokenView[];
  apis: { slug: string; name: string }[];
  scopes: { scope: Scope; meaning: string }[];
  initialApi: string | null;
}

export function TokenManager({ tokens, apis, scopes, initialApi }: Props) {
  const router = useRouter();
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [revoking, setRevoking] = useState<TokenView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function revoke() {
    if (!revoking) return;
    setBusy(true);
    setError(null);
    try {
      await send(`/api/_manage/tokens/${revoking.id}`, { method: "DELETE" });
      router.refresh();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
      setRevoking(null);
    }
  }

  return (
    <>
      {created ? (
        <NewToken {...created} onDone={() => setCreated(null)} />
      ) : (
        <CreateForm
          apis={apis}
          scopes={scopes}
          initialApi={initialApi}
          onCreated={(token) => {
            setCreated(token);
            router.refresh();
          }}
        />
      )}

      <section className="card p-6">
        <h2 className="mb-4 text-lg text-ink">Tokens</h2>
        <ErrorNote message={error} />
        {tokens.length === 0 ? (
          <p className="text-sm text-muted">No tokens yet.</p>
        ) : (
          <ul className="divide-y divide-rule" data-testid="token-list">
            {tokens.map((token) => (
              <TokenRow key={token.id} token={token} onRevoke={() => setRevoking(token)} />
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={revoking !== null}
        title={`Revoke "${revoking?.name}"?`}
        body="Anything using this token stops working immediately. This can't be undone."
        confirmLabel="Revoke token"
        danger
        loading={busy}
        onConfirm={revoke}
        onCancel={() => setRevoking(null)}
      />
    </>
  );
}

function TokenRow({ token, onRevoke }: { token: TokenView; onRevoke: () => void }) {
  const expired = token.expiresAt !== null && token.expiresAt <= Date.now();
  const active = token.revokedAt === null && !expired;
  const apis = token.apis === null ? "all APIs" : token.apis.join(", ") || "APIs that no longer exist";
  return (
    <li className={`flex flex-wrap items-center justify-between gap-3 py-3 ${active ? "" : "opacity-50"}`}>
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">
          {token.name} <span className="ml-1 font-mono text-xs text-muted">{token.hint}</span>
        </p>
        <p className="mt-0.5 text-xs text-muted">
          <span className="font-mono">{token.scopes.join(" ")}</span> on {apis}
        </p>
        <p className="mt-0.5 text-xs text-muted">
          {token.lastUsedAt ? (
            <>
              Last used <Timestamp at={token.lastUsedAt} />
            </>
          ) : (
            "Never used"
          )}
          {token.expiresAt ? (
            <>
              , {expired ? "expired" : "expires"} <Timestamp at={token.expiresAt} />
            </>
          ) : (
            ", never expires"
          )}
        </p>
      </div>
      {token.revokedAt !== null ? (
        <span className="text-xs text-muted">Revoked</span>
      ) : expired ? (
        <span className="text-xs text-muted">Expired</span>
      ) : (
        <button type="button" className="btn-danger btn-small" onClick={onRevoke}>
          Revoke
        </button>
      )}
    </li>
  );
}

function CreateForm({
  apis,
  scopes,
  initialApi,
  onCreated,
}: Omit<Props, "tokens"> & { onCreated: (token: { name: string; token: string }) => void }) {
  const [name, setName] = useState("");
  const [chosenScopes, setChosenScopes] = useState<Scope[]>(["records:read"]);
  const [everyApi, setEveryApi] = useState(false);
  const [chosenApis, setChosenApis] = useState<string[]>(initialApi ? [initialApi] : []);
  const [expiresInDays, setExpiresInDays] = useState<number | null>(90);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item]);
  const ready = name.trim() !== "" && chosenScopes.length > 0 && (everyApi || chosenApis.length > 0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token } = await sendJson<{ token: string }>("/api/_manage/tokens", {
        name: name.trim(),
        scopes: chosenScopes,
        apis: everyApi ? null : chosenApis,
        expiresInDays,
      });
      onCreated({ name: name.trim(), token });
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-5 p-6">
      <h2 className="text-lg text-ink">New token</h2>
      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <label className="space-y-1.5 text-sm text-muted">
          <span>Name</span>
          <input className="input" value={name} maxLength={120} placeholder="T3 Code" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="space-y-1.5 text-sm text-muted">
          <span>Expires after</span>
          <select
            className="input"
            value={String(expiresInDays)}
            onChange={(e) => setExpiresInDays(e.target.value === "null" ? null : Number(e.target.value))}
          >
            {EXPIRY.map(({ label, days }) => (
              <option key={label} value={String(days)}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset>
        <legend className="text-sm text-muted">What it can do</legend>
        <div className="my-2 flex flex-wrap gap-2">
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="btn-secondary btn-small"
              onClick={() => setChosenScopes(preset.scopes)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {scopes.map(({ scope, meaning }) => (
            <label key={scope} className="flex items-start gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="mt-1"
                checked={chosenScopes.includes(scope)}
                onChange={() => setChosenScopes((list) => toggle(list, scope))}
              />
              <span>
                {meaning} <span className="block font-mono text-xs text-muted">{scope}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm text-muted">Which APIs</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink">
          {apis.map(({ slug, name: apiName }) => (
            <label key={slug} className={`flex items-center gap-2 ${everyApi ? "opacity-40" : ""}`}>
              <input
                type="checkbox"
                disabled={everyApi}
                checked={everyApi || chosenApis.includes(slug)}
                onChange={() => setChosenApis((list) => toggle(list, slug))}
              />
              {apiName}
            </label>
          ))}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={everyApi} onChange={() => setEveryApi((value) => !value)} />
            All APIs, including ones created later
          </label>
        </div>
        {chosenScopes.includes("apis:write") && !everyApi ? (
          <p className="mt-2 text-xs text-warn">Creating new APIs needs access to all APIs. This token can change the chosen ones.</p>
        ) : null}
      </fieldset>

      <ErrorNote message={error} />
      <button type="submit" className="btn-primary" disabled={!ready || busy}>
        {busy ? "Creating…" : "Create token"}
      </button>
    </form>
  );
}

function NewToken({ name, token, onDone }: { name: string; token: string; onDone: () => void }) {
  const url = `${window.location.origin}/api/mcp`;
  const config = { mcpServers: { fancy: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } };
  return (
    <section className="card space-y-4 border-warn/50 p-6" data-testid="new-token">
      <div>
        <h2 className="text-lg text-ink">Copy the token for {name}</h2>
        <p className="mt-1 text-sm text-warn">This is the only time it is shown. Keep it out of files you commit.</p>
      </div>
      <CodeBlock label="token" code={token} />
      <p className="text-sm text-muted">
        In T3 Code, add an MCP server with the URL <code className="font-mono text-ink">{url}</code> and an{" "}
        <code className="font-mono text-ink">Authorization</code> header of{" "}
        <code className="font-mono text-ink">Bearer</code> followed by the token. Other MCP clients take a config like this:
      </p>
      <CodeBlock label="mcp config" code={JSON.stringify(config, null, 2)} />
      <button type="button" className="btn-secondary" onClick={onDone}>
        I&apos;ve saved it
      </button>
    </section>
  );
}
