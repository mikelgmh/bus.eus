import { writeFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import { join } from "path";
import proj4 from "proj4";

const WFS_URL = "https://geo.bizkaia.eus/arcgisserverinspire/services/Garraioa_Transporte/Bizkaibus/MapServer/WFSServer";
const LINES_DIR = join(import.meta.dir, "..", "data", "lines");
const ROUTES_DIR = join(import.meta.dir, "..", "data", "routes");
const FETCH_TIMEOUT = 30_000;

// EPSG:25830 (UTM zone 30N, ETRS89) to WGS84
proj4.defs("EPSG:25830", "+proj=utm +zone=30 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs");
const toWgs84 = proj4("EPSG:25830", "WGS84");

interface RouteFeature {
    code: string;
    sentido: "I" | "V";
    lineName: string;
    routeName: string;
    type: string;
    coordinates: [number, number][];
}

export async function syncAllRoutes() {
    console.log("[wfs] Syncing route geometries...");
    mkdirSync(ROUTES_DIR, { recursive: true });

    const idaRoutes = await fetchRoutes("Bizkaibus:Joaneko_nagusia___Principal_Sentido_de_Ida");
    const vueltaRoutes = await fetchRoutes("Bizkaibus:Itzulerako_nagusia___Principal__Sentido_de_Vuelta");

    const allRoutes = [...idaRoutes, ...vueltaRoutes];
    console.log(`[wfs] Fetched ${allRoutes.length} route geometries`);

    for (const route of allRoutes) {
        const lineCode = route.code;
        const existingFile = join(LINES_DIR, `${lineCode}.json`);
        if (!existsSync(existingFile)) continue;

        try {
            const existingData = JSON.parse(readFileSync(existingFile, "utf8"));
            const routeKey = route.sentido === "I" ? "routeIda" : "routeVuelta";
            existingData[routeKey] = {
                coordinates: route.coordinates,
                routeName: route.routeName,
                type: route.type,
            };
            writeFileSync(existingFile, JSON.stringify(existingData, null, 2));
        } catch (e) {
            console.error(`[wfs] Error saving route for ${lineCode}:`, e);
        }
    }

    // Also save merged routes file
    const merged: Record<string, RouteFeature[]> = {};
    for (const r of allRoutes) {
        if (!merged[r.code]) merged[r.code] = [];
        merged[r.code].push(r);
    }
    writeFileSync(join(ROUTES_DIR, "all.json"), JSON.stringify(merged, null, 2));
    console.log(`[wfs] Route sync complete for ${Object.keys(merged).length} lines`);
}

async function fetchRoutes(typeName: string): Promise<RouteFeature[]> {
    const routes: RouteFeature[] = [];
    let offset = 0;
    const batchSize = 50;

    while (true) {
        const url = `${WFS_URL}?request=GetFeature&service=WFS&version=1.1.0&typeName=${encodeURIComponent(typeName)}&maxFeatures=${batchSize}&startIndex=${offset}`;
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
            if (!res.ok) break;
            const text = await res.text();
            const features = parseGmlResponse(text, typeName);
            if (features.length === 0) break;
            routes.push(...features);
            offset += batchSize;
        } catch {
            break;
        }
    }
    return routes;
}

function parseGmlResponse(xml: string, typeName: string): RouteFeature[] {
    const features: RouteFeature[] = [];
    // Simple regex-based parsing for GML
    const memberRegex = /<gml:featureMember>([\s\S]*?)<\/gml:featureMember>/g;
    let match;

    while ((match = memberRegex.exec(xml)) !== null) {
        const member = match[1];
        const code = extractField(member, "CodigoLinea");
        const sentido = extractField(member, "Sentido") as "I" | "V";
        const lineName = extractField(member, "DenominacionLinea");
        const routeName = extractField(member, "DenominacionRuta");
        const type = extractField(member, "DenominacionTipoRuta") || "Principal";

        // Extract coordinates from posList
        const posMatch = member.match(/<gml:posList[^>]*>([\s\S]*?)<\/gml:posList>/);
        if (!posMatch || !code) continue;

        const coordsText = posMatch[1].trim();
        const parts = coordsText.split(/\s+/).map(Number);
        const coords: [number, number][] = [];
        for (let i = 0; i + 1 < parts.length; i += 2) {
            const [x, y] = toWgs84.forward([parts[i], parts[i + 1]]);
            coords.push([y, x]); // Leaflet uses [lat, lng]
        }

        features.push({ code, sentido, lineName, routeName, type, coordinates: coords });
    }
    return features;
}

function extractField(xml: string, field: string): string {
    // Match both namespaced (<Bizkaibus:CodigoLinea>) and non-namespaced (<CodigoLinea>)
    const match = xml.match(new RegExp(`<[^:]*:?${field}[^>]*>([^<]*)<\\/[^:]*:?${field}>`));
    return match ? match[1].trim() : "";
}
