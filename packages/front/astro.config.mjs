import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import vue from "@astrojs/vue";
import tailwindcss from "@tailwindcss/vite";
import Components from "unplugin-vue-components/vite";
import AutoImport from "unplugin-auto-import/vite";

export default defineConfig({
    output: "server",
    adapter: node({ mode: "standalone" }),
    integrations: [
        vue({
            template: { compilerOptions: { isCustomElement: (tag) => tag === "phantom-ui" } },
            appEntrypoint: "/src/lib/vue-app-setup.ts",
        }),
    ],
    vite: {
        server: {
            proxy: {
                "/api": "http://localhost:3000",
            },
        },
        plugins: [
            tailwindcss(),
            Components({
                dirs: ["src/components/ui"],
                extensions: ["vue"],
                deep: true,
                dts: false,
            }),
            AutoImport({
                imports: ["vue", "vue-router", "pinia"],
                dts: false,
            }),
        ],
        resolve: {
            alias: {
                "@": "./src",
                "@components": "./src/components",
                "@lib": "./src/lib",
            },
        },
    },
});
