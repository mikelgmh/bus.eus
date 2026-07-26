import { Elysia } from "elysia";
import { adminMiddleware } from "../middlewares/admin-middleware";
import { getAllProviders } from "../providers/registry";
import { db } from "../db";
import { lines, operators, stops, notices } from "../db/schema";
import { eq, sql } from "drizzle-orm";
import { cache } from "../services/cache";
import { logger } from "../lib/logger";
import { getRecentLogs } from "../lib/log-buffer";

export const adminRoutes = new Elysia({ prefix: "/api/admin" })
    .onBeforeHandle(async (c) => {
        const result = await adminMiddleware(c);
        if (result && "error" in result) {
            c.set.status = (result as any).error === "No autorizado" ? 401 : 403;
            return result;
        }
    })
    .get("/stats", async () => {
        const [lineCount] = await db.select({ count: sql<number>`count(*)` }).from(lines);
        const [stopCount] = await db.select({ count: sql<number>`count(*)` }).from(stops);
        const [operatorCount] = await db.select({ count: sql<number>`count(*)` }).from(operators);
        const companies = await db.select({ company: lines.company }).from(lines).groupBy(lines.company);
        const vehiclePositions = cache.get("vehiclePositions");
        return {
            lines: Number(lineCount?.count ?? 0),
            stops: Number(stopCount?.count ?? 0),
            operators: Number(operatorCount?.count ?? 0),
            companies: companies.map((c) => c.company).filter(Boolean),
            vehiclePositions: Array.isArray(vehiclePositions) ? vehiclePositions.length : 0,
            uptime: process.uptime(),
        };
    })
    .get("/providers", async () => {
        const providers = getAllProviders();
        return providers.map((p) => ({
            id: p.id,
            name: p.name,
        }));
    })
    .post("/sync/:company", async ({ params: { company } }) => {
        const providers = getAllProviders();
        const provider = providers.find((p) => p.id === company);
        if (!provider) return { error: "Compañía no encontrada" };

        logger.info("Admin sync triggered for %s", company);

        await provider.syncLines().catch((e) => logger.error(e, "Sync lines failed for %s", company));
        await provider.syncStops().catch((e) => logger.error(e, "Sync stops failed for %s", company));

        return { success: true, company };
    })
    .post("/sync", async () => {
        const providers = getAllProviders();
        logger.info("Admin full sync triggered");
        const results: Record<string, string> = {};
        for (const p of providers) {
            results[p.id] = "pending";
            try {
                await p.syncLines();
                await p.syncStops();
                results[p.id] = "ok";
            } catch (e) {
                results[p.id] = "error";
                logger.error(e, "Sync failed for %s", p.id);
            }
        }
        return { success: true, results };
    })
    .get("/sync/:company/stream", async ({ params: { company } }) => {
        const provider = getAllProviders().find((p) => p.id === company);
        if (!provider) return { error: "Compañía no encontrada" };

        const encoder = new TextEncoder();
        const stream = new ReadableStream({
            async start(controller) {
                const send = (type: string, message: string, data?: unknown) => {
                    try {
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, message, data, timestamp: new Date().toISOString() })}\n\n`));
                    } catch {
                        // Stream may have been closed by client during long operations
                    }
                };

                const countForCompany = (table: any) =>
                    db.select({ count: sql<number>`count(*)` }).from(table).where(sql`${table.company} = ${company}` as any).then((r) => Number(r[0]?.count ?? 0));

                try {
                    send("start", `Iniciando sincronización de ${provider.name} (${provider.id})...`);

                    const linesBefore = await countForCompany(lines);
                    send("info", `Líneas actuales en BD: ${linesBefore}`);
                    send("info", "Sincronizando líneas...");
                    await provider.syncLines();
                    const linesAfter = await countForCompany(lines);
                    const linesDiff = linesAfter - linesBefore;
                    if (linesDiff > 0) send("success", `Líneas: ${linesBefore} → ${linesAfter} (+${linesDiff} añadidas)`);
                    else if (linesDiff < 0) send("success", `Líneas: ${linesBefore} → ${linesAfter} (${linesDiff} eliminadas)`);
                    else send("info", `Líneas: ${linesBefore} → ${linesAfter} (sin cambios)`);

                    const stopsBefore = await countForCompany(stops);
                    send("info", `Paradas actuales en BD: ${stopsBefore}`);
                    send("info", "Sincronizando paradas...");
                    await provider.syncStops();
                    const stopsAfter = await countForCompany(stops);
                    const stopsDiff = stopsAfter - stopsBefore;
                    if (stopsDiff > 0) send("success", `Paradas: ${stopsBefore} → ${stopsAfter} (+${stopsDiff} añadidas)`);
                    else if (stopsDiff < 0) send("success", `Paradas: ${stopsBefore} → ${stopsAfter} (${stopsDiff} eliminadas)`);
                    else send("info", `Paradas: ${stopsBefore} → ${stopsAfter} (sin cambios)`);

                    const noCoords = await db.select({ count: sql<number>`count(*)` }).from(stops)
                        .where(sql`${stops.company} = ${company} AND (latitude IS NULL OR longitude IS NULL)` as any).then((r) => Number(r[0]?.count ?? 0));
                    if (noCoords > 0) send("warn", `${noCoords} paradas sin coordenadas (no aparecerán en el mapa)`);

                    send("done", `Sincronización de ${provider.name} completada`);
                } catch (e: any) {
                    logger.error(e, "Sync failed for %s", provider.id);
                    send("error", `Error: ${e?.message || "Error desconocido"}`);
                    send("done", "Sincronización finalizada con errores");
                } finally {
                    controller.close();
                }
            },
        });

        return new Response(stream, {
            headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                Connection: "keep-alive",
            },
        });
    })
    .get("/sync/stream", async () => {
        const providers = getAllProviders();
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
            async start(controller) {
                const send = (type: string, message: string, data?: unknown) => {
                    try {
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, message, data, timestamp: new Date().toISOString() })}\n\n`));
                    } catch {
                        // Stream may have been closed by client during long operations
                    }
                };

                send("start", "Iniciando sincronización completa...");

                for (const p of providers) {
                    const company = p.id;
                    send("section", `[${p.name}]`);

                    const linesBefore = await db.select({ count: sql<number>`count(*)` }).from(lines).where(sql`${lines.company} = ${company}` as any).then((r) => Number(r[0]?.count ?? 0));
                    send("info", `[${p.name}] Líneas actuales: ${linesBefore}`);
                    try {
                        await p.syncLines();
                        const linesAfter = await db.select({ count: sql<number>`count(*)` }).from(lines).where(sql`${lines.company} = ${company}` as any).then((r) => Number(r[0]?.count ?? 0));
                        const linesDiff = linesAfter - linesBefore;
                        if (linesDiff > 0) send("success", `[${p.name}] Líneas: ${linesBefore} → ${linesAfter} (+${linesDiff})`);
                        else if (linesDiff < 0) send("success", `[${p.name}] Líneas: ${linesBefore} → ${linesAfter} (${linesDiff})`);
                        else send("info", `[${p.name}] Líneas: sin cambios (${linesAfter})`);
                    } catch (e: any) {
                        logger.error(e, "Sync lines failed for %s", p.id);
                        send("error", `[${p.name}] Error en líneas: ${e?.message || "Error desconocido"}`);
                    }

                    const stopsBefore = await db.select({ count: sql<number>`count(*)` }).from(stops).where(sql`${stops.company} = ${company}` as any).then((r) => Number(r[0]?.count ?? 0));
                    send("info", `[${p.name}] Paradas actuales: ${stopsBefore}`);
                    try {
                        await p.syncStops();
                        const stopsAfter = await db.select({ count: sql<number>`count(*)` }).from(stops).where(sql`${stops.company} = ${company}` as any).then((r) => Number(r[0]?.count ?? 0));
                        const stopsDiff = stopsAfter - stopsBefore;
                        if (stopsDiff > 0) send("success", `[${p.name}] Paradas: ${stopsBefore} → ${stopsAfter} (+${stopsDiff})`);
                        else if (stopsDiff < 0) send("success", `[${p.name}] Paradas: ${stopsBefore} → ${stopsAfter} (${stopsDiff})`);
                        else send("info", `[${p.name}] Paradas: sin cambios (${stopsAfter})`);
                    } catch (e: any) {
                        logger.error(e, "Sync stops failed for %s", p.id);
                        send("error", `[${p.name}] Error en paradas: ${e?.message || "Error desconocido"}`);
                    }

                    const noCoords = await db.select({ count: sql<number>`count(*)` }).from(stops)
                        .where(sql`${stops.company} = ${company} AND (latitude IS NULL OR longitude IS NULL)` as any).then((r) => Number(r[0]?.count ?? 0));
                    if (noCoords > 0) send("warn", `[${p.name}] ${noCoords} paradas sin coordenadas`);
                }

                send("done", "Sincronización completa finalizada");
                controller.close();
            },
        });

        return new Response(stream, {
            headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                Connection: "keep-alive",
            },
        });
    })
    .put("/lines/:code", async ({ params: { code }, body }) => {
        const { customCode, customDescription } = body as any;
        const [line] = await db.select().from(lines).where(eq(lines.code, code)).limit(1);
        if (!line) return { error: "Línea no encontrada" };
        await db.update(lines).set({
            customCode: customCode || null,
            customDescription: customDescription || null,
            updatedAt: new Date(),
        }).where(eq(lines.code, code));
        return { success: true };
    })
    .get("/lines", async ({ query }) => {
        const page = parseInt(query.page as string) || 1;
        const limit = Math.min(parseInt(query.limit as string) || 10, 200);
        const offset = (page - 1) * limit;
        const search = query.search as string | undefined;
        const company = query.company as string | undefined;

        const base = db.select({
            code: lines.code,
            customCode: lines.customCode,
            description: lines.description,
            customDescription: lines.customDescription,
            operator: operators.name,
            company: lines.company,
        }).from(lines).leftJoin(operators, sql`${operators.code} = ${lines.operatorCode}`);

        let countBase = sql`SELECT count(*) FROM ${lines} LEFT JOIN ${operators} ON ${operators.code} = ${lines.operatorCode}`;
        let conditions = sql`TRUE`;

        if (company) conditions = sql`${conditions} AND ${lines.company} = ${company}`;
        if (search) conditions = sql`${conditions} AND (${lines.code} ILIKE ${'%' + search + '%'} OR ${lines.description} ILIKE ${'%' + search + '%'})`;

        const [totalResult] = await db.execute(sql`SELECT count(*)::int as count FROM ${lines} LEFT JOIN ${operators} ON ${operators.code} = ${lines.operatorCode} WHERE ${conditions}`);
        const total = Number((totalResult as any)?.count || 0);

        const data = await base.where(conditions).limit(limit).offset(offset);
        return { data, total, page, totalPages: Math.ceil(total / limit) };
    })
    .get("/stops", async ({ query }) => {
        const page = parseInt(query.page as string) || 1;
        const limit = Math.min(parseInt(query.limit as string) || 10, 500);
        const offset = (page - 1) * limit;
        const search = query.search as string | undefined;

        let conditions = sql`TRUE`;
        if (search) conditions = sql`(${stops.name} ILIKE ${'%' + search + '%'} OR ${stops.code} ILIKE ${'%' + search + '%'})`;

        const [totalResult] = await db.execute(sql`SELECT count(*)::int as count FROM ${stops} WHERE ${conditions}`);
        const total = Number((totalResult as any)?.count || 0);

        const data = await db.select().from(stops).where(conditions).limit(limit).offset(offset);
        return { data, total, page, totalPages: Math.ceil(total / limit) };
    })
    .delete("/data", async () => {
        logger.warn("Admin triggered full data wipe");
        await db.execute(sql`DELETE FROM line_stops`);
        await db.execute(sql`DELETE FROM stop_fares`);
        await db.execute(sql`DELETE FROM fare_prices`);
        await db.execute(sql`DELETE FROM schedules`);
        await db.execute(sql`DELETE FROM vehicle_positions`);
        await db.execute(sql`DELETE FROM stops`);
        await db.execute(sql`DELETE FROM lines`);
        await db.execute(sql`DELETE FROM operators`);
        await db.execute(sql`DELETE FROM fares`);
        cache.clear();
        logger.info("Full data wipe completed");
        return { success: true };
    })
    .get("/logs", async () => {
        return getRecentLogs();
    })
    .get("/status", async () => {
        const vehicleCount = cache.get("vehiclePositions");
        return {
            status: "ok",
            uptime: process.uptime(),
            cachedVehicles: Array.isArray(vehicleCount) ? vehicleCount.length : 0,
            timestamp: new Date().toISOString(),
        };
    })
    .get("/notices", async () => {
        const data = await db.select().from(notices).orderBy(sql`${notices.createdAt} desc`);
        return { data };
    })
    .post("/notices", async ({ body }) => {
        const { title, message, type, active, startDate, endDate } = body as any;
        const [notice] = await db.insert(notices).values({
            title,
            message,
            type: type || "info",
            active: active ?? true,
            startDate: new Date(startDate),
            endDate: endDate ? new Date(endDate) : null,
        }).returning();
        return { success: true, notice };
    })
    .put("/notices/:id", async ({ params: { id }, body }) => {
        const { title, message, type, active, startDate, endDate } = body as any;
        const [notice] = await db.update(notices).set({
            title,
            message,
            type,
            active,
            startDate: new Date(startDate),
            endDate: endDate ? new Date(endDate) : null,
            updatedAt: new Date(),
        }).where(eq(notices.id, Number(id))).returning();
        return { success: true, notice };
    })
    .delete("/notices/:id", async ({ params: { id } }) => {
        await db.delete(notices).where(eq(notices.id, Number(id)));
        return { success: true };
    });
