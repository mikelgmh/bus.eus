<script setup lang="ts">
const CONSENT_KEY = "bus.eus-consent";

function resetConsent() {
    localStorage.removeItem(CONSENT_KEY);
    window.location.reload();
}
</script>

<template>
    <main class="h-dvh overflow-y-auto bg-slate-50 text-slate-900 pb-24 no-scrollbar">
        <header class="sticky top-0 z-30 bg-gradient-to-br from-slate-700 to-slate-500 text-white rounded-b-3xl shadow-lg shadow-slate-700/30">
            <div class="px-5 pt-8 pb-5">
                <p class="text-xs font-medium uppercase tracking-[0.18em] text-white/70">
                    Configuración
                </p>
                <h1 class="mt-1 text-2xl font-bold tracking-tight">Ajustes</h1>
            </div>
        </header>

        <div class="px-4 mt-4 flex flex-col gap-4">
                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">Información legal</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 overflow-hidden">
                        <a href="/privacidad" target="_blank" class="flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors border-b border-slate-100">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">shield</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">Política de privacidad</p>
                                    <p class="text-xs text-slate-500 mt-0.5">Cómo tratamos tus datos</p>
                                </div>
                            </div>
                            <span class="material-symbols-outlined text-slate-400 text-[20px]">open_in_new</span>
                        </a>
                        <a href="/terminos" target="_blank" class="flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">description</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">Términos de uso</p>
                                    <p class="text-xs text-slate-500 mt-0.5">Condiciones del servicio</p>
                                </div>
                            </div>
                            <span class="material-symbols-outlined text-slate-400 text-[20px]">open_in_new</span>
                        </a>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">Privacidad</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 overflow-hidden">
                        <div class="px-5 py-4 border-b border-slate-100">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">analytics</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">Analítica con Umami</p>
                                    <p class="text-xs text-slate-500 mt-0.5">Datos anónimos y agregados, sin cookies</p>
                                </div>
                            </div>
                        </div>
                        <div class="px-5 py-4 border-b border-slate-100">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-primary text-[22px]">location_on</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">Ubicación</p>
                                    <p class="text-xs text-slate-500 mt-0.5">Se envía al servidor para paradas cercanas, se descarta al instante</p>
                                </div>
                            </div>
                        </div>
                        <button @click="resetConsent" class="w-full flex items-center justify-between px-5 py-4 hover:bg-slate-50 active:bg-slate-100 transition-colors text-left cursor-pointer">
                            <div class="flex items-center gap-3">
                                <span class="material-symbols-outlined text-red-500 text-[22px]">refresh</span>
                                <div>
                                    <p class="font-bold text-sm text-slate-900">Restablecer consentimiento</p>
                                    <p class="text-xs text-slate-500 mt-0.5">Volver a mostrar el aviso de privacidad</p>
                                </div>
                            </div>
                        </button>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">Desarrollador</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 px-5 py-3 space-y-1">
                        <p class="font-bold text-sm text-slate-900">Mikel Granero</p>
                        <p class="text-xs text-slate-500">Desarrollador</p>
                        <a href="https://mikelgranero.com" target="_blank" class="text-xs text-primary hover:underline inline-flex items-center gap-1 mt-1">
                            <span>mikelgranero.com</span>
                            <span class="material-symbols-outlined text-[14px]">open_in_new</span>
                        </a>
                    </div>
                </section>

                <section>
                    <h2 class="text-[18px] font-black text-slate-900 mb-3">Acerca de</h2>
                    <div class="bg-white rounded-xl shadow-[0_4px_12px_rgba(0,0,0,0.03)] border border-slate-100 px-5 py-4 space-y-1">
                        <p class="font-bold text-sm text-slate-900">Bus.eus</p>
                        <p class="text-xs text-slate-500">Agregador de transporte público de Bizkaia</p>
                        <p class="text-xs text-slate-400 mt-2">&copy; 2026 Mikel Granero</p>
                    </div>
                </section>
            </div>
    </main>
</template>
