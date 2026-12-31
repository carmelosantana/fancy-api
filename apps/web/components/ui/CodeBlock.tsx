import { CopyButton } from "./CopyButton";

export function CodeBlock({
  code,
  label,
  className = "",
}: {
  code: string;
  label?: string;
  className?: string;
}) {
  return (
    <div className={`pane overflow-hidden rounded-xl ${className}`}>
      <div className="flex items-center justify-between border-b border-rule px-4 py-2">
        <span className="font-mono text-xs text-muted">
          {label ?? " "}
        </span>
        <CopyButton value={code} />
      </div>
      <pre className="overflow-x-auto px-4 py-3 font-mono text-[13px] leading-relaxed text-ink">
        <code>{code}</code>
      </pre>
    </div>
  );
}
