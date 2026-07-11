declare global {
    interface Window {
        __API_URL__?: string;
    }
}

function getApiUrl(): string {
    if (typeof window !== "undefined") {
        return window.__API_URL__ || window.location.origin;
    }
    return import.meta.env.PUBLIC_API_URL || "http://localhost:3000";
}

function getWsUrl(): string {
    return getApiUrl().replace(/^http/, "ws") + "/ws";
}

export const API_URL = getApiUrl();
export const WS_URL = getWsUrl();
