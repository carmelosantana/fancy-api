import type { AuditEntry } from "@app/core";
import { Timestamp } from "@/components/ui/Timestamp";

export function ActivityLog({ entries }: { entries: AuditEntry[] }) {
  return (
    <section className="card p-6">
      <h2 className="text-lg text-ink">Recent activity</h2>
      <p className="mb-4 mt-1 text-sm text-muted">Changes, and attempts by tokens to go beyond their scopes. Record contents are never logged.</p>
      {entries.length === 0 ? (
        <p className="text-sm text-muted">Nothing yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="activity-log">
            <thead className="text-xs text-muted">
              <tr>
                {["When", "Who", "Action", "On", "Detail"].map((heading) => (
                  <th key={heading} className="py-2 pr-4 font-medium">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="text-ink">
              {entries.map((entry) => (
                <tr key={entry.id} className="border-t border-rule">
                  <td className="py-2 pr-4 text-muted">
                    <Timestamp at={entry.ts} />
                  </td>
                  <td className="py-2 pr-4">{entry.actor}</td>
                  <td className={`py-2 pr-4 font-mono text-xs ${entry.action === "denied" ? "text-warn" : ""}`}>{entry.action}</td>
                  <td className="py-2 pr-4 font-mono text-xs">{entry.target}</td>
                  <td className="py-2 text-muted">{entry.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
