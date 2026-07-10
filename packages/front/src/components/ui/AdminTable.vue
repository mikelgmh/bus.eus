<script setup lang="ts">
import { ref, watch, onMounted } from "vue";
import { authClient } from "../../lib/auth-client";

const API_URL = import.meta.env.PUBLIC_API_URL || (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");

const props = withDefaults(defineProps<{
    endpoint: string;
    columns: { key: string; label: string; searchable?: boolean }[];
    pageSize?: number;
    searchPlaceholder?: string;
}>(), { pageSize: 20, searchPlaceholder: "Buscar..." });

const data = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const totalPages = ref(0);
const loading = ref(false);
const search = ref("");

async function loadData() {
    loading.value = true;
    const { data: session } = await authClient.getSession();
    if (!session) { loading.value = false; return; }
    const url = search.value
        ? `${API_URL}${props.endpoint}?page=${page.value}&limit=${props.pageSize}&search=${encodeURIComponent(search.value)}`
        : `${API_URL}${props.endpoint}?page=${page.value}&limit=${props.pageSize}`;
    const res = await fetch(url, {
        headers: { Authorization: `Bearer ${session.session.token}` },
    });
    if (res.ok) {
        const json = await res.json();
        data.value = json.data || json;
        total.value = json.total ?? data.value.length;
        totalPages.value = json.totalPages ?? Math.ceil(total.value / props.pageSize);
    }
    loading.value = false;
}

onMounted(loadData);

let timer: any;
watch(search, () => { clearTimeout(timer); page.value = 1; timer = setTimeout(loadData, 300); });
watch(page, loadData);
</script>

<template>
    <div>
        <input v-model="search" class="w-full max-w-md px-4 py-2.5 border border-gray-200 rounded-xl text-sm mb-4 focus:ring-2 focus:ring-primary focus:outline-none" :placeholder="searchPlaceholder" />
        <div v-if="loading && !data.length" class="text-gray-500 py-8 text-center">Cargando...</div>
        <div v-else-if="!data.length" class="text-gray-500 py-8 text-center">No hay resultados</div>
        <template v-else>
            <div class="bg-white rounded-xl border border-gray-100 shadow-sm overflow-x-auto">
                <table class="w-full text-sm">
                    <thead>
                        <tr class="bg-gray-50 text-left">
                            <th v-for="col in columns" :key="col.key" class="px-4 py-3 font-semibold text-gray-600 whitespace-nowrap">{{ col.label }}</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="(row, i) in data" :key="i" class="border-t border-gray-50 hover:bg-gray-50">
                            <td v-for="col in columns" :key="col.key" class="px-4 py-3 whitespace-nowrap">{{ row[col.key] ?? "-" }}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div v-if="totalPages > 1" class="flex items-center justify-between mt-4 text-sm">
                <p class="text-gray-500">{{ (page - 1) * pageSize + 1 }}-{{ Math.min(page * pageSize, total) }} de {{ total }}</p>
                <div class="flex gap-1">
                    <button :disabled="page <= 1" @click="page--" class="px-3 py-1 rounded-lg border border-gray-200 bg-white text-gray-700 disabled:opacity-30">←</button>
                    <button v-for="p in totalPages" :key="p" @click="page = p" :class="['px-3 py-1 rounded-lg border', p === page ? 'bg-primary text-white border-primary' : 'border-gray-200 bg-white text-gray-700']">{{ p }}</button>
                    <button :disabled="page >= totalPages" @click="page++" class="px-3 py-1 rounded-lg border border-gray-200 bg-white text-gray-700 disabled:opacity-30">→</button>
                </div>
            </div>
        </template>
    </div>
</template>
