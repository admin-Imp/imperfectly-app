import type { Express, Request, Response } from "express";
import appJson from "../app.json";

// Apple Universal Links and Android App Links require two specially-served
// JSON files at fixed paths under `/.well-known/`. Apple/Google fetch them
// over HTTPS to verify the website actually authorizes the native app to
// handle its URLs. Once verified, taps on `https://imperfectly.co/reset-password?...`
// open the installed app directly instead of bouncing through Safari/Chrome.
//
// These files must be served:
//   * over HTTPS
//   * with `Content-Type: application/json`
//   * with NO redirects
//   * with status 200
//
// We keep the file shape correct even when the supporting env vars aren't
// configured yet so deployments don't 404. The values are templated from
// env so a real Team ID / signing fingerprint can be flipped on without
// another deploy.

type AppJsonShape = {
  expo?: {
    ios?: { bundleIdentifier?: string };
    android?: { package?: string };
  };
};

const APP_JSON = appJson as AppJsonShape;
const IOS_BUNDLE_ID = APP_JSON.expo?.ios?.bundleIdentifier ?? "com.myapp";
const ANDROID_PACKAGE = APP_JSON.expo?.android?.package ?? "com.myapp";

// Apple Developer Portal "Team ID" (10-char prefix). Set via env in the
// production environment once the app's signing identity is provisioned.
// Until then we ship a clearly-fake placeholder so the file is well-formed.
const APPLE_TEAM_ID = (process.env.APPLE_TEAM_ID || "TEAMID").trim();

// CSV of SHA-256 cert fingerprints (uppercase, colon-separated) from the
// Android signing key(s) you want to authorize. Multiple keys (debug,
// release, Play App Signing) can be listed.
const ANDROID_FINGERPRINTS: string[] = (
  process.env.ANDROID_SHA256_CERT_FINGERPRINTS || ""
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// Paths the native app should claim. Keep this in sync with
// `app.json` -> `android.intentFilters[].data.pathPrefix` and the iOS
// `applinks:` entry in `ios.associatedDomains`.
const HANDLED_PATHS = ["/reset-password", "/reset-password*"];

function buildAppleAppSiteAssociation() {
  return {
    applinks: {
      apps: [],
      details: [
        {
          appIDs: [`${APPLE_TEAM_ID}.${IOS_BUNDLE_ID}`],
          // Modern (iOS 13+) format. We also include `paths` for backwards
          // compatibility with older iOS versions that ignore `components`.
          components: HANDLED_PATHS.map((p) => ({
            "/": p,
            comment: "Imperfectly password reset deep link",
          })),
          paths: HANDLED_PATHS,
        },
      ],
    },
    // Empty webcredentials section keeps the file extensible for future
    // shared-web-credentials (autofill) support without another deploy.
    webcredentials: {
      apps: [`${APPLE_TEAM_ID}.${IOS_BUNDLE_ID}`],
    },
  };
}

function buildAndroidAssetLinks() {
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: ANDROID_FINGERPRINTS,
      },
    },
  ];
}

function sendJson(res: Response, body: unknown) {
  // Apple specifically wants `application/json` (not `application/pkcs7-mime`
  // — that was the old signed format). Both Apple and Google tolerate (and
  // recommend) no-cache so updates roll out immediately.
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(JSON.stringify(body, null, 2));
}

export function setupWellKnown(app: Express): void {
  // Apple Universal Links — note: NO `.json` extension on the URL path.
  app.get(
    "/.well-known/apple-app-site-association",
    (_req: Request, res: Response) => {
      sendJson(res, buildAppleAppSiteAssociation());
    },
  );

  // Some older Apple docs/tools also fetch the file with a `.json` suffix
  // when uploaded as a static asset. Serve both so we never miss a fetch.
  app.get(
    "/apple-app-site-association",
    (_req: Request, res: Response) => {
      sendJson(res, buildAppleAppSiteAssociation());
    },
  );

  // Android App Links Digital Asset Links file.
  app.get(
    "/.well-known/assetlinks.json",
    (_req: Request, res: Response) => {
      sendJson(res, buildAndroidAssetLinks());
    },
  );
}
