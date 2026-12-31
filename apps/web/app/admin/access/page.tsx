import { ALL_SCOPES, listApis, listAudit, listTokens, SCOPES } from "@app/core";
import { ActivityLog } from "@/components/admin/ActivityLog";
import { TokenManager } from "@/components/admin/TokenManager";
import { AdminNav } from "@/components/NavBar";
import { requireAdminPage } from "@/lib/page";

export default async function AccessPage({ searchParams }: { searchParams: Promise<{ api?: string | string[] }> }) {
  const caller = await requireAdminPage();
  const { api } = await searchParams;
  const [tokens, apis, activity] = await Promise.all([listTokens(caller), listApis(caller), listAudit(caller, 50)]);

  return (
    <div>
      <AdminNav current="access" />
      <main className="mx-auto max-w-5xl space-y-6 px-6 py-10">
        <div>
          <h1 className="text-4xl text-ink">Access</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Tokens let agents and apps use Fancy over MCP and HTTP. Each one can do only what you tick, only on the APIs you
            choose. Tokens can&apos;t create or change other tokens.
          </p>
        </div>
        <TokenManager
          tokens={tokens}
          apis={apis.map(({ slug, name }) => ({ slug, name }))}
          scopes={ALL_SCOPES.map((scope) => ({ scope, meaning: SCOPES[scope] }))}
          initialApi={typeof api === "string" && apis.some(({ slug }) => slug === api) ? api : null}
        />
        <ActivityLog entries={activity} />
      </main>
    </div>
  );
}
