import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { getInitialLanguage, changeLanguage, getLanguageCookie, detectBrowserLanguage, LANGUAGE_CHANGE_EVENT } from "../../utils/language-manager";

let cookieString = "";
let localStorageStore: Map<string, string>;
let dispatched: string[] = [];
let docLang = "";

function installGlobals() {
    cookieString = "";
    localStorageStore = new Map();
    dispatched = [];
    docLang = "";

    Object.defineProperty(globalThis, "document", {
        value: {
            cookie: "",
            documentElement: { set lang(v: string) { docLang = v; } },
        },
        configurable: true,
        writable: true,
    });
    Object.defineProperty(globalThis, "localStorage", {
        value: {
            getItem: (k: string) => localStorageStore.get(k) ?? null,
            setItem: (k: string, v: string) => { localStorageStore.set(k, v); },
            removeItem: (k: string) => { localStorageStore.delete(k); },
            clear: () => localStorageStore.clear(),
        },
        configurable: true,
    });
    Object.defineProperty(globalThis, "window", {
        value: {
            dispatchEvent: (e: Event) => { dispatched.push((e as CustomEvent).detail); return true; },
            addEventListener: () => {},
        },
        configurable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
        value: { language: "es-ES" },
        configurable: true,
    });

    // El setter de cookie del navegador se modela con defineProperty.
    Object.defineProperty(document, "cookie", {
        get: () => cookieString,
        set: (v: string) => { cookieString = v; },
        configurable: true,
    });
}

beforeEach(installGlobals);
afterEach(() => {
    delete (globalThis as any).document;
    delete (globalThis as any).localStorage;
    delete (globalThis as any).window;
    delete (globalThis as any).navigator;
});

describe("language-manager", () => {
    it("falls back to the browser language when no cookie exists", () => {
        expect(getInitialLanguage()).toBe("es");
        Object.defineProperty(globalThis.navigator, "language", { value: "eu", configurable: true });
        expect(getInitialLanguage()).toBe("eu");
    });

    it("gives the cookie priority over the browser language", () => {
        document.cookie = "locale=en; path=/";
        Object.defineProperty(globalThis.navigator, "language", { value: "eu", configurable: true });
        expect(getInitialLanguage()).toBe("en");
    });

    it("falls back to the default (es) for unsupported browser languages", () => {
        Object.defineProperty(globalThis.navigator, "language", { value: "de-DE", configurable: true });
        expect(getInitialLanguage()).toBe("es");
    });

    it("detectBrowserLanguage returns the supported prefix or the default", () => {
        Object.defineProperty(globalThis.navigator, "language", { value: "en-US", configurable: true });
        expect(detectBrowserLanguage()).toBe("en");
        Object.defineProperty(globalThis.navigator, "language", { value: "fr", configurable: true });
        expect(detectBrowserLanguage()).toBe("es");
    });

    it("changeLanguage persists the cookie and dispatches the event", () => {
        changeLanguage("eu");
        expect(getLanguageCookie()).toBe("eu");
        expect(dispatched).toEqual(["eu"]);
        expect(docLang).toBe("eu");
    });

    it("changeLanguage ignores unsupported languages", () => {
        changeLanguage("xx");
        expect(getLanguageCookie()).toBeNull();
        expect(dispatched).toEqual([]);
    });

    it("the language-change event name matches the bus.eus convention", () => {
        expect(LANGUAGE_CHANGE_EVENT).toBe("bus.eus:language-change");
    });
});
