
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    // No data: URIs (the CSP has font-src 'self' only), so fonts stay real files.
    assetsInlineLimit: 0,
  },
  // The voice worker loads these late. Without this line the first `npm run dev` reloads the page in the middle of the voice download.
  optimizeDeps: { include: ["onnxruntime-web/wasm", "misaki-js"] },
  worker: { format: "es" },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    testTimeout: 15000,
  },
});
