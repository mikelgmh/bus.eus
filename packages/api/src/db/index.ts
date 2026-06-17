import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

const connectionString = process.env.DATABASE_URL || "postgresql://busapp:busapp@localhost:5432/bus-app";
const client = postgres(connectionString);
export const db = drizzle(client);
