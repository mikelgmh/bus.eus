export interface Language {
    code: string;
    label: string;
    name: string;
    nativeName: string;
}

export const AVAILABLE_LANGUAGES: Language[] = [
    { code: "es", label: "ES", name: "Español", nativeName: "Español" },
    { code: "eu", label: "EU", name: "Euskera", nativeName: "Euskara" },
    { code: "en", label: "EN", name: "Inglés", nativeName: "English" },
];

export const DEFAULT_LANGUAGE = "es";

export const LANGUAGE_COOKIE_NAME = "locale";
