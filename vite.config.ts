import { resolve } from "node:path";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { viteStaticCopy } from "vite-plugin-static-copy";
import zipPack from "vite-plugin-zip-pack";

const development = process.env.NODE_ENV === "development";
const outputDir = development ? "dev" : "dist";
export default defineConfig({
    resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
    plugins: [svelte(), viteStaticCopy({ targets: [
        { src: ["plugin.json", "icon.png", "preview.jpg", "README.md", "README.zh-CN.md", "LICENSE"], dest: "." },
        { src: "docs/images/*.jpg", dest: "docs/images", rename: { stripBase: true } },
        { src: "public/i18n/*.json", dest: "i18n", rename: { stripBase: true }, transform: (contents) => JSON.stringify(JSON.parse(contents.toString())) },
    ] })],
    publicDir: false,
    define: { "process.env.DEV_MODE": JSON.stringify(development), "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV) },
    build: {
        license: development ? false : { fileName: "THIRD-PARTY-LICENSES.md" },
        // SiYuan reads the linked development directory while Vite is rebuilding it.
        outDir: outputDir, emptyOutDir: !development, sourcemap: development ? "inline" : false,
        lib: { entry: resolve(import.meta.dirname, "src/index.ts"), formats: ["cjs"], fileName: () => "index.js", cssFileName: "index" },
        rollupOptions: {
            external: ["siyuan", "process"],
            plugins: development ? [] : [zipPack({ inDir: "dist", outDir: ".", outFileName: "package.zip" })],
            output: { assetFileNames: (asset) => asset.name ?? "asset" },
        },
    },
});
