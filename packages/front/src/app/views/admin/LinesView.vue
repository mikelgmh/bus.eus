<script setup lang="ts">
import type { TableColumn } from "../../../types/table";

const columns: TableColumn[] = [
    { key: "code", label: "Código", type: "Text", searchable: true },
    { key: "description", label: "Descripción", type: "Text", searchable: true },
    { key: "company", label: "Compañía", type: "Text" },
    { key: "operator", label: "Operador", type: "Text" },
];
</script>

<template>
    <div>
        <h2 class="text-2xl font-black text-gray-900 mb-4">Líneas</h2>
        <GenericTable
            :columns="columns"
            endpoint="/api/admin/lines"
            data-result-key="data"
            item-key="code"
            :page-size="20"
            search-placeholder="Buscar por código o descripción..."
        />
    </div>
</template>
