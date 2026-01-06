import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        contentScript: resolve("src/contentScript.ts"),
        popup: resolve("src/popup.html"),
      },
      output: {
        entryFileNames: "[name].js",
      },
    },
  },
});
