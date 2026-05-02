// Regression tests for the "every expert always has an email" invariant.
// Run with: npx tsx scripts/test-doctor-email-backfill.ts
//
// Covers:
//   1. storage.backfillDoctorEmails — NULL/empty rows get a collision-free
//      synthetic placeholder; real-email rows are left untouched; subsequent
//      runs are idempotent.
//   2. storage.seedDoctors — a demo expert whose email got rewritten to the
//      synthetic placeholder gets restored to the real seeded address on the
//      next boot, so the documented demo login + password-reset still work.
//
// We touch only rows we created (DOC-TEST-* + the DOC-SARAH-001 demo row,
// whose original email is captured and restored). The doctors.email column
// is NOT NULL in production; we drop+re-add the constraint inside this run
// so we can exercise the legacy-NULL path the backfill is designed for.

import {
  storage,
  SYNTHETIC_DOCTOR_EMAIL_DOMAIN,
  isSyntheticDoctorEmail,
} from "../server/storage";
import { db } from "../server/db";
import { doctors } from "../shared/schema";
import { eq, inArray, sql } from "drizzle-orm";

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (cond) {
    console.log("PASS:", msg);
  } else {
    console.error("FAIL:", msg);
    failures++;
  }
}

const TEST_DOC_IDS = [
  "DOC-TEST-NULL-001",
  "DOC-TEST-EMPTY-002",
  "DOC-TEST-COLLIDE-003",
  "DOC-TEST-COLLIDE-OWNER",
  "DOC-TEST-REAL-004",
];

async function cleanupTestRows() {
  await db.delete(doctors).where(inArray(doctors.doctorId, TEST_DOC_IDS));
}

async function runBackfillTests() {
  console.log("\n--- backfillDoctorEmails ---");
  await cleanupTestRows();

  // The DB column is NOT NULL in prod; drop temporarily so we can simulate a
  // pre-existing legacy row that the back-fill is meant to clean up.
  await db.execute(sql`ALTER TABLE doctors ALTER COLUMN email DROP NOT NULL`);
  try {
    // Pre-create a row that already owns the synthetic candidate for
    // doctorId DOC-TEST-COLLIDE-003. The backfill must avoid colliding
    // with it and pick the suffix-1 alternative.
    const collisionTaken = `doc-test-collide-003@${SYNTHETIC_DOCTOR_EMAIL_DOMAIN}`;
    await db.insert(doctors).values({
      name: "Collision Owner",
      doctorId: "DOC-TEST-COLLIDE-OWNER",
      expertType: "Therapist",
      email: collisionTaken,
    });

    // NULL email — the canonical legacy case.
    await db.insert(doctors).values({
      name: "Null Email Doctor",
      doctorId: "DOC-TEST-NULL-001",
      expertType: "Therapist",
      email: null as unknown as string,
    });

    // Empty-string email — the other shape backfillDoctorEmails treats as
    // missing (or(isNull, eq("")) in the WHERE).
    await db.insert(doctors).values({
      name: "Empty Email Doctor",
      doctorId: "DOC-TEST-EMPTY-002",
      expertType: "Therapist",
      email: "",
    });

    // Collision row: needs back-fill, but its synthetic candidate is taken.
    await db.insert(doctors).values({
      name: "Collision Doctor",
      doctorId: "DOC-TEST-COLLIDE-003",
      expertType: "Therapist",
      email: null as unknown as string,
    });

    // Control row with a real email — must be left untouched.
    await db.insert(doctors).values({
      name: "Real Email Doctor",
      doctorId: "DOC-TEST-REAL-004",
      expertType: "Therapist",
      email: "doc-test-real-004@example.com",
    });

    await storage.backfillDoctorEmails();

    const [nullRow] = await db
      .select()
      .from(doctors)
      .where(eq(doctors.doctorId, "DOC-TEST-NULL-001"));
    const expectedNullEmail = `doc-test-null-001@${SYNTHETIC_DOCTOR_EMAIL_DOMAIN}`;
    assert(
      nullRow?.email === expectedNullEmail,
      `NULL email row backfilled with synthetic address (got "${nullRow?.email}", expected "${expectedNullEmail}")`,
    );
    assert(
      isSyntheticDoctorEmail(nullRow?.email),
      "backfilled NULL email is recognised as synthetic by isSyntheticDoctorEmail",
    );

    const [emptyRow] = await db
      .select()
      .from(doctors)
      .where(eq(doctors.doctorId, "DOC-TEST-EMPTY-002"));
    const expectedEmptyEmail = `doc-test-empty-002@${SYNTHETIC_DOCTOR_EMAIL_DOMAIN}`;
    assert(
      emptyRow?.email === expectedEmptyEmail,
      `empty email row backfilled with synthetic address (got "${emptyRow?.email}", expected "${expectedEmptyEmail}")`,
    );

    const [collideRow] = await db
      .select()
      .from(doctors)
      .where(eq(doctors.doctorId, "DOC-TEST-COLLIDE-003"));
    const expectedCollideEmail = `doc-test-collide-003-1@${SYNTHETIC_DOCTOR_EMAIL_DOMAIN}`;
    assert(
      collideRow?.email === expectedCollideEmail,
      `collision row backfilled with suffix-1 alternative (got "${collideRow?.email}", expected "${expectedCollideEmail}")`,
    );

    const [realRow] = await db
      .select()
      .from(doctors)
      .where(eq(doctors.doctorId, "DOC-TEST-REAL-004"));
    assert(
      realRow?.email === "doc-test-real-004@example.com",
      `real-email row left untouched (got "${realRow?.email}")`,
    );

    // Idempotent — running again must NOT churn the synthetic addresses.
    await storage.backfillDoctorEmails();
    const [nullRowAfter] = await db
      .select()
      .from(doctors)
      .where(eq(doctors.doctorId, "DOC-TEST-NULL-001"));
    assert(
      nullRowAfter?.email === nullRow?.email,
      "backfillDoctorEmails is idempotent (synthetic email unchanged on second run)",
    );
  } finally {
    await db.execute(sql`ALTER TABLE doctors ALTER COLUMN email SET NOT NULL`);
    await cleanupTestRows();
  }
}

