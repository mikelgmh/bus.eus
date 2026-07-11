function getApiUrl(): string {
    if (import.meta.env.PUBLIC_API_URL) {
        return import.meta.env.PUBLIC_API_URL;
    }
    if (typeof window !== "undefined") {
        return window.location.origin;
    }
    return "http://localhost:3000";
}

function getWsUrl(): string {
    return getApiUrl().replace(/^http/, "ws") + "/ws";
}

export const API_URL = getApiUrl();
export const WS_URL = getWsUrl();
