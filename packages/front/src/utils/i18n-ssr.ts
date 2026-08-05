import { AVAILABLE_LANGUAGES, DEFAULT_LANGUAGE, LANGUAGE_COOKIE_NAME } from "../constants/languages";

function toPrefix(code: string | null | undefined): string | null {
    if (!code) return null;
    return code.split("-")[0].toLowerCase();
}

export function getAvailableLocales(): string[] {
    return AVAILABLE_LANGUAGES.map((l) => l.code);
}

/**
 * Detecta el idioma desde una petición HTTP. Prioridad:
 * cookie (`locale`) > Accept-Language > default.
 */
export function detectLocale(request: Request): string {
    const availableCodes = getAvailableLocales();

    const cookieHeader = request.headers.get("cookie");
    if (cookieHeader) {
        const cookies = Object.fromEntries(
            cookieHeader.split(";").map((c) => {
                const [k, ...v] = c.split("=");
                return [k.trim(), decodeURIComponent((v || []).join("="))];
            }),
        );
        const cookieLocale = toPrefix(cookies[LANGUAGE_COOKIE_NAME]);
        if (cookieLocale && availableCodes.includes(cookieLocale)) return cookieLocale;
    }

    const acceptLanguage = request.headers.get("accept-language");
    if (acceptLanguage) {
        const languages = acceptLanguage.split(",").map((lang) => toPrefix(lang.split(";")[0]));
        for (const lang of languages) {
            if (lang && availableCodes.includes(lang)) return lang;
        }
    }

    return DEFAULT_LANGUAGE;
}
