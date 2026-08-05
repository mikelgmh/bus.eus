import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { urlBase64ToUint8Array, getDeviceId, createArrivalAlert } from "../../lib/push";

function installLocalStorage() {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => store.clear(),
    };
}

describe("push lib", () => {
    afterEach(() => {
        delete (globalThis as any).localStorage;
    });

    it("decodes a base64url VAPID key into a Uint8Array", () => {
        // "BBBB" en base64url → bytes [0x04, 0x10, 0x41]
        const arr = urlBase64ToUint8Array("BBBB");
        expect(arr).toBeInstanceOf(Uint8Array);
        expect(Array.from(arr)).toEqual([4, 16, 65]);
    });

    it("handles base64 with padding and -/_ chars", () => {
        // "AQID" → [0x01, 0x02, 0x03]
        expect(Array.from(urlBase64ToUint8Array("AQID"))).toEqual([1, 2, 3]);
        // base64url variant: "-_-_" se traduce a "+/+/" → [0xFB, 0xFF, 0xBF]
        expect(Array.from(urlBase64ToUint8Array("-_-_"))).toEqual([251, 255, 191]);
    });

    it("generates a persistent device id in localStorage", () => {
        installLocalStorage();
        const first = getDeviceId();
        const second = getDeviceId();
        expect(first).toBeTypeOf("string");
        expect(first.length).toBeGreaterThan(0);
        expect(second).toBe(first);
    });

    it("generates a fresh id when there is no localStorage", () => {
        const id = getDeviceId();
        expect(id).toBeTypeOf("string");
        expect(id.length).toBeGreaterThan(0);
    });
});

describe("createArrivalAlert", () => {
    let originalFetch: typeof fetch;

    beforeEach(() => { originalFetch = globalThis.fetch; });
    afterEach(() => {
        globalThis.fetch = originalFetch;
        delete (globalThis as any).localStorage;
    });

    const input = { stopCode: "0507", company: "bizkaibus", line: "A1", minutes: 5 };

    it("returns ok with id on success", async () => {
        installLocalStorage();
        globalThis.fetch = mock(async () => new Response(JSON.stringify({ success: true, id: 42 }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
        const result = await createArrivalAlert(input);
        expect(result.ok).toBe(true);
        expect(result.id).toBe(42);
    });

    it("returns the server error message when the backend rejects", async () => {
        installLocalStorage();
        globalThis.fetch = mock(async () => new Response(JSON.stringify({ error: "Las notificaciones no están configuradas en el servidor" }), { status: 503, headers: { "Content-Type": "application/json" } })) as typeof fetch;
        const result = await createArrivalAlert(input);
        expect(result.ok).toBe(false);
        expect(result.error).toContain("no están configuradas");
    });

    it("returns ok:false on network failure", async () => {
        installLocalStorage();
        globalThis.fetch = mock(async () => { throw new Error("network"); }) as typeof fetch;
        const result = await createArrivalAlert(input);
        expect(result.ok).toBe(false);
    });
});
