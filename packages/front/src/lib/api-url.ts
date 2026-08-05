import { getInitialLanguage } from "../utils/language-manager";

const raw = import.meta.env.PUBLIC_API_URL || "";

export const API_URL = raw;

export const WS_URL = raw
    ? raw.replace(/^http/, "ws") + "/ws"
    : "ws://localhost:3000/ws";

/**
 * Añade el idioma actual como query param `lang` a una ruta de la API,
 * para que el backend devuelva los datos localizados (alertas, tipos, ...).
 */
export function withLang(path: string): string {
    let lang = "";
    try {
        lang = getInitialLanguage();
    } catch {
        lang = "";
    }
    if (!lang) return path;
    const sep = path.includes("?") ? "&" : "?";
    return `${path}${sep}lang=${encodeURIComponent(lang)}`;
}
