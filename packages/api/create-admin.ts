import { auth } from "./src/utils/auth";
import { db } from "./src/db";
import { user } from "./src/db/schema/auth-schema";
import { eq } from "drizzle-orm";

const email = process.argv[2];
const password = process.argv[3];
const name = process.argv[4] || "Admin";

if (!email || !password) {
    console.error("Uso: bun run create-admin.ts <email> <password> [nombre]");
    process.exit(1);
}

// Create user via better-auth API
const created = await auth.api.signUpEmail({
    body: { email, password, name },
});

if (!created || !created.user) {
    console.error("Error al crear el usuario");
    process.exit(1);
}

console.log(`Usuario creado: ${created.user.email} (id: ${created.user.id})`);

// Promote to admin
await db.update(user).set({ role: "admin" }).where(eq(user.email, email));
console.log(`Usuario ${email} promovido a admin.`);
