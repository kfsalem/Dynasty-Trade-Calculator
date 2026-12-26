import type { ZodMiniType } from 'zod/mini';

export class ApiError extends Error {
  // Declared explicitly rather than via constructor parameter properties, which
  // tsconfig's erasableSyntaxOnly disallows.
  readonly status?: number;
  readonly url?: string;

  constructor(message: string, status?: number, url?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.url = url;
  }
}

/**
 * Fetch JSON and validate it against a schema.
 *
 * Every upstream here is third-party and, in FantasyCalc's case, undocumented.
 * Validating at the boundary means a shape change surfaces as one clear error
 * naming the endpoint, instead of an `undefined` that only explodes three
 * layers deep in the valuation code.
 */
export async function fetchJson<T>(
  url: string,
  schema: ZodMiniType<T>,
  init?: RequestInit,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError('Network request failed. Check your connection.', undefined, url);
  }

  if (!res.ok) {
    throw new ApiError(
      res.status === 404
        ? 'Not found. Double-check the ID.'
        : `Request failed with status ${res.status}.`,
      res.status,
      url,
    );
  }

  /**
   * A 200 is not a promise of JSON.
   *
   * Captive portals, proxies and error pages all answer 200 with HTML, and an
   * unguarded `res.json()` throws a raw `SyntaxError` that goes straight to the
   * user as `Unexpected token '<'`. This module exists so that boundary
   * failures arrive as one legible `ApiError` naming the endpoint; letting a
   * parse error through undoes that for the single most confusing case.
   */
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError(`Response from ${url} was not JSON.`, res.status, url);
  }

  const parsed = schema.safeParse(body);

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // Said here because `zod/mini` ships no error messages of its own: without
    // this every mismatch reads "Invalid input".
    const problem =
      issue?.code === 'invalid_type'
        ? `expected ${issue.expected}`
        : (issue?.message ?? 'validation failed');
    throw new ApiError(
      `Unexpected response shape from ${url}: ${issue?.path.join('.') || '(root)'} — ${problem}`,
      res.status,
      url,
    );
  }

  return parsed.data;
}
