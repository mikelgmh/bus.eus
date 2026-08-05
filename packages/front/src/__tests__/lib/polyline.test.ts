import { describe, it, expect } from "bun:test";
import { decodePolyline } from "../../lib/polyline";

describe("decodePolyline", () => {
    it("decodes the classic Google example (lon, lat)", () => {
        // `_p~iF~ps|U_ulLnnqC_mqNvxq`@  → (38.5,-120.2), (40.7,-120.95), (43.252,-126.453)
        const coords = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
        expect(coords).toHaveLength(3);
        expect(coords[0][0]).toBeCloseTo(-120.2, 3);
        expect(coords[0][1]).toBeCloseTo(38.5, 3);
        expect(coords[1][0]).toBeCloseTo(-120.95, 3);
        expect(coords[1][1]).toBeCloseTo(40.7, 3);
        expect(coords[2][0]).toBeCloseTo(-126.453, 3);
        expect(coords[2][1]).toBeCloseTo(43.252, 3);
    });

    it("returns an empty array for an empty string", () => {
        expect(decodePolyline("")).toEqual([]);
    });

    it("decodes a single-point polyline", () => {
        // 0,0 encoded: "??" → (0,0)
        const coords = decodePolyline("??");
        expect(coords).toEqual([[0, 0]]);
    });
});
