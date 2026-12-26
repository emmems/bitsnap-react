import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The example consumes the built package (`dist/`), like a real shop.
export default defineConfig({
  resolve: { dedupe: ["react", "react-dom"] },
  // The library's PostCSS config would prefix this app's selectors.
  css: { postcss: { plugins: [] } },
  plugins: [react()],
  server: { port: 5198 },
});
