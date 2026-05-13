import { apiRequest } from "@/lib/query-client";

export const DEFAULT_TIMEOUT_MS = 9_000;
export const BOOKING_TIMEOUT_MS = 15_000;

export const TIMEOUT_MESSAGE =
  "Request timed out. Please check your connection and try again.";

export function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: string };
  return e.name === "AbortError" || e.name === "TimeoutError" || e.code === "ABORT_ERR";
}

/**
 * Combines two or more AbortSignals so that aborting any one also aborts
 * the merged signal.  Pass an `undefined` or `null` value to skip a signal.
 *
 * Used internally by `apiRequestWithTimeout` and available for callers that
 * need finer control (e.g. React Query queryFn that receives its own signal).
 */
export function mergeSignals(
  ...signals: (AbortSignal | undefined | null)[]
): AbortSignal {
  const controller = new AbortController();
  for (const sig of signals) {
    if (!sig) continue;
    if (sig.aborted) {
      controller.abort(sig.reason);
      break;
    }
    sig.addEventListener("abort", () => controller.abort(sig.reason), { once: true });
  }
  return controller.signal;
}

/**
 * Wraps `apiRequest` with a configurable AbortSignal timeout so that any
 * blocking API call made before opening external content (a portal URL,
 * a meeting link, a download, etc.) cannot hang the UI indefinitely.
 *
 * If the request does not complete within `timeoutMs` milliseconds it is
 * aborted and throws a DOMException with name "AbortError".
 *
 * An optional `outerSignal` (e.g. React Query's per-query signal) is merged
 * with the timeout signal so that whichever fires first wins.
 *
 * Usage — one-off imperative call (e.g. button press before Linking.openURL):
 *   const res = await apiRequestWithTimeout("GET", "/api/portal/sso-token");
 *   const res = await apiRequestWithTimeout("POST", "/api/foo", body, 5_000);
 *
 * Usage — inside a React Query queryFn (respects both timeout and unmount):
 *   queryFn: async ({ signal }) => {
 *     const res = await apiRequestWithTimeout("GET", "/api/...", undefined, DEFAULT_TIMEOUT_MS, signal);
 *     return res.json();
 *   }
 */
export async function apiRequestWithTimeout(
  method: string,
  route: string,
  data?: unknown,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  outerSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  const signal = outerSignal
    ? mergeSignals(controller.signal, outerSignal)
    : controller.signal;
  try {
    return await apiRequest(method, route, data, { signal });
  } finally {
    clearTimeout(timerId);
  }
}
