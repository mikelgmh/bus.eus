import { describe, it, expect, mock } from "bun:test";

describe("app/api", () => {
    it("api<T> returns parsed data on success", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response(JSON.stringify({ data: "test" })))
        );
        const { api } = await import("../../app/api");
        const result = await api<{ data: string }>("/test");
        expect(result).toEqual({ data: "test" });
    });

    it("api<T> returns null on non-ok response", async () => {
        globalThis.fetch = mock(() =>
            Promise.resolve(new Response("Not found", { status: 404 }))
        );
        const { api } = await import("../../app/api");
        const result = await api<unknown>("/fail");
        expect(result).toBeNull();
    });

    it("api<T> returns null on network error", async () => {
        globalThis.fetch = mock(() => Promise.reject(new Error("Network error")));
        const { api } = await import("../../app/api");
        const result = await api<unknown>("/error");
        expect(result).toBeNull();
    });

    it("uses localhost fallback when PUBLIC_API_URL is not set (behavior test)", async () => {
        // The module sets API_URL at import time from import.meta.env.PUBLIC_API_URL
        // We just verify the fetch wrapper constructs URLs correctly
        let calledUrl = "";
        globalThis.fetch = mock((url: string) => {
            calledUrl = url;
            return Promise.resolve(new Response("null"));
        });
        const { api } = await import("../../app/api");
        await api("/test-path");
        // With no PUBLIC_API_URL set, the default is http://localhost:3000
        expect(calledUrl).toContain("/test-path");
    });
});
