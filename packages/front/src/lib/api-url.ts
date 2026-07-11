function getApiUrl(): string {
    if (typeof window !== "undefined") {
        return window.location.origin;
    }
    return import.meta.env.PUBLIC_API_URL || "http://localhost:3000";
}

function getWsUrl(): string {
    return getApiUrl().replace(/^http/, "ws") + "/ws";
}

export const API_URL = getApiUrl();
export const WS_URL = getWsUrl();
