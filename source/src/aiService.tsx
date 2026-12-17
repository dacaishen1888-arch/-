import { useEffect, useState, type ChangeEvent } from "react";
import { Text } from "grok/canvas";
import { useSyncStatus } from "./accountSync";
import { aiRoute, currentProviderLabel, showZhipuSettings } from "./aiClient";
import { loadAi, testZhipu, type AiCfg } from "./aiChat";
import { getEngine } from "./sync";

type Pending = { userCode: string; url: string; interval: number; expiresAt: number };

const PENDING_KEY = "ct_qwen_pending";
let resumedFor = 0;
const AUTHORIZE_PAGE = "https://chat.qwen.ai/authorize";

/**
 * 千问返回的授权地址是 https://chat.qwen.ai/device?user_code=…，但 chat.qwen.ai 没有 /device 路由，
 * 打开只会到首页。官方订阅登录用 /authorize?user_code=…，这里统一改过去（旧 Worker 返回的链接也照改）。
 */
export function qwenAuthorizeUrl(raw: unknown, userCode: string): string {
  const fallback = AUTHORIZE_PAGE + "?user_code=" + encodeURIComponent(userCode) + "&client=cli";
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.hostname !== "chat.qwen.ai") return fallback;
    if (url.pathname === "/device" || url.pathname === "/device/") url.pathname = "/authorize";
    if (url.pathname !== "/authorize" && url.pathname !== "/authorize/") return fallback;
    if (!url.searchParams.get("user_code") && userCode) url.searchParams.set("user_code", userCode);
    // /authorize 页面要求同时带 client，否则跳回首页。
    if (!url.searchParams.get("client")) url.searchParams.set("client", "cli");
    return url.toString();
  } catch {
    return fallback;
  }
}

function readPending(): Pending | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Partial<Pending>;
    if (typeof o.userCode !== "string" || !o.userCode || typeof o.expiresAt !== "number" || o.expiresAt <= Date.now()) {
      localStorage.removeItem(PENDING_KEY);
      return null;
    }
    return { userCode: o.userCode, url: qwenAuthorizeUrl(o.url, o.userCode), interval: Number(o.interval) || 5, expiresAt: o.expiresAt };
  } catch {
    return null;
  }
}

function writePending(p: Pending | null): void {
  try {
    if (p) localStorage.setItem(PENDING_KEY, JSON.stringify(p));
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* 存不下也不影响本次授权 */ }
}

