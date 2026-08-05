<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { subscribeToPush, createArrivalAlert, cancelArrivalAlert, listArrivalAlerts, isPushAvailable, type ArrivalAlert } from "../../lib/push";
import { trackEvent } from "../../lib/umami";

const props = defineProps<{
    stopCode: string;
    line: string;
    company?: string;
    destination?: string;
}>();

const { t } = useI18n();

const open = ref(false);
const busy = ref(false);
const activeAlert = ref<ArrivalAlert | null>(null);
const error = ref("");

// El botón solo se muestra si el push puede funcionar realmente (ver
// isPushAvailable: navegador compatible, permiso no denegado e iOS instalada).
const canPush = computed(() => isPushAvailable());

const minuteOptions = [1, 5, 10, 15];

onMounted(async () => {
    const alerts = await listArrivalAlerts().catch(() => [] as ArrivalAlert[]);
    activeAlert.value =
        alerts.find((a) => a.stopCode === props.stopCode && a.line === props.line) ?? null;
});

async function enable() {
    error.value = "";
    busy.value = true;
    try {
        const ok = await subscribeToPush();
        if (!ok) {
            error.value = pushErrorMessage();
            return;
        }
        trackEvent("push_subscribed", { line: props.line, stop: props.stopCode });
    } finally {
        busy.value = false;
    }
}

// Distingue "permiso denegado" de "notificaciones no disponibles en este
// navegador/dispositivo" (p. ej. sin service worker o app no instalada).
function pushErrorMessage(): string {
    if (typeof Notification !== "undefined" && Notification.permission !== "granted") {
        return t("push.permissionDenied");
    }
    return t("push.unavailable");
}

async function pickMinutes(minutes: number) {
    if (busy.value) return;
    error.value = "";
    busy.value = true;
    try {
        // Asegurar suscripción push (reutiliza la existente si la hay).
        const ok = await subscribeToPush();
        if (!ok) {
            error.value = pushErrorMessage();
            return;
        }
        const result = await createArrivalAlert({
            stopCode: props.stopCode,
            company: props.company,
            line: props.line,
            destination: props.destination,
            minutes,
        });
        if (!result.ok) {
            error.value = result.error || pushErrorMessage();
            return;
        }
        activeAlert.value = {
            id: result.id ?? 0,
            deviceId: "",
            stopCode: props.stopCode,
            company: props.company,
            line: props.line,
            destination: props.destination,
            minutes,
            active: true,
            createdAt: new Date().toISOString(),
        };
        open.value = false;
        trackEvent("push_alert_created", { line: props.line, stop: props.stopCode, minutes });
    } finally {
        busy.value = false;
    }
}

async function cancel() {
    if (!activeAlert.value) return;
    await cancelArrivalAlert(activeAlert.value.id);
    trackEvent("push_alert_cancelled", { line: props.line, stop: props.stopCode });
    activeAlert.value = null;
}
</script>

<template>
    <div v-if="canPush || activeAlert" class="relative">
        <button
            v-if="!activeAlert"
            @click="open = !open"
            :disabled="busy"
            class="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold bg-primary/10 text-primary active:scale-95 transition-all cursor-pointer disabled:opacity-50"
        >
            <span class="material-symbols-outlined text-[16px]">notifications_active</span>
            <span v-if="busy">{{ t('common.loading') }}</span>
            <span v-else>{{ t('push.remindMe') }}</span>
        </button>
        <button
            v-else
            @click="cancel"
            class="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold bg-emerald-50 text-emerald-700 active:scale-95 transition-all cursor-pointer"
        >
            <span class="material-symbols-outlined text-[16px]">notifications</span>
            <span>{{ t('push.already') }} · {{ activeAlert.minutes }} min</span>
        </button>

        <!-- Popover fijo centrado (siempre dentro de pantalla en móvil) -->
        <div
            v-if="open && !activeAlert"
            class="fixed inset-x-0 z-50 px-6"
            style="bottom: calc(env(safe-area-inset-bottom) + 5.5rem)"
        >
            <div class="mx-auto max-w-xs bg-white rounded-2xl border border-slate-200 shadow-xl p-3">
                <p class="px-2 pt-1 pb-2 text-[11px] font-bold text-slate-500 text-center">{{ t('push.setAlert') }}</p>
                <div class="grid grid-cols-4 gap-1.5">
                    <button
                        v-for="m in minuteOptions"
                        :key="m"
                        @click="pickMinutes(m)"
                        :disabled="busy"
                        class="rounded-lg py-2.5 text-xs font-bold text-primary bg-primary/10 hover:bg-primary/20 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                    >
                        {{ m }}
                    </button>
                </div>
                <p class="px-2 pt-2 text-[10px] text-slate-400 text-center">{{ t('common.minutes') }}</p>
                <p v-if="error" class="px-2 pt-1 text-[10px] text-red-500 font-medium text-center">{{ error }}</p>
            </div>
        </div>
    </div>
</template>
