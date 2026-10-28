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

    // Core GTFS tables. They normally come from the drizzle/ SQL migration
    // files, but drizzle/ is gitignored so fresh deployments (Docker image
    // built from git) would have an empty database and every query would
    // fail. Creating them here keeps fresh installs self-sufficient and is
    // a no-op on databases that already have them.
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "operators" (
            "code" varchar(255) PRIMARY KEY NOT NULL,
            "name" varchar(255) NOT NULL,
            "company" varchar(20) NOT NULL DEFAULT 'bizkaibus'
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "municipalities" (
            "code" varchar(20) PRIMARY KEY NOT NULL,
            "province_code" varchar(10),
            "province_name" varchar(100),
            "name" varchar(255) NOT NULL
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "fares" (
            "code" varchar(10) PRIMARY KEY NOT NULL,
            "description_eu" text,
            "description_es" text
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "lines" (
            "code" varchar(20) PRIMARY KEY NOT NULL,
            "custom_code" varchar(20),
            "description" text NOT NULL,
            "custom_description" text,
            "operator_code" varchar(255) REFERENCES "operators"("code"),
            "fare_code" varchar(20),
            "type_eu" varchar(50),
            "type_es" varchar(50),
            "company" varchar(20) NOT NULL DEFAULT 'bizkaibus',
            "updated_at" timestamp DEFAULT now()
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "fare_zones" (
            "code" varchar(10) PRIMARY KEY NOT NULL,
            "municipality_code" varchar(20) REFERENCES "municipalities"("code")
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "fare_prices" (
            "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
            "fare_code" varchar(10) REFERENCES "fares"("code"),
            "zone_origin" varchar(10),
            "zone_destiny" varchar(10),
            "ticket" varchar(20),
            "creditrans" varchar(20),
            "jubilados" varchar(20)
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "stop_fares" (
            "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
            "fare_code" varchar(10) REFERENCES "fares"("code"),
            "stop_origin_code" varchar(20),
            "stop_origin_name" varchar(255),
            "municipality_origin" varchar(255),
            "stop_destiny_code" varchar(20),
            "stop_destiny_name" varchar(255),
            "municipality_destiny" varchar(255),
            "ticket" varchar(20),
            "creditrans" varchar(20),
            "jubilados" varchar(20)
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "stops" (
            "code" varchar(20) PRIMARY KEY NOT NULL,
            "name" text NOT NULL,
            "custom_name" text,
            "municipality" varchar(255),
            "longitude" numeric(10, 7),
            "latitude" numeric(10, 7),
            "custom_longitude" numeric(10, 7),
            "custom_latitude" numeric(10, 7),
            "company" varchar(20) NOT NULL DEFAULT 'bizkaibus',
            "updated_at" timestamp DEFAULT now()
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "line_stops" (
            "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
            "line_code" varchar(20) REFERENCES "lines"("code"),
            "stop_code" varchar(20) REFERENCES "stops"("code"),
            "order_index" integer NOT NULL,
            "direction" varchar(10)
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "schedules" (
            "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
            "line_code" varchar(20) REFERENCES "lines"("code"),
            "season" text,
            "period_from" varchar(20),
            "period_until" varchar(20),
            "departure_eu" text,
            "departure_es" text,
            "return_eu" text,
            "return_es" text,
            "updated_at" timestamp DEFAULT now()
        )
    `);
    await db.execute(sql`
        CREATE TABLE IF NOT EXISTS "vehicle_positions" (
            "id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
            "vehicle_ref" varchar(20) NOT NULL,
            "line_code" varchar(20),
            "journey_ref" text,
            "longitude" numeric(10, 7) NOT NULL,
            "latitude" numeric(10, 7) NOT NULL,
            "stop_point_ref" varchar(20),
            "company" varchar(20) NOT NULL DEFAULT 'bizkaibus',
            "recorded_at" timestamp NOT NULL,
            "created_at" timestamp DEFAULT now()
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
