import { AVAILABLE_LANGUAGES, DEFAULT_LANGUAGE, LANGUAGE_COOKIE_NAME } from "../constants/languages";

export const LANGUAGE_CHANGE_EVENT = "bus.eus:language-change";

export function getLanguageCookie(): string | null {
    if (typeof document === "undefined") return null;
    const cookies = Object.fromEntries(
        document.cookie.split(";").map((c) => {
            const [k, ...v] = c.split("=");
            return [k.trim(), decodeURIComponent((v || []).join("="))];
        }),
    );
    return cookies[LANGUAGE_COOKIE_NAME] || null;
}

export function setLanguageCookie(lang: string): void {
    if (typeof document === "undefined") return;
    document.cookie = `${LANGUAGE_COOKIE_NAME}=${lang}; path=/; max-age=31536000; samesite=lax`;
    try {
        localStorage.setItem(LANGUAGE_COOKIE_NAME, lang);
    } catch {
        // localStorage no disponible (modo privado, etc.)
    }
}

export function detectBrowserLanguage(): string {
    if (typeof navigator === "undefined") return DEFAULT_LANGUAGE;
    const browserLang = navigator.language;
    if (browserLang) {
        const prefix = browserLang.split("-")[0].toLowerCase();
        if (AVAILABLE_LANGUAGES.some((l) => l.code === prefix)) return prefix;
    }
    return DEFAULT_LANGUAGE;
}

export function getInitialLanguage(): string {
    const cookieLang = getLanguageCookie();
    if (cookieLang && AVAILABLE_LANGUAGES.some((l) => l.code === cookieLang)) return cookieLang;
    let saved: string | null = null;
    try {
        saved = localStorage.getItem(LANGUAGE_COOKIE_NAME);
    } catch {
        saved = null;
    }
    if (saved && AVAILABLE_LANGUAGES.some((l) => l.code === saved)) return saved;
    return detectBrowserLanguage();
}

export function changeLanguage(lang: string): void {
    const isSupported = AVAILABLE_LANGUAGES.some((l) => l.code === lang);
    if (!isSupported) {
        console.warn("[language-manager] Unsupported language:", lang);
        return;
    }

    setLanguageCookie(lang);
    if (typeof document !== "undefined") {
        document.documentElement.lang = lang;
    }
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(LANGUAGE_CHANGE_EVENT, { detail: lang }));
    }
}
