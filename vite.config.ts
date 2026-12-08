import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Config PostCSS vide : empêche Vite de reprendre celle d'un dossier parent.
  css: { postcss: {} },
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
});
