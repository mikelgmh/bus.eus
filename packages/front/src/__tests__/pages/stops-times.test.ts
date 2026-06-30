import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";

describe("/api/stops-times/[code] endpoint", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
    });

    it("returns parsed stop times from backend API", async () => {
        const apiResponse = JSON.stringify([
            { minutes: [5, 15], destiny: "Bilbao", line: "A3136" },
        ]);
        globalThis.fetch = mock(() => Promise.resolve(new Response(apiResponse)));
        const { GET } = await import("../../pages/api/stops-times/[code].ts");
        const res = await GET({ params: { code: "1000" } });
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toHaveLength(1);
        expect(data[0].minutes[0]).toBe(5);
    });

    it("forwards backend API response as-is", async () => {
        globalThis.fetch = mock(() => Promise.resolve(new Response("raw text", { status: 200 })));
        const { GET } = await import("../../pages/api/stops-times/[code].ts");
        const res = await GET({ params: { code: "2000" } });
        const text = await res.text();
        expect(text).toBe("raw text");
    });

    it("returns empty array on network failure", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Timeout")));
        const { GET } = await import("../../pages/api/stops-times/[code].ts");
        const res = await GET({ params: { code: "3000" } });
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data).toEqual([]);
    });
});
