/** Fancy's mark, the same drawing as app/icon.svg. */
export function BowTie({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <path fill="#e63d7a" d="M1 6q9 0 13 7v6q-4 7-13 7 2-10 0-20zM31 6q-9 0-13 7v6q4 7 13 7-2-10 0-20z" />
      <path fill="#12805a" d="M1.9 12.5q7-.5 12.1 2v3q-5.1 2.5-12.1 2zM30.1 12.5q-7-.5-12.1 2v3q5.1 2.5 12.1 2z" />
      <rect x="12.5" y="10.5" width="7" height="11" rx="2" fill="#f6c637" />
    </svg>
  );
}
