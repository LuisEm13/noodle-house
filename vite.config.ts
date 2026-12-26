import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
export default defineConfig(({ mode }) => ({
  // The default dev server uses sample data even when .env.local is present.
  envDir: ["development", "demo", "uitest", "hosted-demo"].includes(mode)
    ? false
    : undefined,
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
  build: {
    outDir:
      mode === "hosted-demo" ? "dist-demo/noodle-house-demo/dist" : "dist",
    rollupOptions: {
      output: { manualChunks: { supabase: ["@supabase/supabase-js"] } },
    },
  },
  server: {
    host: "127.0.0.1",
    strictPort: true,
    watch: { ignored: ["**/.local/**", "**/test-results/**"] },
    fs: { deny: [".env", ".env.*", "**/.git/**", "**/.local/**", "**/*.pem"] },
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "local-example",
      apply: "serve",
      async configureServer(server) {
        if (
          server.config.env.VITE_SUPABASE_URL ||
          server.config.env.VITE_SUPABASE_PUBLISHABLE_KEY
        )
          return;
        const { default: mount } = await import("./local/server.mjs");
        // Vite may configure a replacement server before disposing its old one.
        const state = globalThis as typeof globalThis & {
          noodleStore?: Promise<Awaited<ReturnType<typeof mount>>>;
          noodleShutdown?: Promise<void>;
        };
        if (state.noodleStore) {
          // A failed initial mount has no live database to close on retry.
          state.noodleShutdown = state.noodleStore.then(
            (store) => store.close(),
            () => undefined,
          );
          state.noodleStore = undefined;
        }
        const shutdown = state.noodleShutdown;
        state.noodleShutdown = undefined;
        await shutdown;
        const current = mount(server.middlewares, server.config.server.port);
        state.noodleStore = current;
        const db = await current.catch((error) => {
          if (state.noodleStore === current) state.noodleStore = undefined;
          throw error;
        });
        server.httpServer?.once("close", () => {
          if (state.noodleStore !== current) return;
          state.noodleStore = undefined;
          state.noodleShutdown = db.close();
        });
      },
    },
  ],
}));
