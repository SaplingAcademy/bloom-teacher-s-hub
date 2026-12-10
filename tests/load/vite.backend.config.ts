// Empacota tests/load/backend.ts (com os módulos reais de src/) para Node 22. Só para o teste local.
import { defineConfig } from "vite";
import path from "node:path";
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "../../src") } },
  build: {
    ssr: path.resolve(import.meta.dirname, "backend.ts"),
    outDir: "/tmp/bloom-load-backend",
    emptyOutDir: true,
    target: "node22",
    rollupOptions: { output: { format: "es", entryFileNames: "backend.mjs" } },
  },
  ssr: { noExternal: true },
  logLevel: "warn",
});
