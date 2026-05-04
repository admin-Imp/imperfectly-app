// Regression test for the Universal Links / App Links well-known endpoints.
//
// Why this test exists:
//   * Apple silently ignores `/.well-known/apple-app-site-association` if it
//     isn't served as `application/json`.
//   * Google silently rejects `/.well-known/assetlinks.json` for the same
//     reason or if `package_name` doesn't match the installed app.
//   * Either failure mode means reset-email links quietly stop opening the
//     native app and bounce through Safari/Chrome instead — users would
//     notice before we would.
//
// What we guard against:
//   * Someone introducing a static catch-all middleware in front of these
//     routes that ends up serving `index.html` instead of the JSON file.
//   * Someone losing the `Content-Type: application/json` header.
//   * Someone changing the iOS bundle id, Android package, or path patterns
//     in `app.json` without keeping the served files in sync.
//
// Run with: npx tsx scripts/test-well-known-universal-links.ts

import express from "express";
import type { Request, Response, NextFunction } from "express";
import * as http from "http";
import * as fs from "fs";
import * as path from "path";
import { setupWellKnown } from "../server/wellKnown";

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exitCode = 1;
  } else {
    console.log("PASS:", msg);
  }
}

type AppJson = {
  expo?: {
    ios?: { bundleIdentifier?: string };
    android?: {
      package?: string;
      intentFilters?: Array<{
        data?: Array<{ pathPrefix?: string }>;
      }>;
    };
  };
};

function loadAppJson(): AppJson {
  const appJsonPath = path.resolve(process.cwd(), "app.json");
  return JSON.parse(fs.readFileSync(appJsonPath, "utf-8")) as AppJson;
}

function startTestServer(): Promise<{ baseUrl: string; close: () => void }> {
  const app = express();

  // Production order: well-known routes MUST be registered before any
  // catch-all middleware, otherwise the catch-all wins and serves HTML.
  setupWellKnown(app);

  // Simulate the production SPA fallback (`server/index.ts` ->
  // `configureExpoAndLanding` ends with an `app.use((req, res) =>
  // res.sendFile('index.html'))` for non-/api, non-/admin GETs). If
  // `setupWellKnown` ever gets re-ordered behind such a fallback, the
  // assertions below will see HTML instead of JSON and fail loudly.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET") return next();
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.status(200).send("<!doctype html><html><body>SPA fallback</body></html>");
  });

  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        return reject(new Error("could not bind ephemeral port"));
      }
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => server.close(),
      });
    });
  });
}

