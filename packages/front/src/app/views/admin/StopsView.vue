<script setup lang="ts">
const columns = [
    { key: "code", label: "Código", searchable: true },
    { key: "name", label: "Nombre", searchable: true },
    { key: "company", label: "Compañía" },
    { key: "latitude", label: "Latitud" },
    { key: "longitude", label: "Longitud" },
];
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-4">Paradas</h2>
        <AdminTable
            endpoint="/api/admin/stops"
            :columns="columns"
            :page-size="20"
            search-placeholder="Buscar por nombre o código..."
        />
    </div>
</template>
