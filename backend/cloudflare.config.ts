import { bindings, defineConfig } from "cf/config";

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const d1DatabaseId = requireEnv("ARKI_D1_DATABASE_ID");
const corsAllowOrigin = requireEnv("ARKI_BLOG_ORIGIN");
const imageBaseUrl = requireEnv("ARKI_IMAGE_BASE_URL");

export default defineConfig({
  worker: {
    name: "arki-api",
    entrypoint: "./build/worker/shim.mjs",
    compatibilityDate: "2024-09-23",
    env: {
      DB: bindings.d1({
        name: "arki-db",
        id: d1DatabaseId,
      }),
      IMAGES_BUCKET: bindings.r2({
        name: "arki-images",
      }),
      IMAGES: bindings.images(),
      AI: bindings.ai(),
      CORS_ALLOW_ORIGIN: bindings.text(corsAllowOrigin),
      IMAGE_BASE_URL: bindings.text(imageBaseUrl),
      // ティア判定。未設定なら、モデルは clef-flash、閾値は分岐ごとに 0.65
      TIER_MODEL: bindings.text("@cf/cloudflare/clef-flash"),
      TIER_THRESHOLD_LONG: bindings.text("0.65"),
      TIER_THRESHOLD_SHORT: bindings.text("0.65"),
    },
  },
});
