// Regression tests for the "every expert always has an email" invariant at
// the HTTP boundary. Run with:
//   npx tsx scripts/test-admin-doctors-email-required.ts
//
// Boots the express app in-process, signs in as the default admin, and
// hammers POST + PUT /api/admin/doctors with missing / blank / malformed
// emails. Each one must be rejected with 400 BEFORE storage is touched, so
// the admin UI surfaces a clear validation message instead of a 500
// (DB NOT NULL) or — worse — silently writing a row that can never receive
// a password-reset link.

import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { registerRoutes } from "../server/routes";
import { db } from "../server/db";
import { doctors } from "../shared/schema";
import { ilike } from "drizzle-orm";

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (cond) {
    console.log("PASS:", msg);
  } else {
    console.error("FAIL:", msg);
    failures++;
  }
}

// Unique per-run prefix so re-runs (and parallel runs) never collide on the
// doctorId / email unique indexes, and cleanup can target only our rows.
const PREFIX = `apitest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

let baseUrl = "";
let httpServer: Server | null = null;
let token = "";

async function setup() {
  const app = express();
  app.use(express.json());
  const server = await registerRoutes(app);
  await new Promise<void>((res) =>
    server.listen(0, "127.0.0.1", () => res()),
  );
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  httpServer = server;

  const r = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "admin123" }),
  });
  if (!r.ok) {
    throw new Error(
      `admin login failed: ${r.status} ${await r.text()} — make sure ensureDefaultAdmin's seeded credentials (admin / admin123) haven't been changed.`,
    );
  }
  const body = (await r.json()) as { token: string };
  token = body.token;
}

async function teardown() {
  if (httpServer) {
    await new Promise<void>((res) => httpServer!.close(() => res()));
  }
}

async function cleanup() {
  await db.delete(doctors).where(ilike(doctors.doctorId, `${PREFIX}%`));
}

async function postDoctor(body: Record<string, unknown>) {
  return fetch(`${baseUrl}/api/admin/doctors`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
}

async function putDoctor(id: number, body: Record<string, unknown>) {
  return fetch(`${baseUrl}/api/admin/doctors/${id}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
}

async function main() {
  await setup();
  try {
    const baseBody = {
      name: "API Test Expert",
      doctorId: `${PREFIX}-A`,
      expertType: "Therapist",
      password: "secret123",
    };

    // ---- POST /api/admin/doctors ----
    console.log("\n--- POST /api/admin/doctors ---");

    let r = await postDoctor({ ...baseBody });
    let body = (await r.json()) as { error?: string };
    assert(r.status === 400, `POST without email returns 400 (got ${r.status})`);
    assert(
      typeof body.error === "string" && body.error.toLowerCase().includes("email"),
      `POST without email returns an email-specific error message (got "${body.error}")`,
    );

    r = await postDoctor({ ...baseBody, email: "   " });
    body = await r.json();
    assert(r.status === 400, `POST with whitespace-only email returns 400 (got ${r.status})`);
    assert(
      typeof body.error === "string" && body.error.toLowerCase().includes("email"),
      "POST with whitespace email returns an email-specific error",
    );

    r = await postDoctor({ ...baseBody, email: "" });
    assert(r.status === 400, `POST with empty-string email returns 400 (got ${r.status})`);

    r = await postDoctor({ ...baseBody, email: "not-an-email" });
    body = await r.json();
    assert(r.status === 400, `POST with malformed email returns 400 (got ${r.status})`);
    assert(
      typeof body.error === "string" && body.error.toLowerCase().includes("valid"),
      `POST with malformed email returns "valid email" error (got "${body.error}")`,
    );

    r = await postDoctor({ ...baseBody, email: "missing-at-sign.example.com" });
    assert(
      r.status === 400,
      `POST with another malformed email shape returns 400 (got ${r.status})`,
    );

    const validEmail = `${PREFIX}-a@example.com`;
    r = await postDoctor({ ...baseBody, email: validEmail });
    const created = (await r.json()) as { id: number; email: string };
    assert(r.status === 201, `POST with valid email returns 201 (got ${r.status})`);
    assert(
      created.email === validEmail.toLowerCase(),
      `created doctor email is normalised + persisted (got "${created.email}")`,
    );
    assert(typeof created.id === "number", "created doctor has an integer id");

    // ---- PUT /api/admin/doctors/:id ----
    console.log("\n--- PUT /api/admin/doctors/:id ---");

    r = await putDoctor(created.id, { email: "" });
    assert(r.status === 400, `PUT with empty-string email returns 400 (got ${r.status})`);

    r = await putDoctor(created.id, { email: "   " });
    assert(r.status === 400, `PUT with whitespace-only email returns 400 (got ${r.status})`);

    r = await putDoctor(created.id, { email: "still-bad" });
    body = await r.json();
    assert(r.status === 400, `PUT with malformed email returns 400 (got ${r.status})`);
    assert(
      typeof body.error === "string" && body.error.toLowerCase().includes("valid"),
      `PUT with malformed email returns "valid email" error (got "${body.error}")`,
    );

    const newEmail = `${PREFIX}-a-updated@example.com`;
    r = await putDoctor(created.id, { email: newEmail });
    const updated = (await r.json()) as { email: string };
    assert(r.status === 200, `PUT with valid email returns 200 (got ${r.status})`);
    assert(
      updated.email === newEmail.toLowerCase(),
      `updated doctor email is normalised + persisted (got "${updated.email}")`,
    );

    // PUT WITHOUT the email field at all must NOT trip the required-email
    // guard — admins routinely edit other fields without changing the email.
    r = await putDoctor(created.id, { name: "API Test Expert (Renamed)" });
    assert(
      r.status === 200,
      `PUT without email field leaves the existing email untouched and returns 200 (got ${r.status})`,
    );
  } finally {
    await cleanup();
    await teardown();
  }

  console.log(failures ? `\nFAILED (${failures})` : "\nALL PASS");
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error("Unhandled error:", err);
  process.exit(1);
});