export function AiService({ flash }: { flash: (m: string) => void }) {
  useSyncStatus();
  const engine = getEngine();
  const loggedIn = engine.status().loggedIn;
  const profile = engine.profile();
  const route = aiRoute();
  const provider = currentProviderLabel();
  const showZhipu = showZhipuSettings();
  const [c, setC] = useState<AiCfg>(loadAi);
  const [st, setSt] = useState("");
  const [info, setInfo] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [opened, setOpened] = useState(true);
  const [resumeTick, setResumeTick] = useState(0);
  const [pending, setPendingState] = useState<Pending | null>(() => readPending());
  const setPending = (p: Pending | null) => { writePending(p); setPendingState(p); };
  const put = (k: keyof AiCfg, v: string) => setC((o) => ({ ...o, [k]: v }));

  // 从千问授权页回到 App 时，立刻再查一次授权状态。
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "hidden") return;
      setPendingState((cur) => {
        if (cur && cur.expiresAt <= Date.now()) { writePending(null); return null; }
        return cur ?? readPending();
      });
      setResumeTick((n) => n + 1);
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  useEffect(() => {
    if (profile.qwenLinked && pending) setPending(null);
  }, [profile.qwenLinked]);

  useEffect(() => {
    if (!pending) return;
    let stop = false;
    let timer = 0;
    const tick = async () => {
      if (pending.expiresAt <= Date.now()) {
        setPending(null);
        setErr("授权已过期，请重新连接");
        return;
      }
      try {
        const json = await engine.authed("/qwen/poll", {});
        if (stop) return;
        const status = String(json.status || "");
        if (status === "connected") {
          const memberType = typeof json.memberType === "string" ? json.memberType : null;
          const paid = json.paid === true;
          engine.noteQwen(true, memberType, paid);
          setPending(null);
          setInfo(paid ? "千问账号已连接。" : "已连接，但这个账号不是 Plus/Pro 订阅（当前：" + (memberType || "未知") + "）。识别时会提示升级。");
          return;
        }
        if (status === "expired") {
          setPending(null);
          setErr(typeof json.error === "string" ? json.error : "授权已过期，请重新连接");
          return;
        }
        const wait = Math.max(2, Number(json.interval) || pending.interval || 5);
        timer = window.setTimeout(() => void tick(), wait * 1000);
      } catch (error) {
        if (stop) return;
        const status = (error as { status?: number })?.status;
        if (status === 404 || status === 401) {
          setPending(null);
          setErr(error instanceof Error ? error.message : "授权失败，请重新连接");
          return;
        }
        setErr(error instanceof Error ? error.message : "授权失败");
        timer = window.setTimeout(() => void tick(), Math.max(5, pending.interval) * 1000);
      }
    };
    timer = window.setTimeout(() => void tick(), resumeTick > 0 && document.visibilityState !== "hidden" && resumedFor !== resumeTick ? 0 : Math.max(2, pending.interval) * 1000);
    resumedFor = resumeTick;
    return () => { stop = true; window.clearTimeout(timer); };
  }, [pending, engine, resumeTick]);

  const start = async () => {
    // iPhone Safari 会拦截 await 之后的 window.open，所以在点击的同一时刻先开一个空白窗口，拿到链接再跳过去。
    let popup: Window | null = null;
    try { popup = window.open("", "_blank"); } catch { popup = null; }
    setBusy("start"); setErr(""); setInfo("");
    try {
      const json = await engine.authed("/qwen/start", {});
      const userCode = String(json.userCode || "");
      if (!userCode) throw new Error("千问没有返回验证码，请稍后再试");
      const url = qwenAuthorizeUrl(json.verificationUriComplete || json.verificationUri, userCode);
      const interval = Number(json.interval) || 5;
      const expiresIn = Math.max(30, Number(json.expiresIn) || 600);
      setPending({ userCode, url, interval, expiresAt: Date.now() + expiresIn * 1000 });
      let didOpen = false;
      if (popup && !popup.closed) {
        try { popup.opener = null; popup.location.replace(url); didOpen = true; } catch { didOpen = false; }
      }
      setOpened(didOpen);
      setInfo(didOpen
        ? "已打开千问授权页，在那边点确认授权，然后回到这里，会自动显示已连接。"
        : "浏览器没有自动打开千问授权页，请点下面的「去千问授权」，在那边确认授权。");
    } catch (error) {
      try { popup?.close(); } catch { /* 忽略 */ }
      setErr(error instanceof Error && error.message ? error.message : "连接千问失败，请稍后再试");
    } finally { setBusy(""); }
  };

  const cancel = () => { setPending(null); setInfo(""); setErr(""); };

  const disconnect = async () => {
    setBusy("off"); setErr("");
    try {
      await engine.authed("/qwen/disconnect", {});
      engine.noteQwen(false, null, false);
      setInfo("已断开千问账号。");
      setPending(null);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "断开失败");
    } finally { setBusy(""); }
  };
  const input = { minHeight: 44, width: "100%", boxSizing: "border-box" as const, padding: "10px 12px", borderRadius: 10, border: "1px solid #34373c", background: "#0b0b0b", color: "#fff", fontSize: 16 };
  const btn = (primary: boolean): Record<string, string | number> => ({ minHeight: 44, padding: "0 14px", borderRadius: 10, border: primary ? "none" : "1px solid #5c3c48", background: primary ? "#c42a62" : "#24161c", color: "#fff", fontSize: 15 });
  const showPending = !!pending && loggedIn && !profile.qwenLinked;
  return (
    <div id="ai-service" data-testid="ai-service" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <p data-testid="ai-provider" style={{ margin: 0, color: "#f6e7c1" }}>当前使用：{provider}{route === "qwen-zhipu" ? "（失败时改用智谱）" : ""}</p>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <strong style={{ color: "#fff" }}>连接千问账号</strong>
        <span data-testid="qwen-experimental" style={{ fontSize: 12, color: "#10080d", background: "#e3b34c", borderRadius: 999, padding: "2px 8px" }}>实验</span>
      </div>
      <Text>需要千问 Plus/Pro 订阅。免费账号会被要求升级。授权页只有邮箱、Google、GitHub 或 Apple 登录，并且会在新窗口打开。</Text>
      {!loggedIn ? <Text>连接千问要先登录上面的邮箱。没开强制登录时，仍可以只用本机智谱 Key。</Text> : profile.qwenLinked ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <p data-testid="qwen-linked" style={{ margin: 0 }}>已连接千问{profile.qwenMemberType ? "（" + profile.qwenMemberType + "）" : ""}{profile.qwenPaid ? "" : "。当前不是 Plus/Pro，调用时会提示升级。"}</p>
          <button type="button" disabled={!!busy} onClick={() => void disconnect()} style={btn(false)}>{busy === "off" ? "正在断开…" : "断开千问账号"}</button>
        </div>
      ) : (
        <button type="button" data-testid="qwen-connect" disabled={!!busy} onClick={() => void start()} style={btn(true)}>{busy === "start" ? "正在连接…" : showPending ? "重新发起授权" : "连接千问账号"}</button>
      )}
      {showPending && pending ? (
        <div data-testid="qwen-code" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 14, borderRadius: 14, border: "1px solid #e3b34c", background: "#1c1218" }}>
          <span style={{ color: "#f6e7c1", fontSize: 14 }}>{opened ? "等待你在千问页面确认授权…" : "还差一步：去千问确认授权"}</span>
          <a data-testid="qwen-open" href={pending.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)} style={{ ...btn(true), display: "flex", alignItems: "center", justifyContent: "center", minHeight: opened ? 44 : 52, fontSize: opened ? 15 : 17, fontWeight: 600, textDecoration: "none" }}>去千问授权</a>
          <span style={{ color: "#8e8e93", fontSize: 12 }}>验证码已带在链接里，打开后只需点确认，不用输入。授权后回到这里会自动完成连接。</span>
          <span data-testid="qwen-user-code" style={{ color: "#8e8e93", fontSize: 12 }}>备用验证码：{pending.userCode}</span>
          <button type="button" onClick={cancel} style={btn(false)}>取消</button>
        </div>
      ) : null}
      {showZhipu ? (
        <div data-testid="zhipu-settings" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Text>智谱 Key 只给管理员账号使用，只保存在这台手机，不会上传。</Text>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#8e8e93", fontSize: 13 }}>智谱 API Key（仅本机）</span>
            <input data-testid="zhipu-key" type="password" autoComplete="off" value={c.key} placeholder="粘贴你的 API Key" onChange={(e: ChangeEvent<HTMLInputElement>) => put("key", e.target.value.trim())} style={input} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#8e8e93", fontSize: 13 }}>接口地址</span><input value={c.base} onChange={(e: ChangeEvent<HTMLInputElement>) => put("base", e.target.value)} style={input} /></label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#8e8e93", fontSize: 13 }}>文字模型</span><input value={c.tm} onChange={(e: ChangeEvent<HTMLInputElement>) => put("tm", e.target.value)} style={input} /></label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#8e8e93", fontSize: 13 }}>图片模型</span><input value={c.vm} onChange={(e: ChangeEvent<HTMLInputElement>) => put("vm", e.target.value)} style={input} /></label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" onClick={() => { localStorage.setItem("fl_ai", JSON.stringify(c)); flash("已保存（仅存本机，不进入备份）"); }} style={btn(true)}>保存</button>
            <button type="button" onClick={() => { const cfg = { ...c, key: c.key.trim() }; localStorage.setItem("fl_ai", JSON.stringify(cfg)); setSt("正在连接 " + (cfg.base || "") + " ，模型 " + (cfg.tm || "") + " …"); void testZhipu(cfg).then((s) => setSt(s)).catch((e: Error) => setSt(e.message || "测试失败")); }} style={btn(false)}>测试连接</button>
            <button type="button" onClick={() => { const n = { ...c, key: "" }; setC(n); localStorage.setItem("fl_ai", JSON.stringify(n)); setSt(""); flash("已清除 Key"); }} style={btn(false)}>清除 Key</button>
          </div>
          <Text>文字模型用 glm-4.7-flash，拍照用 glm-4.6v-flash。只有管理员在千问不可用时才会把请求直接发给智谱。</Text>
        </div>
      ) : <Text>文字和拍照识别需要连接千问账号。智谱 Key 只对管理员显示。</Text>}
      {info ? <p role="status" style={{ margin: 0, color: "#f6e7c1" }}>{info}</p> : null}
      {err ? <p data-testid="ai-service-error" role="alert" style={{ margin: 0, color: "#ff8f9a" }}>{err}</p> : null}
      {st ? <p data-testid="ai-test-result" role="status" style={{ margin: 0, color: "#f6e7c1", fontSize: 14, lineHeight: 1.45 }}>{st}</p> : null}
    </div>
  );
}
