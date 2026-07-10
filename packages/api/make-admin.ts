import { db } from "./src/db";
import { user } from "./src/db/schema/auth-schema";
import { eq } from "drizzle-orm";

async function makeAdmin(email: string) {
    const result = await db.update(user).set({ role: "admin" }).where(eq(user.email, email));
    console.log(`Usuario ${email} actualizado a admin. Filas afectadas: ${result.rowCount ?? 0}`);
}

const email = process.argv[2];
if (!email) {
    console.error("Uso: bun run make-admin.ts <email>");
    process.exit(1);
}

await makeAdmin(email);
