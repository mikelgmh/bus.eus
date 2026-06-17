import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { apiRoutes } from "./routes";
import { startCronJobs } from "./cron";
import { runMigrations } from "./db/migrate";

await runMigrations();

const app = new Elysia()
    .use(cors())
    .get("/", () => "Bus App API")
    .get("/health", () => ({ status: "ok", uptime: process.uptime() }))
    .use(apiRoutes)
    .listen(3000);

startCronJobs();
console.log(`🦊 API running at http://localhost:3000`);
export type App = typeof app;
