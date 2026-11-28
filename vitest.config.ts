import { resolve } from "path";
import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
    plugins: [svelte()],
    resolve: {
        alias: {
            "@": resolve(import.meta.dirname, "src"),
            siyuan: resolve(import.meta.dirname, "src/test/siyuan-stub.ts"),
        },
    },
    test: {
        projects: [
            { extends: true, test: { name: "unit", environment: "node",
                include: ["src/**/*.spec.ts", "src/**/*.test.ts"], exclude: ["src/**/*.client.spec.ts"] } },
            { extends: true, resolve: { conditions: ["browser"] }, test: { name: "components", environment: "happy-dom",
                include: ["src/**/*.client.spec.ts"] } },
        ],
    },
});
