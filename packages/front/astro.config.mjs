import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import vue from "@astrojs/vue";
import tailwindcss from "@tailwindcss/vite";
import Components from "unplugin-vue-components/vite";
import AutoImport from "unplugin-auto-import/vite";
import { boneyardPlugin } from "boneyard-js/vite";
import AstroPWA from "@vite-pwa/astro";

const pwaEnabled = process.env.PWA_ENABLED !== "false";

const pwaIntegration = pwaEnabled
    ? AstroPWA({
          registerType: "prompt",
          includeAssets: ["icon.png", "favicon.svg"],
          manifest: {
              name: "bus.eus",
              short_name: "bus.eus",
              description: "Agregador de transporte público de Bizkaia",
              theme_color: "#005bb7",
              background_color: "#ffffff",
              display: "standalone",
              scope: "/",
              start_url: "/",
              icons: [
                  { src: "/manifest-icon-192.maskable.png", sizes: "192x192", type: "image/png", purpose: "any" },
                  { src: "/manifest-icon-192.maskable.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
                  { src: "/manifest-icon-512.maskable.png", sizes: "512x512", type: "image/png", purpose: "any" },
                  { src: "/manifest-icon-512.maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
              ],
          },
          workbox: {
              globPatterns: ["**/*.{css,js,html,svg,png,webp,woff2}"],
              globIgnores: ["**/apple-splash-*", "**/screenshot-*"],
              runtimeCaching: [
                  {
                      urlPattern: /^https?:\/\/.*\/api\/.*/i,
                      handler: "NetworkFirst",
                      options: {
                          cacheName: "api-cache",
                          expiration: {
                              maxEntries: 100,
                              maxAgeSeconds: 60 * 60,
                          },
                      },
                  },
              ],
          },
          devOptions: {
              enabled: false,
              type: "module",
          },
      })
    : undefined;

export default defineConfig({
    output: "server",
    adapter: node({ mode: "standalone" }),
    integrations: [
        vue({
            appEntrypoint: "/src/lib/vue-app-setup.ts",
        }),
        ...(pwaIntegration ? [pwaIntegration] : []),
    ],
    vite: {
        ssr: {
            external: ["workbox-window"],
        },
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
