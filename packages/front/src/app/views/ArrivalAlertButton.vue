<script setup lang="ts">
import { ref, onMounted } from "vue";
import { useI18n } from "vue-i18n";
import { subscribeToPush, createArrivalAlert, cancelArrivalAlert, listArrivalAlerts, type ArrivalAlert } from "../../lib/push";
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
const canPush = ref(false);

const minuteOptions = [1, 5, 10, 15];

onMounted(async () => {
    canPush.value = typeof window !== "undefined" && "PushManager" in window && "Notification" in window;
    const alerts = await listArrivalAlerts().catch(() => [] as ArrivalAlert[]);
    activeAlert.value =
        alerts.find((a) => a.stopCode === props.stopCode && a.line === props.line) ?? null;
});

async function enable() {
    error.value = "";
    busy.value = true;
    try {
        if (Notification.permission !== "granted") {
            const ok = await subscribeToPush();
            if (!ok) {
                error.value = t("push.permissionDenied");
                return;
            }
        }
        trackEvent("push_subscribed", { line: props.line, stop: props.stopCode });
    } finally {
        busy.value = false;
    }
}

async function pickMinutes(minutes: number) {
    if (busy.value) return;
    error.value = "";
    busy.value = true;
    try {
        if (Notification.permission !== "granted") {
            const ok = await subscribeToPush();
            if (!ok) {
                error.value = t("push.permissionDenied");
                return;
            }
        }
        const id = await createArrivalAlert({
            stopCode: props.stopCode,
            company: props.company,
            line: props.line,
            destination: props.destination,
            minutes,
        });
        if (id == null) {
            error.value = t("push.permissionDenied");
            return;
        }
        activeAlert.value = {
            id,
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
    <div class="relative">
        <button
            v-if="!activeAlert"
            @click="open = !open"
            :disabled="busy || !canPush"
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

        <div
            v-if="open && !activeAlert"
            class="absolute right-0 top-full mt-2 z-40 w-48 bg-white rounded-xl border border-slate-200 shadow-lg p-2"
        >
            <p class="px-2 pt-1 pb-2 text-[11px] font-bold text-slate-500">{{ t('push.setAlert') }}</p>
            <div class="grid grid-cols-4 gap-1">
                <button
                    v-for="m in minuteOptions"
                    :key="m"
                    @click="pickMinutes(m)"
                    :disabled="busy"
                    class="rounded-lg py-2 text-xs font-bold text-primary bg-primary/10 hover:bg-primary/20 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                >
                    {{ m }}
                </button>
            </div>
            <p class="px-2 pt-2 text-[10px] text-slate-400 text-center">{{ t('common.minutes') }}</p>
            <p v-if="error" class="px-2 pt-1 text-[10px] text-red-500 font-medium">{{ error }}</p>
        </div>
    </div>
</template>
