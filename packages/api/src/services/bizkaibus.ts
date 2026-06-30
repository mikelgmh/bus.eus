import { XMLParser } from "fast-xml-parser";
import { logger } from "../lib/logger";

const API_BASE = "http://apps.bizkaia.eus/BBOA000M/rest/BBOA";
const SIRI_VEHICLES = "https://ctb-siri.s3.eu-south-2.amazonaws.com/bizkaibus-vehicle-positions.xml";
const SIRI_ALERTS = "https://ctb-siri.s3.eu-south-2.amazonaws.com/bizkaibus-service-alerts.xml";
const SIRI_TRIP_UPDATES = "https://ctb-siri.s3.eu-south-2.amazonaws.com/bizkaibus-trip-updates.xml";
const FETCH_TIMEOUT = 120_000;
const TQW_BASE = "https://apli.bizkaia.net/APPS/DANOK/TQWS/TQ.ASMX";

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    isArray: (name) =>
        ["LINEA", "ORDUTEGIA", "IBILBIDEA", "UDALERRIA", "GUNEA", "VehicleActivity", "TARIFA",
         "PtSituationElement", "Summary", "Description", "AffectedVehicleJourney"].includes(name),
});

type XmlDoc = Record<string, unknown>;

async function fetchJson(path: string): Promise<XmlDoc | null> {
    const url = path.startsWith("http") ? path : `${API_BASE}/${path}`;
    try {
        const controller = new AbortController();
        const id = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(id);
        if (!res.ok) return null;
        const text = await res.text();
        return parser.parse(text) as XmlDoc;
    } catch (e) {
        logger.error(e as Error, "Fetch error: %s", url);
        return null;
    }
}

export async function fetchLines(): Promise<
    Array<{
        code: string;
        description: string;
        operator: string;
        fareCode: string;
        typeEu: string;
        typeEs: string;
    }>
> {
    const data = await fetchJson("GetLineas");
    const linesRaw = getArray(data, "LINEAK-LINEAS", "LINEA-LINEA");
    return linesRaw.map((l: Record<string, string>) => ({
        code: l["KODEA-CODIGO"] ?? "",
        description: l["DESKRIPZIOA-DESCRIPCION"] ?? "",
        operator: l["OPERADOREAREN_IZENA-NOMBRE_OPERADOR"] ?? "",
        fareCode: l["TARIFAK-TARIFA"] ?? "",
        typeEu: l["LINEA_MOTA_EU-TIPO_LINEA_EU"] ?? "",
        typeEs: l["LINEA_MOTA_CAS-TIPO_LINEA_CAS"] ?? "",
    }));
}

export async function fetchSchedules() {
    const data = await fetchJson("GetLineasHorarios");
    const linesRaw = getArray(data, "LINEAK-LINEAS", "LINEA-LINEA");
    return linesRaw.map((l: Record<string, unknown>) => {
        const schedulesRaw = getArray(l, "ORDUTEGIA-HORARIO");
        return {
            code: (l as Record<string, string>)["KODEA-CODIGO"] ?? "",
            description: (l as Record<string, string>)["DESKRIPZIOA-DESCRIPCION"] ?? "",
            schedules: schedulesRaw.map((s: Record<string, string>) => ({
                season: s["DENBORALDI-TEMPORADA"] ?? "",
                from: s["NOIZTIK-PERIODO_DESDE"] ?? "",
                until: s["NOIZ_ARTE-PERIODO_HASTA"] ?? "",
                departureEu: s["ORDUTEGIA_JOAN_EU-HORARIO_IDA_EU"] ?? "",
                departureEs: s["ORDUTEGIA_JOAN_CAS-HORARIO_IDA_CAS"] ?? "",
                returnEu: s["ORDUTEGIA_ETORRI_EU-HORARIO_VUELTA_EU"] ?? "",
                returnEs: s["ORDUTEGIA_ETORRI_CAS-HORARIO_VUELTA_CAS"] ?? "",
            })),
        };
    });
}

