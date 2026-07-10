<script setup lang="ts">
const columns = [
    { key: "code", label: "Código", searchable: true },
    { key: "description", label: "Descripción", searchable: true },
    { key: "company", label: "Compañía" },
    { key: "operator", label: "Operador" },
];
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-4">Líneas</h2>
        <AdminTable
            endpoint="/api/admin/lines"
            :columns="columns"
            :page-size="20"
            search-placeholder="Buscar por código o descripción..."
        />
    </div>
</template>