async function runSeedDoctorsTest() {
  console.log("\n--- seedDoctors restores synthetic placeholder ---");

  // Make sure the demo doctors exist (idempotent — no-op if seedDoctors
  // already ran during boot).
  await storage.seedDoctors();

  const SARAH_ID = "DOC-SARAH-001";
  const SARAH_EMAIL = "sarah@imperfectly.co";

  const [sarahBefore] = await db
    .select()
    .from(doctors)
    .where(eq(doctors.doctorId, SARAH_ID));
  assert(
    !!sarahBefore,
    `seeded demo expert ${SARAH_ID} exists (pre-condition for test)`,
  );
  if (!sarahBefore) return;

  const originalEmail = sarahBefore.email;
  const placeholder = `doc-sarah-001@${SYNTHETIC_DOCTOR_EMAIL_DOMAIN}`;
  await db
    .update(doctors)
    .set({ email: placeholder })
    .where(eq(doctors.id, sarahBefore.id));

  try {
    await storage.seedDoctors();

    const [sarahAfter] = await db
      .select()
      .from(doctors)
      .where(eq(doctors.doctorId, SARAH_ID));
    assert(
      sarahAfter?.email === SARAH_EMAIL,
      `seedDoctors replaces synthetic placeholder with real demo email (got "${sarahAfter?.email}", expected "${SARAH_EMAIL}")`,
    );
  } finally {
    // Restore whatever the original email was so the dev DB isn't mutated
    // by running this script.
    await db
      .update(doctors)
      .set({ email: originalEmail })
      .where(eq(doctors.id, sarahBefore.id));
  }
}

async function main() {
  try {
    await runBackfillTests();
    await runSeedDoctorsTest();
  } catch (err) {
    console.error("Unhandled error during test run:", err);
    failures++;
  }
  console.log(failures ? `\nFAILED (${failures})` : "\nALL PASS");
  process.exit(failures ? 1 : 0);
}

main();
