/**
 * 强制登录默认打开：打开 App 先看到邮箱验证码页。
 *
 * 关掉（只在本地构建时用）：
 *   VITE_REQUIRE_LOGIN=0 npm run build
 *
 * Worker 还没部署时，登录页在 kcal-api.9527.pro 连不上时提供「暂不登录，本机使用」，不会把人锁死。
 */
export function requireLogin(): boolean {
  const raw = import.meta.env.VITE_REQUIRE_LOGIN;
  return raw !== "0" && raw !== "false";
}
