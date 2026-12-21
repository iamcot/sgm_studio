import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The desktop app (Tauri) loads this same build, so keep paths relative.
export default defineConfig({
  base: "./",
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: { target: "es2022" },
});
