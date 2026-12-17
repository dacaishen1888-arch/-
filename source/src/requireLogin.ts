/**
 * 强制登录开关。默认关闭，避免 Worker 还没部署时把人挡在门外。
 *
 * 打开（Worker 部署并测通之后，在 source/ 目录构建）：
 *   VITE_REQUIRE_LOGIN=1 npm run build
 *
 * 关闭（保持现在这样，不登录也能用）：
 *   不设这个变量，直接 npm run build
 */
export function requireLogin(): boolean {
  const raw = import.meta.env.VITE_REQUIRE_LOGIN;
  return raw === "1" || raw === "true";
}
