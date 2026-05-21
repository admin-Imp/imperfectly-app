CREATE TABLE IF NOT EXISTS "storage_snapshots" (
	"id" serial PRIMARY KEY NOT NULL,
	"snapshot_date" text NOT NULL,
	"total_bytes" bigint NOT NULL,
	"object_count" integer NOT NULL,
	"by_prefix" jsonb NOT NULL,
	"captured_at" timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "storage_snapshots_snapshot_date_unique" UNIQUE("snapshot_date")
);
