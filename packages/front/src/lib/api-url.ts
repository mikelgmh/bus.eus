const raw = import.meta.env.PUBLIC_API_URL || "";

export const API_URL = raw;

export const WS_URL = raw
    ? raw.replace(/^http/, "ws") + "/ws"
    : "ws://localhost:3000/ws";

