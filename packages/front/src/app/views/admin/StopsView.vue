<script setup lang="ts">
import type { TableColumn } from "../../../types/table";

const columns: TableColumn[] = [
    { key: "code", label: "Código", type: "Text", searchable: true },
    { key: "name", label: "Nombre", type: "Text", searchable: true },
    { key: "company", label: "Compañía", type: "Text" },
    { key: "latitude", label: "Latitud", type: "Number" },
    { key: "longitude", label: "Longitud", type: "Number" },
];
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-4">Paradas</h2>
        <GenericTable
            :columns="columns"
            endpoint="/api/admin/stops"
            data-result-key="data"
            item-key="code"
            :page-size="20"
            search-placeholder="Buscar por nombre o código..."
        />
    </div>
</template>
