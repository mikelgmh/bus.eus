import type { App } from "vue";
import { createI18n } from "vue-i18n";
import { AVAILABLE_LANGUAGES, DEFAULT_LANGUAGE } from "../constants/languages";
import { getInitialLanguage, LANGUAGE_CHANGE_EVENT } from "../utils/language-manager";

const modules = import.meta.glob("../locales/*/*.json", { eager: true });

function loadMessages(): Record<string, any> {
    const messages: Record<string, any> = {};
    for (const path in modules) {
        const matched = path.match(/locales\/([a-z]+)\/(.*)\.json$/i);
        if (matched) {
            const locale = matched[1];
            const fileContent = (modules[path] as any).default;
            if (!messages[locale]) messages[locale] = {};
            Object.assign(messages[locale], fileContent);
        }
    }
    return messages;
}

declare global {
    interface Window {
        __INITIAL_LOCALE__?: string;
    }
}

function resolveInitialLocale(): string {
    // 1. SSR: locale inyectado por el middleware vía AsyncLocalStorage.
    //    Accedemos al Symbol global directamente (sin importar node:async_hooks,
    //    que rompería el bundle del cliente).
    if (import.meta.env.SSR) {
        try {
            const globalAny = globalThis as any;
            const storage = globalAny[Symbol.for("bus.eus.locale.storage")];
            if (storage && typeof storage.getStore === "function") {
                const ssrLocale = storage.getStore() as string | undefined;
                if (ssrLocale && AVAILABLE_LANGUAGES.some((l) => l.code === ssrLocale)) return ssrLocale;
            }
        } catch {
            // no-op
        }
    }
    // 2. Cliente: locale inyectado en el HTML antes de que Vue se inicialice
    if (typeof window !== "undefined" && window.__INITIAL_LOCALE__) {
        const injected = window.__INITIAL_LOCALE__;
        if (AVAILABLE_LANGUAGES.some((l) => l.code === injected)) return injected;
    }
    // 3. Cookie / localStorage / idioma del navegador
    return getInitialLanguage();
}

const i18n = createI18n({
    legacy: false,
    globalInjection: true,
    locale: resolveInitialLocale(),
    fallbackLocale: DEFAULT_LANGUAGE,
    messages: loadMessages(),
});

export default (app: App) => {
    app.use(i18n);

    if (typeof window !== "undefined") {
        window.addEventListener(LANGUAGE_CHANGE_EVENT, ((event: CustomEvent) => {
            const newLang = event.detail as string;
            if (newLang && i18n.global.locale.value !== newLang) {
                i18n.global.locale.value = newLang;
            }
        }) as EventListener);
    }
};
