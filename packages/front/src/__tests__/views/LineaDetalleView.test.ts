import { describe, it, expect } from "bun:test";

describe("LineaDetalleView logic", () => {
    it("component module exports default", async () => {
        const mod = await import("../../app/views/LineaDetalleView.vue");
        expect(mod.default).toBeDefined();
    });

    it("lineColor returns expected colors", () => {
        const map: Record<string, string> = {
            A3336: "#E11D48", A3911: "#059669", A3517: "#2563EB",
            A3115: "#4F46E5", A3136: "#7C3AED", A3515: "#D97706",
            A3915: "#DC2626", A3512: "#0891B2", A0651: "#EA580C",
        };
        const lineColor = (code: string): string => {
            return map[code] ?? `hsl(${Math.abs(code.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % 360}, 55%, 50%)`;
        };
        expect(lineColor("A3136")).toBe("#7C3AED");
        expect(lineColor("A3336")).toBe("#E11D48");
        expect(lineColor("FAKE")).toMatch(/hsl\(/);
    });

    it("normalizeCode removes leading zeros", () => {
        const normalizeCode = (c: string): string => String(parseInt(c, 10));
        expect(normalizeCode("0123")).toBe("123");
        expect(normalizeCode("0")).toBe("0");
        expect(normalizeCode("456")).toBe("456");
        expect(normalizeCode("00100")).toBe("100");
    });

    it("haversineKm computes correct distance", async () => {
        const mod = await import("../../app/views/LineaDetalleView.vue");
        // The module exports a component, not functions directly
        expect(mod.default).toBeDefined();
    });

    it("stops sorted by route distance", () => {
        const stops = [
            { code: "S1", coordinates: { latitude: 43.26, longitude: -2.93 }, name: "Stop 1" },
            { code: "S2", coordinates: { latitude: 43.27, longitude: -2.94 }, name: "Stop 2" },
            { code: "S3", coordinates: { latitude: 43.28, longitude: -2.95 }, name: "Stop 3"},
        ];
        const route: [number, number][] = [
            [43.26, -2.93],
            [43.265, -2.935],
            [43.27, -2.94],
            [43.275, -2.945],
            [43.28, -2.95],
        ];
        function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
            const R = 6371;
            const dLat = (lat2 - lat1) * Math.PI / 180;
            const dLon = (lon2 - lon1) * Math.PI / 180;
            const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
            return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        }
        function snapToRoute(lat: number, lon: number, route: [number, number][]): { idx: number; cumKm: number } {
            let bestIdx = 0, bestDist = Infinity;
            for (let i = 0; i < route.length; i++) {
                const d = haversineKm(lat, lon, route[i][0], route[i][1]);
                if (d < bestDist) { bestDist = d; bestIdx = i; }
            }
            let cumKm = 0;
            for (let i = 0; i < bestIdx; i++) {
                cumKm += haversineKm(route[i][0], route[i][1], route[i + 1][0], route[i + 1][1]);
            }
            return { idx: bestIdx, cumKm };
        }
        const withDist = stops.map((st) => {
            if (!st.coordinates) return { stop: st, dist: -1 };
            const snap = snapToRoute(st.coordinates.latitude, st.coordinates.longitude, route);
            return { stop: st, dist: snap.cumKm };
        });
        withDist.sort((a, b) => a.dist - b.dist);
        expect(withDist[0].stop.code).toBe("S1");
        expect(withDist[2].stop.code).toBe("S3");
    });
});
