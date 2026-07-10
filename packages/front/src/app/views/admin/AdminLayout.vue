<script setup lang="ts">
import { authClient } from "../../../lib/auth-client";
import { useRouter } from "vue-router";

const router = useRouter();
const { data: session } = await authClient.getSession();

if (!session?.user || (session.user as any).role !== "admin") {
    router.push("/admin/login");
}
</script>

<template>
    <div v-if="session" class="min-h-dvh flex bg-gray-50">
        <aside class="w-64 bg-white border-r border-gray-200 flex flex-col shrink-0">
            <div class="p-5 border-b border-gray-100">
                <h1 class="text-lg font-black text-gray-900">bus.eus</h1>
                <p class="text-xs text-gray-400 mt-0.5">Panel de administración</p>
            </div>
            <nav class="flex-1 p-3 space-y-1">
                <router-link to="/admin" class="flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100 transition-colors" active-class="bg-primary/10 text-primary">
                    <span class="material-symbols-outlined text-lg">dashboard</span>
                    Dashboard
                </router-link>
                <router-link to="/admin/sync" class="flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100 transition-colors" active-class="bg-primary/10 text-primary">
                    <span class="material-symbols-outlined text-lg">sync</span>
                    Sincronizar
                </router-link>
                <router-link to="/admin/lines" class="flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100 transition-colors" active-class="bg-primary/10 text-primary">
                    <span class="material-symbols-outlined text-lg">route</span>
                    Líneas
                </router-link>
                <router-link to="/admin/stops" class="flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100 transition-colors" active-class="bg-primary/10 text-primary">
                    <span class="material-symbols-outlined text-lg">location_on</span>
                    Paradas
                </router-link>
                <router-link to="/admin/providers" class="flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-100 transition-colors" active-class="bg-primary/10 text-primary">
                    <span class="material-symbols-outlined text-lg">business</span>
                    Proveedores
                </router-link>
            </nav>
            <div class="p-3 border-t border-gray-100">
                <button @click="authClient.signOut(); router.push('/admin/login')" class="flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 transition-colors w-full">
                    <span class="material-symbols-outlined text-lg">logout</span>
                    Cerrar sesión
                </button>
            </div>
        </aside>
        <main class="flex-1 overflow-y-auto p-6">
            <router-view />
        </main>
    </div>
</template>
