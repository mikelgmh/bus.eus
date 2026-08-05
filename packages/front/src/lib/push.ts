import { API_URL, withLang } from "./api-url";
import { cacheGet } from "./offline-cache";

export interface ArrivalAlert {
    id: number;
    deviceId: string;
    stopCode: string;
    company?: string | null;
    line: string;
    destination?: string | null;
    minutes: number;
    active: boolean;
    createdAt: string;
}

export function getDeviceId(): string {
    const KEY = "bus.eus-device-id";
    let id = "";
    try {
        id = localStorage.getItem(KEY) || "";
    } catch {}
    if (!id) {
        id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random())).toString();
        try {
            localStorage.setItem(KEY, id);
        } catch {}
    }
    return id;
}

function parseEndpoint(endpoint: string): string {
    // Las URLs de FCM pueden incluir claves opcionales que web-push rechaza;
    // nos quedamos con la base de la suscripción.
    try {
        const url = new URL(endpoint);
        url.search = "";
        url.hash = "";
        return url.toString();
    } catch {
        return endpoint;
    }
}

export async function subscribeToPush(): Promise<boolean> {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return false;
    if (!("PushManager" in window)) return false;

    const registration = await navigator.serviceWorker.ready;

    let permission = Notification.permission;
    if (permission === "default") {
        permission = await Notification.requestPermission();
    }
    if (permission !== "granted") return false;

    const res = await fetch(withLang(`${API_URL}/api/push/vapid-public-key`)).catch(() => null);
    if (!res) return false;
    const { key } = (await res.json()) as { key?: string | null };
    if (!key) return false;

    const sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key),
    });

    const endpoint = parseEndpoint(sub.endpoint);
    const keys = sub.toJSON().keys as { p256dh: string; auth: string };
    const payload = {
        endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
        deviceId: getDeviceId(),
    };
    const reg = await fetch(`${API_URL}/api/push/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    }).catch(() => null);
    return !!reg && reg.ok;
}

export async function createArrivalAlert(input: { stopCode: string; company?: string; line: string; destination?: string; minutes: number }): Promise<number | null> {
    const res = await fetch(`${API_URL}/api/push/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, deviceId: getDeviceId() }),
    }).catch(() => null);
    if (!res || !res.ok) return null;
    const json = (await res.json()) as { id: number };
    return json.id ?? null;
}

export async function listArrivalAlerts(): Promise<ArrivalAlert[]> {
    const res = await fetch(withLang(`${API_URL}/api/push/alerts?deviceId=${encodeURIComponent(getDeviceId())}`)).catch(() => null);
    if (!res) return [];
    const json = (await res.json()) as { data: ArrivalAlert[] };
    return json.data ?? [];
}

export async function cancelArrivalAlert(id: number): Promise<boolean> {
    const res = await fetch(`${API_URL}/api/push/alerts/${id}?deviceId=${encodeURIComponent(getDeviceId())}`, { method: "DELETE" }).catch(() => null);
    return !!res && res.ok;
}

export async function isSubscribed(): Promise<boolean> {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return false;
    try {
        const registration = await navigator.serviceWorker.ready;
        const sub = await registration.pushManager.getSubscription();
        return !!sub;
    } catch {
        return false;
    }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const raw = atob(base64);
    const outputArray = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) outputArray[i] = raw.charCodeAt(i);
    return outputArray;
}
