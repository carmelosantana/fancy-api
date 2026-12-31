import type { Visibility } from "@app/core";

export function VisibilityBadge({ visibility }: { visibility: Visibility }) {
  return visibility === "public" ? (
    <span className="badge-pill shrink-0 border-warn/50 text-warn" title="Anyone can read this API">
      Public
    </span>
  ) : (
    <span className="badge-pill shrink-0 text-muted" title="Reading needs an access token">
      Private
    </span>
  );
}