export async function fetchFares() {
    const data = await fetchJson("GetTarifas");
    const faresRaw = getArray(data, "TARIFAK-TARIFAS", "TARIFA-TARIFA");
    return faresRaw.map((f: Record<string, unknown>) => {
        const tripsRaw = getArray(f, "IBILBIDEA-TRAYECTO");
        return {
            code: (f as Record<string, string>)["KODEA-CODIGO"] ?? "",
            descriptionEu: (f as Record<string, string>)["DESKRIPZIOA_EU-DESCRIPCION_EU"] ?? "",
            descriptionEs: (f as Record<string, string>)["DESKRIPZIOA_CAS-DESCRIPCION_CAS"] ?? "",
            trips: tripsRaw.map((t: Record<string, string>) => ({
                zoneOrigin: t["JATORRIKO_EREMUA-ZONA_ORIGEN"] ?? "",
                zoneDestiny: t["HELMUGAKO_EREMUA-ZONA_DESTINO"] ?? "",
                stopOriginCode: t["JATORRIKO_GELTOKIA_KODEA-CODIGO_PARADA_ORIGEN"] ?? "",
                stopOriginName: t["JATORRIKO_GELTOKIA-PARADA_ORIGEN"] ?? "",
                municipalityOrigin: t["JATORRIKO_UDALERRIA-MUNICIPIO_ORIGEN"] ?? "",
                stopDestinyCode: t["HELMUGAKO_GELTOKIA_KODEA-CODIGO_PARADA_DESTINO"] ?? "",
                stopDestinyName: t["HELMUGAKO_GELTOKIA-PARADA_DESTINO"] ?? "",
                municipalityDestiny: t["HELMUGAKO_UDALERRIA-MUNICIPIO_DESTINO"] ?? "",
                ticket: t["ZENBATEKOA-IMPORTE"]?.["TIKETA-TICKET"] ?? "",
                creditrans: t["ZENBATEKOA-IMPORTE"]?.["CREDITRANS-CREDITRANS"] ?? "",
                jubilados: t["ZENBATEKOA-IMPORTE"]?.["ERRETIRATUAK-JUBILADOS"] ?? "",
            })),
            municipalities: extractMunicipalities(f),
        };
    });
}

export async function fetchStops() {
    const data = await fetchJson("GetParadas");
    if (!data) return [];
    const stopsRaw = flattenStops(data);
    return stopsRaw.map((s: Record<string, string>) => ({
        code: s["KODEA-CODIGO"] ?? s["GELTOKIA_KODEA-CODIGO_PARADA"] ?? "",
        name: s["DESKRIPZIOA-DESCRIPCION"] ?? s["GELTOKIA-PARADA"] ?? "",
        municipality: s["UDALERRIA-MUNICIPIO"] ?? "",
        longitude: s["LONGITUDEA-LONGITUD"] ?? null,
        latitude: s["LATITUDEA-LATITUD"] ?? null,
    }));
}

