<script setup lang="ts">
import { ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { authClient } from "../../../lib/auth-client";

const { t } = useI18n();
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
        error.value = authError.message || t("admin.login.invalid");
        return;
    }
    router.push("/admin");
}
</script>

<template>
    <div class="min-h-dvh flex items-center justify-center bg-admin-background p-4">
        <div class="w-full max-w-sm bg-admin-card rounded-2xl shadow-lg p-8 border border-admin-border/70">
            <div class="text-center mb-8">
                <h1 class="text-2xl font-black text-admin-foreground">bus.eus</h1>
                <p class="text-sm text-admin-muted-foreground mt-1">{{ t('admin.login.panel') }}</p>
            </div>

            <form @submit.prevent="login" class="flex flex-col gap-4">
                <div>
                    <label class="block text-sm font-semibold text-admin-foreground mb-1">{{ t('admin.login.email') }}</label>
                    <input
                        v-model="email"
                        type="email"
                        required
                        class="w-full px-4 py-2.5 rounded-xl bg-admin-muted/60 border border-transparent text-sm text-admin-foreground placeholder:text-admin-muted-foreground/60 outline-none focus:ring-2 focus:ring-admin-primary/30"
                        placeholder="admin@bus.eus"
                    />
                </div>
                <div>
                    <label class="block text-sm font-semibold text-admin-foreground mb-1">{{ t('admin.login.password') }}</label>
                    <input
                        v-model="password"
                        type="password"
                        required
                        class="w-full px-4 py-2.5 rounded-xl bg-admin-muted/60 border border-transparent text-sm text-admin-foreground placeholder:text-admin-muted-foreground/60 outline-none focus:ring-2 focus:ring-admin-primary/30"
                        placeholder="••••••••"
                    />
                </div>

                <p v-if="error" class="text-sm text-admin-destructive font-medium">{{ error }}</p>

                <button
                    type="submit"
                    :disabled="loading"
                    class="w-full py-2.5 bg-admin-primary text-admin-primary-foreground font-bold rounded-xl hover:bg-admin-primary-glow active:scale-95 transition-all disabled:opacity-50"
                >
                    {{ loading ? t('admin.login.entering') : t('admin.login.submit') }}
                </button>
            </form>

            <p class="text-xs text-admin-muted-foreground text-center mt-6">{{ t('admin.login.authorizedOnly') }}</p>
        </div>
    </div>
</template>
