// Maps deep links (e.g. `imperfectly://reset-password?token=...`) and OS
// continuations into in-app routes. Expo Router calls this with the URL's
// path-and-query portion; we return either a normalized in-app path or the
// original `path` to let the default routing take over.
//
// Anything we don't recognize falls back to "/" so unknown deep links land
// on a safe surface instead of crashing the router.
export function redirectSystemPath({
  path,
  initial,
}: { path: string; initial: boolean }) {
  try {
    // `path` may be a full URL ("imperfectly://reset-password?token=...") or
    // just the path-and-query ("/reset-password?token=..."). URL needs a base
    // for the latter, so supply a placeholder origin we never read back.
    const url = new URL(path, "https://app.local");

    // For custom schemes like `imperfectly://reset-password?...`, the URL
    // parser puts "reset-password" into `host` (not `pathname`) because the
    // scheme isn't a "special" scheme. So we look at host first, then
    // pathname, to figure out the route name.
    const lowerHost = url.host.toLowerCase();
    const lowerPath = url.pathname.toLowerCase();
    const isResetPath =
      lowerHost === "reset-password" ||
      lowerPath === "/reset-password" ||
      lowerPath.endsWith("/reset-password");

    if (isResetPath) {
      const token = url.searchParams.get("token");
      if (token) {
        const params = new URLSearchParams({ token });
        const type = url.searchParams.get("type");
        if (type) params.set("type", type);
        return `/reset-password?${params.toString()}`;
      }
      return "/reset-password";
    }
  } catch {
    // Malformed URL — fall through to the safe default below.
  }
  return "/";
}
