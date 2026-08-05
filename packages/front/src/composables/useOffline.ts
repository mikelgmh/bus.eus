import { ref, computed } from "vue";

const isOnline = ref(typeof navigator === "undefined" ? true : navigator.onLine);
const lastOnlineAt = ref(Date.now());

if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
        isOnline.value = true;
        lastOnlineAt.value = Date.now();
    });
    window.addEventListener("offline", () => {
        isOnline.value = false;
    });
}

export function useOffline() {
    const isOffline = computed(() => !isOnline.value);
    return { isOnline, isOffline, lastOnlineAt };
}
