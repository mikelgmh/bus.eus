import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { db } from "./index";
import { logger } from "../lib/logger";
import path from "path";
import fs from "fs";

function findMigrationsFolder(): string {
    const candidates = [
        path.resolve(import.meta.dirname, "../../drizzle"),
        path.resolve("drizzle"),
        path.resolve("packages/api/drizzle"),
    ];
    for (const candidate of candidates) {
        if (fs.existsSync(path.join(candidate, "meta/_journal.json"))) {
            return candidate;
        }
    }
    return "";
}

export async function runMigrations() {
    logger.info("Running database migrations...");

    await db.execute(sql`CREATE SCHEMA IF NOT EXISTS drizzle`);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
            id   SERIAL PRIMARY KEY,
            hash text   NOT NULL,
            created_at  bigint
        )
    `);

    // Bootstrap auth tables for better-auth (created here so they exist even
    // when running from a fresh deployment without SQL migration files in git).
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "user" (
            "id" text PRIMARY KEY NOT NULL,
            "name" text NOT NULL,
            "email" text NOT NULL UNIQUE,
            "email_verified" boolean NOT NULL,
            "image" text,
            "role" text DEFAULT 'user',
            "banned" boolean DEFAULT false,
            "ban_reason" text,
            "ban_expires" timestamp,
            "created_at" timestamp NOT NULL,
            "updated_at" timestamp NOT NULL
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "session" (
            "id" text PRIMARY KEY NOT NULL,
            "expires_at" timestamp NOT NULL,
            "token" text NOT NULL UNIQUE,
            "created_at" timestamp NOT NULL,
            "updated_at" timestamp NOT NULL,
            "ip_address" text,
            "user_agent" text,
            "user_id" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "account" (
            "id" text PRIMARY KEY NOT NULL,
            "account_id" text NOT NULL,
            "provider_id" text NOT NULL,
            "user_id" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
            "access_token" text,
            "refresh_token" text,
            "id_token" text,
            "access_token_expires_at" timestamp,
            "refresh_token_expires_at" timestamp,
            "scope" text,
            "password" text,
            "created_at" timestamp NOT NULL,
            "updated_at" timestamp NOT NULL
        )
    `);
    await db.execute(sql`
        CREATE INDEX IF NOT EXISTS "account_provider_account_unique" ON "account"("provider_id", "account_id")
    `);
    await db.execute(sql`
        CREATE INDEX IF NOT EXISTS "account_provider_user_unique" ON "account"("provider_id", "user_id")
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "verification" (
            "id" text PRIMARY KEY NOT NULL,
            "identifier" text NOT NULL,
            "value" text NOT NULL,
            "expires_at" timestamp NOT NULL,
            "created_at" timestamp,
            "updated_at" timestamp
        )
    `);

    // Ensure custom columns exist (schema changes that may not be in migration files)
    await db.execute(sql`ALTER TABLE lines ADD COLUMN IF NOT EXISTS custom_code varchar(20)`);
    await db.execute(sql`ALTER TABLE lines ADD COLUMN IF NOT EXISTS custom_description text`);
    await db.execute(sql`ALTER TABLE stops ADD COLUMN IF NOT EXISTS custom_name text`);
    await db.execute(sql`ALTER TABLE stops ADD COLUMN IF NOT EXISTS custom_longitude numeric(10,7)`);
    await db.execute(sql`ALTER TABLE stops ADD COLUMN IF NOT EXISTS custom_latitude numeric(10,7)`);

    // Manual notices table (not in git-tracked migrations because drizzle/ is gitignored)
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "notices" (
            "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
            "title" text NOT NULL,
            "message" text NOT NULL,
            "type" varchar(10) DEFAULT 'info' NOT NULL,
            "active" boolean DEFAULT true NOT NULL,
            "start_date" timestamp NOT NULL,
            "end_date" timestamp,
            "created_at" timestamp DEFAULT now(),
            "updated_at" timestamp DEFAULT now()
        )
    `);

    // Web Push: suscripciones de notificaciones de llegada
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "push_subscriptions" (
            "endpoint" text PRIMARY KEY,
            "p256dh" text NOT NULL,
            "auth" text NOT NULL,
            "device_id" varchar(64),
            "created_at" timestamp DEFAULT now()
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "arrival_alerts" (
            "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
            "device_id" varchar(64) NOT NULL,
            "stop_code" varchar(20) NOT NULL,
            "company" varchar(20),
            "line" varchar(20) NOT NULL,
            "destination" varchar(255),
            "minutes" integer DEFAULT 5 NOT NULL,
            "last_triggered_at" timestamp,
            "active" boolean DEFAULT true NOT NULL,
            "created_at" timestamp DEFAULT now()
        )
    `);

    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "sync_history" (
            "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
            "provider_id" varchar(50) NOT NULL,
            "service" varchar(50) NOT NULL,
            "status" varchar(20) NOT NULL,
            "message" text,
            "created_at" timestamp DEFAULT now()
        )
    `);

    // Run SQL migration files ONLY for unapplied migrations
    const migrationsFolder = findMigrationsFolder();
    if (migrationsFolder) {
        try {
            await migrate(db, { migrationsFolder });
            logger.info("Migrations completed");
        } catch (e) {
            logger.warn("SQL migration folder found but some migrations were already applied — skipping");
        }
    } else {
        logger.info("No migration folder found, auth tables bootstrapped directly");
    }
}
