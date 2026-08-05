import { ref, computed } from "vue";

const isOnline = ref(typeof navigator === "undefined" ? true : navigator.onLine);
const lastOnlineAt = ref(Date.now());
let listenersRegistered = false;

export function useOffline() {
    // Registro perezoso: solo al primer uso se escuchan los eventos de red.
    // (Mejor para tests y evita registrar listeners al importar el módulo.)
    if (typeof window !== "undefined" && !listenersRegistered) {
        listenersRegistered = true;
        window.addEventListener("online", () => {
            isOnline.value = true;
            lastOnlineAt.value = Date.now();
        });
        window.addEventListener("offline", () => {
            isOnline.value = false;
        });
    }
    const isOffline = computed(() => !isOnline.value);
    return { isOnline, isOffline, lastOnlineAt };
}