async function main() {
  const appJson = loadAppJson();
  const iosBundleId = appJson.expo?.ios?.bundleIdentifier;
  const androidPackage = appJson.expo?.android?.package;
  const androidPathPrefixes: string[] = (
    appJson.expo?.android?.intentFilters ?? []
  )
    .flatMap((f) => f.data ?? [])
    .map((d) => d.pathPrefix)
    .filter((p): p is string => typeof p === "string" && p.length > 0);

  assert(
    typeof iosBundleId === "string" && iosBundleId.length > 0,
    "app.json declares expo.ios.bundleIdentifier",
  );
  assert(
    typeof androidPackage === "string" && androidPackage.length > 0,
    "app.json declares expo.android.package",
  );
  assert(
    androidPathPrefixes.length > 0,
    "app.json declares at least one android.intentFilters[].data.pathPrefix",
  );

  // Match the env-fallback used inside server/wellKnown.ts at module load.
  // (We can't override the env after the import has already happened.)
  const APPLE_TEAM_ID = (process.env.APPLE_TEAM_ID || "TEAMID").trim();

  const { baseUrl, close } = await startTestServer();
  try {
    // Control: prove the SPA fallback IS reachable for unrelated paths so
    // the well-known JSON assertions below actually demonstrate that
    // setupWellKnown is registered IN FRONT of the catch-all.
    const ctrl = await fetch(`${baseUrl}/some/random/path-that-does-not-exist`);
    assert(ctrl.status === 200, "control: SPA fallback responds 200 for arbitrary GET");
    const ctrlType = ctrl.headers.get("content-type") || "";
    assert(
      ctrlType.startsWith("text/html"),
      `control: SPA fallback returns HTML (got "${ctrlType}")`,
    );

    // 1) Apple Universal Links: /.well-known/apple-app-site-association
    const aasaRes = await fetch(
      `${baseUrl}/.well-known/apple-app-site-association`,
    );
    assert(aasaRes.status === 200, "AASA: status 200");
    const aasaType = aasaRes.headers.get("content-type") || "";
    assert(
      aasaType.startsWith("application/json"),
      `AASA: content-type starts with application/json (got "${aasaType}")`,
    );
    const aasaText = await aasaRes.text();
    let aasa: Record<string, any> = {};
    try {
      aasa = JSON.parse(aasaText);
      assert(true, "AASA: body parses as JSON");
    } catch {
      assert(
        false,
        `AASA: body parses as JSON (got non-JSON body: ${aasaText.slice(0, 120)})`,
      );
    }

    const details = aasa?.applinks?.details ?? [];
    assert(
      Array.isArray(details) && details.length > 0,
      "AASA: applinks.details is a non-empty array",
    );
    const appIDs: string[] = details[0]?.appIDs ?? [];
    const expectedAppId = `${APPLE_TEAM_ID}.${iosBundleId}`;
    assert(
      Array.isArray(appIDs) && appIDs.includes(expectedAppId),
      `AASA: appIDs contains <APPLE_TEAM_ID>.<ios.bundleIdentifier> = "${expectedAppId}" (got ${JSON.stringify(appIDs)})`,
    );

    const componentPaths: string[] = (details[0]?.components ?? [])
      .map((c: any) => c?.["/"])
      .filter((p: unknown): p is string => typeof p === "string");
    const paths: string[] = (details[0]?.paths ?? []).filter(
      (p: unknown): p is string => typeof p === "string",
    );
    assert(
      componentPaths.includes("/reset-password") ||
        paths.includes("/reset-password"),
      "AASA: components/paths cover /reset-password",
    );

    // 2) Back-compat URL without `.well-known/` (Apple has historically
    //    fetched both — keep both alive).
    const aasaAlt = await fetch(`${baseUrl}/apple-app-site-association`);
    assert(aasaAlt.status === 200, "AASA (alt path): status 200");
    const aasaAltType = aasaAlt.headers.get("content-type") || "";
    assert(
      aasaAltType.startsWith("application/json"),
      `AASA (alt path): content-type starts with application/json (got "${aasaAltType}")`,
    );

    // 3) Android Digital Asset Links: /.well-known/assetlinks.json
    const alRes = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
    assert(alRes.status === 200, "assetlinks: status 200");
    const alType = alRes.headers.get("content-type") || "";
    assert(
      alType.startsWith("application/json"),
      `assetlinks: content-type starts with application/json (got "${alType}")`,
    );
    const alText = await alRes.text();
    let al: any[] = [];
    try {
      al = JSON.parse(alText);
      assert(true, "assetlinks: body parses as JSON");
    } catch {
      assert(
        false,
        `assetlinks: body parses as JSON (got non-JSON body: ${alText.slice(0, 120)})`,
      );
    }
    assert(
      Array.isArray(al) && al.length > 0,
      "assetlinks: body is a non-empty array",
    );
    const target = al[0]?.target ?? {};
    assert(
      target.namespace === "android_app",
      `assetlinks: target.namespace === 'android_app' (got ${JSON.stringify(target.namespace)})`,
    );
    assert(
      target.package_name === androidPackage,
      `assetlinks: target.package_name matches app.json android.package (expected "${androidPackage}", got ${JSON.stringify(target.package_name)})`,
    );

    // 4) Drift guard: every Android intentFilter pathPrefix in app.json
    //    must also be claimed by the iOS AASA file. If someone changes
    //    one config without the other, the two platforms would silently
    //    disagree about which URLs the app should claim.
    //
    // Coverage semantics — an iOS pattern `q` covers an Android pathPrefix
    // `p` (i.e. iOS claims at least as much as Android does) when:
    //   * `q` ends with `*`: `q` is a wildcard with base `q.slice(0,-1)`,
    //     and every URL Android claims (those starting with `p`) also
    //     matches the wildcard, which holds iff `p` starts with the base.
    //   * `q` is an exact match (no `*`): it only covers `p` when both
    //     configs intentionally agree on the exact same path string.
    //
    // Notably this rejects the false-positive where iOS only claims a
    // narrower path than Android (e.g. Android "/reset", iOS "/reset-pw"
    // or "/reset-pw*") — Android would deep-link "/reset-other" while
    // iOS bounced through Safari.
    const allHandled = [...componentPaths, ...paths];
    const iosCovers = (iosPattern: string, androidPrefix: string): boolean => {
      if (iosPattern.endsWith("*")) {
        const base = iosPattern.slice(0, -1);
        return androidPrefix.startsWith(base);
      }
      return iosPattern === androidPrefix;
    };
    for (const prefix of androidPathPrefixes) {
      const covered = allHandled.some((p) => iosCovers(p, prefix));
      assert(
        covered,
        `path-sync: android pathPrefix "${prefix}" from app.json is fully covered by an iOS AASA pattern (no drift); iOS handled = ${JSON.stringify(allHandled)}`,
      );
    }
  } finally {
    close();
  }

  if (process.exitCode === 1) {
    console.error("\nOne or more assertions failed.");
    process.exit(1);
  }
  console.log("\nAll universal-links well-known assertions passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
