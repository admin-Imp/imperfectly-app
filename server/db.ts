import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@shared/schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
export const db = drizzle(pool, { schema });

/** Drizzle transaction type, derived from the `db` instance so it stays in
 *  sync with the exact schema/driver generics without manual re-declaration.
 *  Pass as an optional `tx?: DbOrTx` to storage methods or `enqueueEvent()`
 *  so business writes and outbox inserts can share a single DB transaction
 *  (transactional outbox pattern). */
export type DbOrTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
