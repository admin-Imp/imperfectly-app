// Authz regression test for the owner-scoped push-token delete.
//
// Reproduces the broken-access-control finding from the code review:
// before the fix, DELETE /api/users/me/push-token deleted by raw token only,
// so any authenticated user who learned another user's Expo token could
// revoke that user's notifications. The route now calls
// storage.deleteUserPushTokenForUser(userId, token), which scopes the WHERE
// clause to BOTH userId AND token.
//
// This test exercises the storage layer directly against the live DB so it
// would catch any future regression in the underlying SQL (e.g. someone
// dropping the userId predicate). The HTTP route is a thin pass-through.

import { storage } from "../server/storage";
import { db } from "../server/db";
import { users, userPushTokens } from "../shared/schema";
import { eq } from "drizzle-orm";

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (cond) {
    console.log("PASS:", msg);
  } else {
    console.error("FAIL:", msg);
    failures++;
  }
}

async function makeUser(suffix: string) {
  const [u] = await db
    .insert(users)
    .values({
      email: `pushauthz-${suffix}-${Date.now()}@test.invalid`,
      password: "x",
      fullName: `Push Authz Test ${suffix}`,
      phone: `+10000000${suffix.charCodeAt(0)}`,
      role: "patient",
    })
    .returning();
  return u;
}

async function main() {
  const userA = await makeUser("a");
  const userB = await makeUser("b");
  const tokenA = `ExponentPushToken[authzA-${Date.now()}]`;
  const tokenB = `ExponentPushToken[authzB-${Date.now()}]`;

  try {
    await storage.upsertUserPushToken(userA.id, tokenA, "ios");
    await storage.upsertUserPushToken(userB.id, tokenB, "ios");

    // Cross-user delete attempt: userA tries to revoke userB's token.
    const crossDelete = await storage.deleteUserPushTokenForUser(userA.id, tokenB);
    assert(crossDelete === false, "userA cannot delete userB's token (returns false)");

    const stillThere = await storage.getUserPushTokens(userB.id);
    assert(stillThere.includes(tokenB), "userB's token is still in storage after cross-user delete attempt");

    // Owner-scoped delete: userA revokes their own token. Must succeed.
    const ownDelete = await storage.deleteUserPushTokenForUser(userA.id, tokenA);
    assert(ownDelete === true, "user can delete their own token");

    const aTokens = await storage.getUserPushTokens(userA.id);
    assert(!aTokens.includes(tokenA), "userA's token is gone after own-delete");

    // Idempotent: delete-of-already-deleted token returns false, doesn't throw.
    const repeatDelete = await storage.deleteUserPushTokenForUser(userA.id, tokenA);
    assert(repeatDelete === false, "deleting an already-deleted token returns false (idempotent)");

    // Empty inputs: defensive — never delete on missing userId or token.
    const noUser = await storage.deleteUserPushTokenForUser("", tokenB);
    const noToken = await storage.deleteUserPushTokenForUser(userB.id, "");
    assert(noUser === false, "empty userId is rejected (returns false)");
    assert(noToken === false, "empty token is rejected (returns false)");

    const stillThere2 = await storage.getUserPushTokens(userB.id);
    assert(stillThere2.includes(tokenB), "userB's token survived the empty-input calls");
  } finally {
    // Cleanup — remove the test rows so we don't leave junk in the DB.
    await db.delete(userPushTokens).where(eq(userPushTokens.userId, userA.id));
    await db.delete(userPushTokens).where(eq(userPushTokens.userId, userB.id));
    await db.delete(users).where(eq(users.id, userA.id));
    await db.delete(users).where(eq(users.id, userB.id));
  }

  console.log(failures ? `FAILED (${failures})` : "ALL PASS");
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error("Unhandled error:", err);
  process.exit(1);
});
