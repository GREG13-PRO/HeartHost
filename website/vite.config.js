import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  root: "app",
  // GitHub Pages serves the site under the name of the repository.
  base: "/HeartHost/",
  plugins: [react()],
  ssr: { noExternal: true },
  build:
    mode === "open"
      ? // Everything in one place, for the page that opens with a double click.
        { outDir: "../dist-open", emptyOutDir: false, assetsInlineLimit: 1e8, copyPublicDir: false, rollupOptions: { output: { format: "iife" } } }
      : { outDir: "../dist", emptyOutDir: false },
}));
