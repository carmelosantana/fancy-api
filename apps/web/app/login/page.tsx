import { Logo } from "@/components/NavBar";
import { ErrorNote } from "@/components/ui/ErrorNote";

const ERRORS: Record<string, string> = {
  unauthorized: "Wrong password.",
  rate_limited: "Too many attempts. Wait a minute and try again.",
  unavailable: "Sign-in is off until the server has an ADMIN_PASSWORD of at least 12 characters.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const { error } = await searchParams;
  const known = typeof error === "string" && Object.hasOwn(ERRORS, error) ? ERRORS[error]! : "Couldn't sign in. Try again.";

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-12">
      <div className="mb-8">
        <Logo />
      </div>
      <form method="post" action="/api/_manage/login" className="card w-full max-w-sm space-y-5 p-7">
        <h1 className="text-xl font-bold text-ink">Sign in</h1>
        <label className="block space-y-1.5 text-sm text-muted">
          <span>Admin password</span>
          <input type="password" name="password" required autoComplete="current-password" autoFocus className="input" />
        </label>
        <ErrorNote message={error === undefined ? null : known} />
        <button type="submit" className="btn-primary w-full">
          Sign in
        </button>
      </form>
    </main>
  );
}
