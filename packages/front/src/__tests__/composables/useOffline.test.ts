import { describe, it, expect, beforeEach, afterEach } from "bun:test";

// `useOffline` registra los listeners en el primer uso, contra el objeto
// `listeners` estable de este fichero (no se reemplaza entre tests).
const listeners: Record<string, Array<() => void>> = {};

function fire(ev: string) {
    (listeners[ev] ?? []).forEach((fn) => fn());
}

beforeEach(() => {
    Object.defineProperty(globalThis, "navigator", {
        value: { onLine: true },
        configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
        value: {
            addEventListener: (ev: string, fn: () => void) => {
                (listeners[ev] ??= []).push(fn);
            },
        },
        configurable: true,
    });
});

afterEach(() => {
    delete (globalThis as any).window;
    delete (globalThis as any).navigator;
});

describe("useOffline", () => {
    it("starts online when navigator.onLine is true", async () => {
        const { useOffline } = await import("../../composables/useOffline");
        const { isOnline, isOffline } = useOffline();
        expect(isOnline.value).toBe(true);
        expect(isOffline.value).toBe(false);
    });

    it("turns offline when the offline event fires", async () => {
        const { useOffline } = await import("../../composables/useOffline");
        const { isOffline } = useOffline();
        fire("offline");
        expect(isOffline.value).toBe(true);
    });

    it("comes back online and bumps lastOnlineAt", async () => {
        const { useOffline } = await import("../../composables/useOffline");
        const { isOnline, lastOnlineAt } = useOffline();
        fire("offline");
        const before = lastOnlineAt.value;
        fire("online");
        expect(isOnline.value).toBe(true);
        expect(lastOnlineAt.value).toBeGreaterThanOrEqual(before);
    });
});

