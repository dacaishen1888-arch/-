import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: { AUTH_PEPPER: "test-pepper-not-a-secret" },
      },
    }),
  ],
  test: {
    include: ["test/**/*.spec.ts"],
  },
});
