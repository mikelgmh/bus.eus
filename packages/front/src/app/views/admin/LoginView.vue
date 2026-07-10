<script setup lang="ts">
import { authClient } from "../../../lib/auth-client";

const email = ref("");
const password = ref("");
const error = ref("");
const loading = ref(false);
const router = useRouter();

async function login() {
    error.value = "";
    loading.value = true;
    const { data, error: authError } = await authClient.signIn.email({
        email: email.value,
        password: password.value,
    });
    loading.value = false;

    if (authError) {
        error.value = authError.message || "Error al iniciar sesión";
        return;
    }
    router.push("/admin");
}
</script>

<template>
    <div class="min-h-dvh flex items-center justify-center bg-gray-50 p-4">
        <div class="w-full max-w-sm bg-white rounded-2xl shadow-lg p-8">
            <div class="text-center mb-8">
                <h1 class="text-2xl font-black text-gray-900">bus.eus</h1>
                <p class="text-sm text-gray-500 mt-1">Panel de administración</p>
            </div>

            <form @submit.prevent="login" class="flex flex-col gap-4">
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-1">Email</label>
                    <input v-model="email" type="email" required class="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-primary focus:outline-none" placeholder="admin@bus.eus" />
                </div>
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-1">Contraseña</label>
                    <input v-model="password" type="password" required class="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:ring-2 focus:ring-primary focus:outline-none" placeholder="••••••••" />
                </div>

                <p v-if="error" class="text-sm text-red-600 font-medium">{{ error }}</p>

                <button type="submit" :disabled="loading" class="w-full py-2.5 bg-primary text-white font-bold rounded-xl active:scale-95 transition-transform disabled:opacity-50">
                    {{ loading ? "Entrando..." : "Iniciar sesión" }}
                </button>
            </form>

            <p class="text-xs text-gray-400 text-center mt-6">Solo personal autorizado</p>
        </div>
    </div>
</template>
