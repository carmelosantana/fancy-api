import type { ZodError } from "zod";

const STATUS = {
  invalid_input: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  too_large: 413,
  rate_limited: 429,
  unavailable: 503,
} as const;

export type ErrorCode = keyof typeof STATUS;

/**
 * An error whose message is safe to show a caller. Anything else that throws
 * is reported as a generic failure and logged on the server.
 */
export class FancyError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "FancyError";
    this.status = STATUS[code];
  }
}

export const invalid = (message: string) => new FancyError("invalid_input", message);

/** Reports the first problem only: enough to fix the input, and short whatever was sent. */
export function invalidShape({ issues }: ZodError): FancyError {
  const { path, message } = issues[0]!;
  return invalid(path.length ? `${path.join(".")}: ${message}` : message);
}
