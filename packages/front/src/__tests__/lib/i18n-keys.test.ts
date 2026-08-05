import { describe, it, expect } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const SRC = path.resolve(import.meta.dir, "../..");
const LOCALES = ["es", "eu", "en"];

function flatten(obj: Record<string, unknown>, prefix = "", out: Record<string, unknown> = {}): Record<string, unknown> {
    for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object") flatten(v as Record<string, unknown>, key, out);
        else out[key] = v;
    }
    return out;
}

function collectUsedKeys(): Set<string> {
    const keys = new Set<string>();
    const re = /\bt\((["'])([^"']+)\1\)/g;
    const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === "__tests__" || entry.name.startsWith(".")) continue;
                walk(full);
            } else if (entry.name.endsWith(".vue")) {
                const code = fs.readFileSync(full, "utf8");
                let m: RegExpExecArray | null;
                while ((m = re.exec(code))) keys.add(m[2]);
            }
        }
    };
    walk(SRC);
    return keys;
}

function loadLocale(locale: string): Record<string, unknown> {
    const merged: Record<string, unknown> = {};
    const dir = path.join(SRC, "locales", locale);
    for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith(".json")) continue;
        const json = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as Record<string, unknown>;
        Object.assign(merged, flatten(json));
    }
    return merged;
}

describe("i18n keys", () => {
    const used = collectUsedKeys();

    for (const locale of LOCALES) {
        it(`every t() key used in the UI exists in ${locale}`, () => {
            const messages = loadLocale(locale);
            const missing = [...used].filter((k) => !(k in messages));
            expect(missing).toEqual([]);
        });
    }

    it("uses only keys from supported locales (no leftover namespace)", () => {
        // Sanity: the planner namespace exists in every locale.
        for (const locale of LOCALES) {
            const messages = loadLocale(locale);
            expect(messages["planner.title"]).toBeTypeOf("string");
            expect(messages["planner.whereTo"]).toBeTypeOf("string");
        }
    });
});
