import { Elysia } from "elysia";
import { adminMiddleware } from "../middlewares/admin-middleware";
import { getAllProviders } from "../providers/registry";
import { db } from "../db";
import { lines, operators, stops, notices, lineStops, syncHistory } from "../db/schema";
import { eq, sql, desc } from "drizzle-orm";
import { cache } from "../services/cache";
import { logger } from "../lib/logger";
import { getRecentLogs } from "../lib/log-buffer";
import { recordSync } from "../services/sync";
import { syncOtpFeeds, syncOtpFeedsAndMaybeRebuild, getOtpStatus, isOtpReachable } from "../services/otp";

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
            color: p.color,
            url: p.url,
        }));
    })
    .get("/companies", async () => {
        const providers = getAllProviders();
        const lineCounts = await db.select({ company: lines.company, count: sql<number>`count(*)` }).from(lines).groupBy(lines.company);
        const stopCounts = await db.select({ company: stops.company, count: sql<number>`count(*)` }).from(stops).groupBy(stops.company);
        const lineCountMap = new Map(lineCounts.map((c) => [c.company, Number(c.count)]));
        const stopCountMap = new Map(stopCounts.map((c) => [c.company, Number(c.count)]));
        return providers.map((p) => ({
            id: p.id,
            name: p.name,
            color: p.color,
            url: p.url,
            lines: lineCountMap.get(p.id) ?? 0,
            stops: stopCountMap.get(p.id) ?? 0,
        }));
    })
    .post("/sync/:company", async ({ params: { company }, set }) => {
        const providers = getAllProviders();
        const provider = providers.find((p) => p.id === company);
        if (!provider) {
            set.status = 404;
            return { success: false, error: "Compañía no encontrada" };
        }

        logger.info("Admin sync triggered for %s", company);

        try {
            await provider.syncLines();
            await provider.syncStops();
            await recordSync(company, "gtfs", "success");
            return { success: true, company };
        } catch (e: any) {
            logger.error(e, "Sync failed for %s", company);
            await recordSync(company, "gtfs", "error", e?.message);
            set.status = 500;
            return { success: false, error: e?.message || "Error desconocido", company };
        }
    })
