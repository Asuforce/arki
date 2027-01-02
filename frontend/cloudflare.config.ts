import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "arki-frontend",
    entrypoint: "@astrojs/cloudflare/entrypoints/server",
    compatibilityDate: "2026-12-17",
    env: {
      ASSETS: bindings.assets(),
    },
    observability: {
      enabled: true,
    },
  },
});
