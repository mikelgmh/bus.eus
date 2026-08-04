<script setup lang="ts">
import { ref, onMounted } from "vue";
import Modal from "./ui/modals/Modal.vue";
import { trackEvent } from "../lib/umami";

const CONSENT_KEY = "bus.eus-consent";
const isOpen = ref(false);
const hasAccepted = ref(false);
const loading = ref(true);

onMounted(() => {
    const stored = localStorage.getItem(CONSENT_KEY);
    if (stored === "accepted") {
        hasAccepted.value = true;
    } else {
        isOpen.value = true;
        trackEvent("consent_shown");
    }
    loading.value = false;
});

function accept() {
    localStorage.setItem(CONSENT_KEY, "accepted");
    hasAccepted.value = true;
    isOpen.value = false;
    trackEvent("consent_accepted");
}
</script>

<template>
    <div v-if="!loading && !hasAccepted">
        <Modal
            :is-open="isOpen"
            :on-close="() => {}"
            title="Aceptación de términos"
            subtitle="Lee y acepta nuestras condiciones para continuar"
            max-width="max-w-lg"
        >
            <div class="space-y-5">
                <p class="text-sm text-slate-600 leading-relaxed">
                    Antes de utilizar Bus.eus, necesitamos que aceptes nuestros términos de uso y política de privacidad.
                </p>

                <div class="bg-primary/5 border border-primary/10 rounded-2xl p-4 space-y-3">
                    <h3 class="font-bold text-sm text-slate-900 flex items-center gap-2">
                        <span class="material-symbols-outlined text-primary text-[18px]">analytics</span>
                        Analítica con Umami
                    </h3>
                    <p class="text-xs text-slate-600 leading-relaxed">
                        Utilizamos <strong>Umami</strong>, una plataforma de analítica respetuosa con la privacidad que <strong>no utiliza cookies</strong> ni recopila datos personales. Solo recogemos datos anónimos y agregados (páginas visitadas, navegador, país aproximado) para mejorar el servicio.
                    </p>
                </div>

                <div class="bg-primary/5 border border-primary/10 rounded-2xl p-4 space-y-3">
                    <h3 class="font-bold text-sm text-slate-900 flex items-center gap-2">
                        <span class="material-symbols-outlined text-primary text-[18px]">location_on</span>
                        Ubicación
                    </h3>
                    <p class="text-xs text-slate-600 leading-relaxed">
                        Solo utilizamos tu ubicación para mostrarte las paradas cercanas en el mapa. Las coordenadas se envían al servidor para procesar la petición, pero <strong>no se almacenan</strong>: se descartan inmediatamente tras finalizar el cálculo. No se registran, no se persisten, ni se comparten con nadie.
                    </p>
                </div>

                <div class="bg-amber-50 border border-amber-200 rounded-2xl p-4">
                    <p class="text-xs text-amber-800 leading-relaxed">
                        <strong>Importante:</strong> No recogemos datos personales, no vendemos datos a absolutamente nadie, y no es necesario registrarse para usar el servicio.
                    </p>
                </div>

                <div class="flex flex-col gap-2 text-sm">
                    <a href="/privacidad" target="_blank" class="text-primary font-bold hover:underline flex items-center gap-1">
                        <span class="material-symbols-outlined text-[16px]">open_in_new</span>
                        Política de privacidad
                    </a>
                    <a href="/terminos" target="_blank" class="text-primary font-bold hover:underline flex items-center gap-1">
                        <span class="material-symbols-outlined text-[16px]">open_in_new</span>
                        Términos de uso
                    </a>
                </div>
            </div>

            <template #footer>
                <button
                    @click="accept"
                    class="w-full sm:w-auto bg-primary text-white font-bold px-8 py-3 rounded-xl hover:brightness-110 active:scale-95 transition-all cursor-pointer"
                >
                    Aceptar y continuar
                </button>
            </template>
        </Modal>
    </div>
</template>
