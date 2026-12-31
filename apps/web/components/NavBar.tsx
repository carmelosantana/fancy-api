import Link from "next/link";
import { BowTie } from "@/components/ui/BowTie";
import { LogoutButton } from "@/components/ui/LogoutButton";
import { isDesktop } from "@/lib/desktop";

export function Logo() {
  return (
    <Link href="/admin" className="inline-flex min-h-11 items-center gap-2.5 text-ink">
      <BowTie className="h-8 w-8" />
      <span className="text-2xl font-bold tracking-[-0.06em]">Fancy</span>
    </Link>
  );
}

const PLACES = [
  { name: "apis", href: "/admin", label: "APIs" },
  { name: "access", href: "/admin/access", label: "Access" },
] as const;

export function AdminNav({ current }: { current?: (typeof PLACES)[number]["name"] }) {
  return (
    <header className="border-b border-rule">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 px-6 py-3">
        <Logo />
        <nav className="flex w-full flex-wrap items-center justify-between gap-x-5 gap-y-2 sm:w-auto">
          {PLACES.map(({ name, href, label }) => (
            <Link
              key={name}
              href={href}
              aria-current={current === name ? "page" : undefined}
              className="inline-flex min-h-11 items-center font-semibold text-muted decoration-signal decoration-[3px] underline-offset-8 hover:text-ink aria-[current=page]:text-ink aria-[current=page]:underline"
            >
              {label}
            </Link>
          ))}
          {!isDesktop() && <LogoutButton />}
          <Link href="/admin/new" className="btn-primary">
            New API
          </Link>
        </nav>
      </div>
    </header>
  );
}
