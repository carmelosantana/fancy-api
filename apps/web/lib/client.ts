/** Browser-side calls to Fancy's own management API. Failures throw an Error with a message to show. */
export async function send<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init });
  } catch {
    throw new Error("Couldn't reach the server. Try again.");
  }
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || body === null) throw new Error(body?.error ?? `The server answered ${response.status}`);
  return body;
}

export const sendJson = <T>(path: string, body: unknown) =>
  send<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Runs an operation from the same table the MCP tools use. */
export const call = <T>(operation: string, input: object) => sendJson<T>(`/api/_manage/call/${operation}`, input);

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong");
