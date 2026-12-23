import { createRoot } from "react-dom/client";
import App from "./App";
createRoot(document.getElementById("root")!).render(<App />);
if ("serviceWorker" in navigator) {
  let reloaded = false;
  // 只有用户在弹窗里点了「更新」才刷新到新版，不自动推送。
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (sessionStorage.getItem("ct_update_confirmed") === "1" && !reloaded) { reloaded = true; location.reload(); }
  });
  const announce = (worker: ServiceWorker | null) => {
    if (worker) window.dispatchEvent(new CustomEvent("ct-update-ready", { detail: worker }));
  };
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed" && navigator.serviceWorker.controller) announce(worker);
      });
    });
    const up = () => reg.update().catch(() => {});
    up();
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") up(); });
  }).catch(() => {}));
}