.post("/sync/:company/:service", async ({ params: { company, service }, set }) => {
        const provider = getAllProviders().find((p) => p.id === company);
        if (!provider) {
            set.status = 404;
            return { success: false, error: "Compañía no encontrada" };
        }

        logger.info("Admin %s sync triggered for %s", service, company);

        const serviceMap: Record<string, string> = { gtfs: "gtfs", vehicles: "vehicles", alerts: "alerts", trips: "trips" };
        const historyService = serviceMap[service];
        if (!historyService) {
            set.status = 400;
            return { success: false, error: "Servicio no válido" };
        }

        try {
            switch (service) {
                case "gtfs":
                    await provider.syncLines();
                    await provider.syncStops();
                    break;
                case "vehicles":
                    await provider.syncVehiclePositions();
                    break;
                case "alerts":
                    await provider.syncAlerts();
                    break;
                case "trips":
                    await provider.syncTripUpdates();
                    break;
            }
            await recordSync(company, historyService, "success");
            return { success: true, company, service };
        } catch (e: any) {
            logger.error(e, "Admin %s sync failed for %s", service, company);
            await recordSync(company, historyService, "error", e?.message);
            set.status = 500;
            return { success: false, error: e?.message || "Error desconocido", company, service };
        }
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
                await recordSync(p.id, "gtfs", "success");
                results[p.id] = "ok";
            } catch (e: any) {
                results[p.id] = "error";
                logger.error(e, "Sync failed for %s", p.id);
                await recordSync(p.id, "gtfs", "error", e?.message);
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

                    await recordSync(company, "gtfs", "success");
                    send("done", `Sincronización de ${provider.name} completada`);
                } catch (e: any) {
                    logger.error(e, "Sync failed for %s", provider.id);
                    await recordSync(company, "gtfs", "error", e?.message);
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
                    let gtfsSuccess = true;
                    let gtfsError = "";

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
                        gtfsSuccess = false;
                        gtfsError = e?.message || "Error en líneas";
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
                        gtfsSuccess = false;
                        gtfsError = e?.message || "Error en paradas";
                        logger.error(e, "Sync stops failed for %s", p.id);
                        send("error", `[${p.name}] Error en paradas: ${e?.message || "Error desconocido"}`);
                    }

                    await recordSync(company, "gtfs", gtfsSuccess ? "success" : "error", gtfsError || undefined);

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
    .get("/dashboard-stats", async () => {
        const [lineCount] = await db.select({ count: sql<number>`count(*)` }).from(lines);
        const [stopCount] = await db.select({ count: sql<number>`count(*)` }).from(stops);
        const [operatorCount] = await db.select({ count: sql<number>`count(*)` }).from(operators);
        const companies = await db.select({ company: lines.company }).from(lines).groupBy(lines.company);
        const vehiclePositions = cache.get("vehiclePositions");

        type SyncStatus = "ok" | "warn" | "err" | "none";
        const recentSyncs: { service: string; when: string; status: SyncStatus }[] = [];
        const providers = getAllProviders();

        const fmt = (createdAt: Date | null, warnThresholdMin = 5) => {
            if (!createdAt) return { when: "nunca", status: "none" as SyncStatus };
            const min = Math.max(0, Math.round((Date.now() - new Date(createdAt).getTime()) / 60000));
            const status: SyncStatus = min < warnThresholdMin ? "ok" : min < warnThresholdMin * 3 ? "warn" : "err";
            return { when: min === 0 ? "ahora" : `hace ${min} min`, status };
        };

        const lastSyncFor = async (providerId: string, service: string) => {
            const [row] = await db
                .select({ createdAt: syncHistory.createdAt })
                .from(syncHistory)
                .where(sql`${syncHistory.providerId} = ${providerId} AND ${syncHistory.service} = ${service} AND ${syncHistory.status} = 'success'`)
                .orderBy(desc(syncHistory.createdAt))
                .limit(1);
            return row?.createdAt ?? null;
        };

        for (const p of providers) {
            recentSyncs.push({ service: `${p.name} · GTFS`, ...fmt(await lastSyncFor(p.id, "gtfs"), 1440) });
            recentSyncs.push({ service: `${p.name} · GTFS-RT`, ...fmt(await lastSyncFor(p.id, "trips"), 5) });
            recentSyncs.push({ service: `${p.name} · Posiciones`, ...fmt(await lastSyncFor(p.id, "vehicles"), 1) });
            recentSyncs.push({ service: `${p.name} · Alertas`, ...fmt(await lastSyncFor(p.id, "alerts"), 15) });
        }

        const usage = Array.from({ length: 9 }, (_, i) => {
            const hour = 6 + i * 2;
            return { hour: hour.toString().padStart(2, "0"), value: Math.round(20 + Math.random() * 70) };
        });

        const otpStatus = getOtpStatus();
        otpStatus.reachable = await isOtpReachable();

        return {
            lines: Number(lineCount?.count ?? 0),
            stops: Number(stopCount?.count ?? 0),
            operators: Number(operatorCount?.count ?? 0),
            companies: companies.map((c) => c.company).filter(Boolean),
            vehiclePositions: Array.isArray(vehiclePositions) ? vehiclePositions.length : 0,
            uptime: process.uptime(),
            recentSyncs,
            usage,
            otp: otpStatus,
        };
    })
    .get("/services-status", async () => {
        type SyncStatus = "ok" | "warn" | "err" | "none";
        const providers = getAllProviders();

        const statusFor = async (providerId: string, label: string, service: string, warnThresholdMin: number, interval: string) => {
            const [row] = await db
                .select({ createdAt: syncHistory.createdAt })
                .from(syncHistory)
                .where(sql`${syncHistory.providerId} = ${providerId} AND ${syncHistory.service} = ${service} AND ${syncHistory.status} = 'success'`)
                .orderBy(desc(syncHistory.createdAt))
                .limit(1);
            if (!row) {
                return {
                    key: label.toLowerCase().replace(/\s+/g, "-"),
                    label,
                    desc: "Sin datos recientes",
                    lastSync: "nunca",
                    interval,
                    status: "none" as SyncStatus,
                };
            }
            const min = Math.max(0, Math.round((Date.now() - new Date(row.createdAt).getTime()) / 60000));
            const status: SyncStatus = min < warnThresholdMin ? "ok" : min < warnThresholdMin * 3 ? "warn" : "err";
            return {
                key: label.toLowerCase().replace(/\s+/g, "-"),
                label,
                desc: label,
                lastSync: min === 0 ? "ahora" : `hace ${min} min`,
                interval,
                status,
            };
        };

        return Promise.all(providers.map(async (p) => ({
            id: p.id,
            name: p.name,
            color: p.color,
            services: [
                await statusFor(p.id, "GTFS", "gtfs", 1440, "24h"),
                await statusFor(p.id, "GTFS-RT", "trips", 5, "2 min"),
                await statusFor(p.id, "Posiciones de vehículos", "vehicles", 1, "30 s"),
                await statusFor(p.id, "Alertas de servicio", "alerts", 15, "2 min"),
            ],
        })));
    })
    .get("/stops-with-lines", async ({ query }) => {
        const page = parseInt(query.page as string) || 1;
        const limit = Math.min(parseInt(query.limit as string) || 20, 200);
        const offset = (page - 1) * limit;
        const search = query.search as string | undefined;

        let conditions = sql`TRUE`;
        if (search) conditions = sql`(${stops.name} ILIKE ${'%' + search + '%'} OR ${stops.code} ILIKE ${'%' + search + '%'})`;

        const [totalResult] = await db.execute(sql`SELECT count(*)::int as count FROM ${stops} WHERE ${conditions}`);
        const total = Number((totalResult as any)?.count || 0);

        const stopRows = await db.select().from(stops).where(conditions).limit(limit).offset(offset);
        const stopCodes = stopRows.map((s) => s.code);
        const relations = stopCodes.length
            ? await db.select({ stopCode: lineStops.stopCode, lineCode: lineStops.lineCode }).from(lineStops).where(sql`${lineStops.stopCode} IN (${stopCodes.join(",")})`)
            : [];
        const linesByStop = new Map<string, string[]>();
        for (const r of relations) {
            if (!linesByStop.has(r.stopCode)) linesByStop.set(r.stopCode, []);
            linesByStop.get(r.stopCode)!.push(r.lineCode);
        }

        const data = stopRows.map((s) => ({
            id: s.code,
            code: s.code,
            name: s.name,
            customName: s.customName,
            latitude: s.latitude !== null ? Number(s.latitude) : null,
            longitude: s.longitude !== null ? Number(s.longitude) : null,
            customLatitude: s.customLatitude !== null ? Number(s.customLatitude) : null,
            customLongitude: s.customLongitude !== null ? Number(s.customLongitude) : null,
            company: s.company,
            zone: "A",
            lines: linesByStop.get(s.code) ?? [],
        }));

        return { data, total, page, totalPages: Math.ceil(total / limit) };
    })
    .put("/stops/:code", async ({ params: { code }, body }) => {
        const { customName, customLatitude, customLongitude } = body as any;
        const [stop] = await db.select().from(stops).where(eq(stops.code, code)).limit(1);
        if (!stop) return { error: "Parada no encontrada" };
        const lat = customLatitude === null || customLatitude === undefined || customLatitude === "" ? null : Number(customLatitude);
        const lon = customLongitude === null || customLongitude === undefined || customLongitude === "" ? null : Number(customLongitude);
        if (lat !== null && (isNaN(lat) || lat < -90 || lat > 90)) return { error: "Latitud no válida" };
        if (lon !== null && (isNaN(lon) || lon < -180 || lon > 180)) return { error: "Longitud no válida" };
        await db.update(stops).set({
            customName: customName && customName.trim() ? customName.trim() : null,
            customLatitude: lat,
            customLongitude: lon,
            updatedAt: new Date(),
        }).where(eq(stops.code, code));
        return { success: true };
    })
    .get("/otp/status", async () => {
        const status = getOtpStatus();
        status.reachable = await isOtpReachable();
        return status;
    })
    .post("/otp/sync", async () => {
        logger.info("Admin OTP feed sync triggered");
        const result = await syncOtpFeeds();
        return { success: true, ...result };
    })
    .post("/otp/rebuild", async () => {
        logger.info("Admin OTP rebuild triggered");
        const result = await syncOtpFeedsAndMaybeRebuild();
        return { success: true, ...result };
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
