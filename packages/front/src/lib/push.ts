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

/**
 * ¿Puede funcionar el push en este navegador/dispositivo?
 * - Debe tener PushManager + Notification + service worker
 * - Permiso no denegado (si se denegó, hay que cambiarlo en ajustes)
 * - En iOS solo funciona con la app instalada (standalone)
 */
export function isPushAvailable(): boolean {
    if (typeof window === "undefined") return false;
    if (typeof PushManager === "undefined" || typeof Notification === "undefined") return false;
    if (Notification.permission === "denied") return false;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (isIOS) {
        const standalone = window.matchMedia("(display-mode: standalone)").matches ||
            (navigator as any).standalone === true;
        if (!standalone) return false;
    }
    return true;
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

async function serviceWorkerReady(): Promise<ServiceWorkerRegistration | null> {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
    // `navigator.serviceWorker.ready` puede colgarse para siempre si no hay SW
    // registrado (p. ej. en desarrollo), dejando el botón "busy" indefinidamente.
    try {
        return await Promise.race([
            navigator.serviceWorker.ready,
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error("sw-timeout")), 4000)),
        ]);
    } catch {
        return null;
    }
}

export async function subscribeToPush(): Promise<boolean> {
    if (typeof window === "undefined" || !("Notification" in window)) return false;
    try {
        // Pedir el permiso PRIMERO, dentro del gesto del usuario: si se hace
        // después de un await, el navegador puede ignorar requestPermission().
        let permission = Notification.permission;
        if (permission === "default") {
            permission = await Notification.requestPermission();
        }
        if (permission !== "granted") return false;

        if (!("serviceWorker" in navigator) || !("PushManager" in window)) return false;

        const registration = await serviceWorkerReady();
        if (!registration) return false;

        const res = await fetch(withLang(`${API_URL}/api/push/vapid-public-key`)).catch(() => null);
        if (!res) return false;
        const { key } = (await res.json()) as { key?: string | null };
        if (!key) return false;

        let sub = await registration.pushManager.getSubscription().catch(() => null);
        if (!sub) {
            sub = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(key),
            });
        }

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
    } catch {
        return false;
    }
}

export interface CreateAlertResult {
    ok: boolean;
    id?: number;
    error?: string;
}

export async function createArrivalAlert(input: { stopCode: string; company?: string; line: string; destination?: string; minutes: number }): Promise<CreateAlertResult> {
    const res = await fetch(`${API_URL}/api/push/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, deviceId: getDeviceId() }),
    }).catch(() => null);
    if (!res) return { ok: false };
    if (!res.ok) {
        let error = "";
        try {
            error = ((await res.json()) as { error?: string }).error || "";
        } catch {}
        return { ok: false, error };
    }
    const json = (await res.json()) as { id: number };
    return { ok: true, id: json.id ?? undefined };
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
