import { API_URL } from "../lib/api-url";

export async function api<T>(path: string): Promise<T | null> {
    try {
        const res = await fetch(`${API_URL}${path}`);
        if (!res.ok) return null;
        return await res.json();
    } catch {
        return null;
    }
}

export interface Stop {
    code: string;
    name: string;
    sentido: string;
    coordinates: { latitude: number; longitude: number };
}

export interface LineDetail {
    code: string;
    name: string;
    company: string;
    paradasIda: Stop[];
    paradasVuelta: Stop[];
}

export interface VehiclePos {
    vehicleRef: string;
    lineCode: string | null;
    longitude: string;
    latitude: string;
    stopPointRef: string | null;
    recordedAt: string;
}

export interface Alert {
    affectedLines: string[];
    descriptionEs: string;
}

export interface RouteData {
    routeIda: { coordinates: [number, number][]; routeName: string } | null;
    routeVuelta: { coordinates: [number, number][]; routeName: string } | null;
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
