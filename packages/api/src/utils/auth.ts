import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin, bearer } from "better-auth/plugins";
import { db } from "../db";
import { user, session, account, verification } from "../db/schema/auth-schema";

const baseURL = Bun.env.BASE_URL || "http://localhost:3000";

export const auth = betterAuth({
    trustedOrigins: ["*"],
    database: drizzleAdapter(db, {
        provider: "pg",
        schema: { user, session, verification, account },
    }),
    baseURL,
    user: {
        changeEmail: { enabled: false },
    },
    session: {
        expiresIn: 60 * 60 * 24 * 60, // 60 days
        updateAge: 60 * 60 * 24, // refresh every 1 day
    },
    emailAndPassword: {
        enabled: true,
        autoSignIn: true,
        requireEmailVerification: false,
    },
    emailVerification: {
        sendOnSignUp: false,
        autoSignInAfterVerification: true,
    },
    plugins: [
        bearer(),
        admin({
            defaultRole: "user",
            adminUserIds: [],
        }),
    ],
});
