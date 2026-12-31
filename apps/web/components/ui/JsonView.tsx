import { jsonTokens } from "@/lib/jsonTokens";
import { CopyButton } from "./CopyButton";

export function JsonView({ data, className = "" }: { data: unknown; className?: string }) {
  return (
    <div className={`pane overflow-hidden rounded-xl ${className}`}>
      <div className="flex items-center justify-between border-b border-rule px-4 py-2">
        <span className="font-mono text-xs text-muted">Answer</span>
        <CopyButton value={JSON.stringify(data, null, 2)} />
      </div>
      <pre className="max-h-96 overflow-auto px-4 py-3 font-mono text-[13px] leading-relaxed text-muted">
        <code>
          {jsonTokens(data).map(({ text, type }, index) => (
            <span key={index} data-type={type} className={type === "key" ? "text-ink" : type && type !== "null" ? "type" : undefined}>
              {text}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
