import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db } from "./index";
import { logger } from "../lib/logger";

export async function runMigrations() {
    logger.info("Running database migrations...");
    try {
        await migrate(db, { migrationsFolder: "drizzle" });
        logger.info("Migrations completed");
    } catch (e) {
        logger.warn(e, "Standard migration failed, trying drizzle-kit push...");
        try {
            const { spawnSync } = await import("child_process");
            const result = spawnSync("bunx", ["drizzle-kit", "push"], {
                cwd: process.cwd(),
                stdio: "inherit",
                env: { ...process.env },
            });
            if (result.status !== 0) {
                throw new Error(`drizzle-kit push exited with code ${result.status}`);
            }
            logger.info("Database synced via drizzle-kit push");
        } catch (e2) {
            logger.error(e2, "All migration strategies failed, continuing anyway");
        }
    }
}
