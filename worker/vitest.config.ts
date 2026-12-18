import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: {
          AUTH_PEPPER: "test-pepper-not-a-secret",
          RESEND_API_KEY: "re_test_not_a_secret",
          QWEN_TOKEN_KEY: "test-qwen-token-key-32",
          ADMIN_EMAILS: "owner@example.com",
          ZHIPU_API_KEY: "",
        },
      },
    }),
  ],
  test: {
    include: ["test/**/*.spec.ts"],
  },
});
