export function LogoutButton() {
  return (
    <form method="post" action="/api/_manage/logout">
      <button type="submit" className="min-h-11 font-semibold text-muted hover:text-ink">
        Sign out
      </button>
    </form>
  );
}
