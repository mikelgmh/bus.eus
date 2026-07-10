import type { Context } from "elysia";
import { auth } from "../utils/auth";

export async function adminMiddleware(c: Context) {
    const session = await auth.api.getSession({ headers: c.request.headers });
    if (!session) {
        c.set.status = 401;
        return { error: "No autorizado" };
    }
    if (session.user.role !== "admin") {
        c.set.status = 403;
        return { error: "Acceso denegado: se requiere rol admin" };
    }
    return { user: session.user, session: session.session };
}
