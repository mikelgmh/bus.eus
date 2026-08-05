/// <reference lib="webworker" />
import { precacheAndRoute, cleanupOutdatedCaches } from "workbox-precaching";
import { registerRoute } from "workbox-routing";
import { NetworkFirst } from "workbox-strategies";
import { ExpirationPlugin } from "workbox-expiration";

declare let self: ServiceWorkerGlobalScope & typeof globalThis;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Caché de la API (NetworkFirst, igual que antes pero dentro del SW custom).
registerRoute(
    /^https?:\/\/.*\/api\/.*/i,
    new NetworkFirst({
        cacheName: "api-cache",
        plugins: [
            new ExpirationPlugin({
                maxEntries: 100,
                maxAgeSeconds: 60 * 60,
            }),
        ],
    }),
);

// Notificaciones push de llegada.
self.addEventListener("push", (event) => {
    let data: any = {};
    try {
        data = event.data ? event.data.json() : {};
    } catch {
        data = {};
    }

    const title = data.title || "Bus.eus";
    const body = data.body || data.destination || "";
    const url = data.url || "/";

    const options: NotificationOptions = {
        body,
        icon: "/manifest-icon-192.maskable.png",
        badge: "/manifest-icon-192.maskable.png",
        data: { url },
        vibrate: [100, 50, 100],
    };

    event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const url = (event.notification.data as any)?.url || "/";

    event.waitUntil(
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if ("focus" in client) {
                    client.focus();
                    if (url && "navigate" in client) client.navigate(url);
                    return;
                }
            }
            if ("openWindow" in self.clients) return self.clients.openWindow(url);
        }),
    );
});
