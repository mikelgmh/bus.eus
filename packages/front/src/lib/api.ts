import { API_URL } from "./api-url";

async function fetchJson<T>(path: string): Promise<T> {
    const res = await fetch(`${API_URL}${path}`);
    if (!res.ok) throw new Error(`API error: ${res.status} ${res.statusText}`);
    return res.json();
}

export interface Line {
    code: string;
    customCode?: string | null;
    description: string;
    customDescription?: string | null;
    operator: string | null;
    fareCode: string | null;
    type: string | null;
    company: string;
}

export interface Stop {
    code: string;
    name: string;
    municipality: string | null;
    longitude: string | null;
    latitude: string | null;
}

export interface VehiclePosition {
    vehicleRef: string;
    lineCode: string | null;
    journeyRef: string | null;
    longitude: string;
    latitude: string;
    stopPointRef: string | null;
    recordedAt: string;
}

export const api = {
    lines: {
        list: () => fetchJson<Line[]>("/api/lines"),
        get: (code: string) => fetchJson<Line>(`/api/lines/${code}`),
        schedules: (code: string) => fetchJson(`/api/lines/${code}/schedules`),
    },
    stops: {
        list: (params?: { bbox?: string; search?: string }) => {
            const qs = params
                ? "?" + new URLSearchParams(params as Record<string, string>).toString()
                : "";
            return fetchJson<Stop[]>(`/api/stops${qs}`);
        },
        get: (code: string) => fetchJson<Stop>(`/api/stops/${code}`),
    },
    vehicles: {
        list: () => fetchJson<VehiclePosition[]>("/api/vehicles"),
        byLine: (code: string) => fetchJson<VehiclePosition[]>(`/api/vehicles/${code}`),
    },
    fares: {
        list: () => fetchJson("/api/fares"),
        get: (code: string) => fetchJson(`/api/fares/${code}`),
    },
};
