import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import vue from "@astrojs/vue";
import tailwindcss from "@tailwindcss/vite";
import Components from "unplugin-vue-components/vite";
import AutoImport from "unplugin-auto-import/vite";
import { boneyardPlugin } from "boneyard-js/vite";

export default defineConfig({
    output: "server",
    adapter: node({ mode: "standalone" }),
    integrations: [
        vue({
            appEntrypoint: "/src/lib/vue-app-setup.ts",
        }),
    ],
    vite: {
        server: {
            proxy: {
                "/api": "http://localhost:3000",
            },
            watch: {
                ignored: ["**/src/bones/**"],
            },
        },
        plugins: [
            tailwindcss(),
            boneyardPlugin({ routes: ["/", "/paradas/0507"] }),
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