export function parseTqwResponse(text: string): Array<{ code: string; name: string; municipality: string; longitude: string; latitude: string }> {
    const jsonMatch = text.match(/jsonp\((.*)\)/s);
    if (!jsonMatch) {
        logger.warn({ textLen: text.length, preview: text.slice(0, 100) }, "TQW parse: no JSONP match");
        return [];
    }

    let raw = jsonMatch[1];
    raw = raw.replace(/'/g, '"');
    raw = raw.replace(/\bNone\b/g, 'null');
    raw = raw.replace(/\bTrue\b/g, 'true');
    raw = raw.replace(/\bFalse\b/g, 'false');

    let parsed: any;
    try {
        parsed = JSON.parse(raw);
    } catch (e) {
        logger.warn(e, "TQW parse: JSON parse failed");
        return [];
    }

    const paradas = parsed?.Consulta?.Paradas;
    if (!Array.isArray(paradas)) {
        logger.warn({ keys: Object.keys(parsed || {}) }, "TQW parse: no Paradas array");
        return [];
    }

    const result = paradas.map((s: Record<string, string>) => ({
        code: s["CODIGOREDUCIDOPARADA"] ?? "",
        name: s["DENOMINACION"] ?? "",
        municipality: s["DESCRIPCION_MUNICIPIO"] ?? "",
        longitude: s["LONGITUD"] ?? null,
        latitude: s["LATITUD"] ?? null,
    })).filter((s: { code: string; name: string }) => {
        if (!s.code) logger.warn({ name: s.name }, "TQW filter: stop without code");
        if (!s.name) logger.warn({ code: s.code }, "TQW filter: stop without name");
        return s.code && s.name;
    });

    logger.info({ rawLen: raw.length, paradasInResponse: Array.isArray(paradas) ? paradas.length : 0, parsedOk: result.length }, "TQW parse result");
    return result;
}

export async function fetchStopsFromTQW(): Promise<Array<{ code: string; name: string; municipality: string; longitude: string; latitude: string }>> {
    const url = `${TQW_BASE}/GetParadas_JSON?callback=jsonp`;
    try {
        logger.info("TQW fetch: starting request to %s", TQW_BASE);
        const controller = new AbortController();
        const id = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(id);
        if (!res.ok) {
            logger.warn({ status: res.status }, "TQW fetch: HTTP error");
            return [];
        }
        const text = await res.text();
        logger.info({ byteLen: text.length }, "TQW fetch: response received");
        return parseTqwResponse(text);
    } catch (e) {
        logger.error({ err: e }, "TQW fetch: failed with exception");
        return [];
    }
}

export async function fetchServiceAlerts() {
    const data = await fetchJson(SIRI_ALERTS);
    if (!data) return [];
    const situations = getArray(data, "Siri", "ServiceDelivery", "SituationExchangeDelivery", "Situations", "PtSituationElement");
    return situations.map((s: Record<string, unknown>) => {
        const validity = (s["ValidityPeriod"] ?? {}) as Record<string, string>;
        const affects = (s["Affects"] ?? {}) as Record<string, unknown>;
        const journeys = getArray(affects, "VehicleJourneys", "AffectedVehicleJourney");
        const lines = journeys.map((j: Record<string, unknown>) => {
            const raw = j["LineRef"];
            const ref = Array.isArray(raw) ? String(raw[0] ?? "") : String(raw ?? "");
            return ref && /^\d+$/.test(ref) ? "A" + ref.padStart(4, "0") : ref;
        }).filter(Boolean);
        const summaries = s["Summary"] ?? [];
        const descriptions = s["Description"] ?? [];
        const sumArr = Array.isArray(summaries) ? summaries : [summaries];
        const descArr = Array.isArray(descriptions) ? descriptions : [descriptions];
        const summaryEs = sumArr.find((sm: Record<string, unknown>) => sm["@_xml:lang"] === "es")?.["#text"] ?? "";
        const summaryEu = sumArr.find((sm: Record<string, unknown>) => sm["@_xml:lang"] === "eu")?.["#text"] ?? "";
        const descriptionEs = descArr.find((d: Record<string, unknown>) => d["@_xml:lang"] === "es")?.["#text"] ?? "";
        const descriptionEu = descArr.find((d: Record<string, unknown>) => d["@_xml:lang"] === "eu")?.["#text"] ?? "";
        return {
            startTime: validity["StartTime"] ?? "",
            endTime: validity["EndTime"] ?? "",
            summaryEs: summaryEs || ((summaries as Record<string, string>)["#text"] ?? ""),
            summaryEu: summaryEu || "",
            descriptionEs: descriptionEs || ((descriptions as Record<string, string>)["#text"] ?? ""),
            descriptionEu: descriptionEu || "",
            affectedLines: lines,
        };
    });
}

export async function fetchTripUpdates() {
    const data = await fetchJson(SIRI_TRIP_UPDATES);
    if (!data) return [];
    const activities = getArray(data, "Siri", "ServiceDelivery", "VehicleMonitoringDelivery", "VehicleActivity");
    return activities.map((a: Record<string, unknown>) => {
        const journey = (a["MonitoredVehicleJourney"] ?? {}) as Record<string, unknown>;
        const call = (journey["MonitoredCall"] ?? {}) as Record<string, string>;
        const journeyRef = (journey["VehicleJourneyRef"] as string) ?? "";
        const lineCode = journeyRef.startsWith("trp_") ? journeyRef.split("_")[1] ?? "" : "";
        const delayStr = (journey["Delay"] as string) ?? "PT0S";
        const delayMatch = delayStr.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
        const delayMinutes = delayMatch
            ? (parseInt(delayMatch[1] ?? "0") * 60) + parseInt(delayMatch[2] ?? "0") + Math.round(parseInt(delayMatch[3] ?? "0") / 60)
            : 0;
        return {
            vehicleRef: (journey["VehicleRef"] as string) ?? "",
            lineCode,
            journeyRef,
            delayMinutes,
            stopPointRef: call["StopPointRef"] ?? "",
            order: call["Order"] ?? "",
            recordedAt: (a["RecordedAtTime"] as string) ?? "",
        };
    });
}

export async function fetchVehiclePositions() {
    const data = await fetchJson(SIRI_VEHICLES);
    const activities = getArray(data, "Siri", "ServiceDelivery", "VehicleMonitoringDelivery", "VehicleActivity");
    return activities.map((a: Record<string, unknown>) => {
        const journey = (a["MonitoredVehicleJourney"] ?? {}) as Record<string, unknown>;
        const location = (journey["VehicleLocation"] ?? {}) as Record<string, string>;
        const call = (journey["MonitoredCall"] ?? {}) as Record<string, string>;
        const journeyRef = (journey["VehicleJourneyRef"] as string) ?? "";
        const lineCode = journeyRef.startsWith("trp_") ? journeyRef.split("_")[1] ?? "" : "";
        return {
            vehicleRef: (journey["VehicleRef"] as string) ?? "",
            lineCode,
            journeyRef,
            longitude: location["Longitude"] ?? "",
            latitude: location["Latitude"] ?? "",
            stopPointRef: call["StopPointRef"] ?? "",
            recordedAt: (a["RecordedAtTime"] as string) ?? "",
        };
    });
}

function getArray(obj: unknown, ...keys: string[]): unknown[] {
    let current = obj as Record<string, unknown> | undefined;
    for (const key of keys) {
        if (!current) return [];
        const val = current[key];
        if (Array.isArray(val)) return val;
        if (val && typeof val === "object") {
            current = val as Record<string, unknown>;
            continue;
        }
        return [];
    }
    return current ? [current] : [];
}

function extractMunicipalities(fareObj: Record<string, unknown>): Array<Record<string, string>> {
    const munRaw = getArray(fareObj, "UDALERRIAK-MUNICIPIOS", "GUNEA-ZONA");
    return munRaw.flatMap((zone: Record<string, unknown>) => {
        const munList = getArray(zone, "UDALERRIA-MUNICIPIO");
        return munList.map((m: Record<string, string>) => ({
            zoneCode: (zone["KODEA-CODIGO"] as string) ?? "",
            provinceCode: m["PROBINTZIA_KODEA-CODIGO_PROVINCIA"] ?? "",
            provinceName: m["PROBINTZIA_DESKRIPZIOA-DESCRIPCION_PROVINCIA"] ?? "",
            municipalityCode: m["UDALERRIA_KODEA-CODIGO_MUNICIPIO"] ?? "",
            municipalityName: m["UDALERRIA_DESKRIPZIOA-DESCRIPCION_MUNICIPIO"] ?? "",
        }));
    });
}

function flattenStops(data: XmlDoc): unknown[] {
    const top = data["GELTOKIAK-PARADAS"] as Record<string, unknown> | undefined;
    if (!top) return [];
    const operatorKeys = Object.keys(top).filter((k) => k !== "@_version");
    return operatorKeys.flatMap((ok) => {
        const stops = getArray(top, ok, "GELTOKIA-PARADA");
        return stops.map((s: Record<string, string>) => ({
            ...s,
            OPERADORA: ok,
        }));
    });
}
