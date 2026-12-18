import { useEffect, useState } from "react";
import { Text } from "grok/canvas";
import { useSyncStatus } from "./accountSync";
import { getEngine } from "./sync";

type Pending = { userCode: string; url: string; interval: number; expiresAt: number };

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
    if (!url.searchParams.get("client")) url.searchParams.set("client", "cli");
    return url.toString();
  } catch {
    return fallback;
  }
}

const PENDING_KEY = "ct_qwen_pending";
let resumedFor = 0;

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
  } catch { return null; }
}

function writePending(p: Pending | null): void {
  try {
    if (p) localStorage.setItem(PENDING_KEY, JSON.stringify(p));
    else localStorage.removeItem(PENDING_KEY);
  } catch { /* 存不下也不影响本次授权 */ }
}

function remainLabel(expiresAt: number, now: number): string {
  const left = Math.max(0, expiresAt - now);
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return `${m}:${String(s).padStart(2, "0")}`;
}

async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); return true; }
  } catch { /* 改用选中复制 */ }
  try {
    const el = document.createElement("textarea");
    el.value = value;
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    el.remove();
    return ok;
  } catch { return false; }
}

export function QwenOauthPanel() {
  useSyncStatus();
  const engine = getEngine();
  const loggedIn = engine.status().loggedIn;
  const profile = engine.profile();
  const [info, setInfo] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [opened, setOpened] = useState(true);
  const [resumeTick, setResumeTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [pending, setPendingState] = useState<Pending | null>(() => readPending());
  const setPending = (p: Pending | null) => { writePending(p); setPendingState(p); };
  const btn = (primary: boolean): Record<string, string | number> => ({ minHeight: 44, padding: "0 14px", borderRadius: 10, border: primary ? "none" : "1px solid #5c3c48", background: primary ? "#c42a62" : "#24161c", color: "#fff", fontSize: 15, whiteSpace: "nowrap" });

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
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pending]);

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
        ? "已尝试打开授权页。若窗口是空白或被拦截，请点下面的「打开千问授权页」。"
        : "浏览器没有自动打开授权页。请点下面的「打开千问授权页」。");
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

  const showPending = !!pending && loggedIn && !profile.qwenLinked;
  return (
    <div data-testid="qwen-oauth" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <strong style={{ color: "#fff", whiteSpace: "nowrap" }}>千问账号授权</strong>
        <span data-testid="qwen-experimental" style={{ fontSize: 12, color: "#10080d", background: "#e3b34c", borderRadius: 999, padding: "2px 8px", whiteSpace: "nowrap" }}>实验</span>
      </div>
      <Text>需要千问 Plus/Pro 订阅。免费账号会被要求升级。授权页只有邮箱、Google、GitHub 或 Apple 登录，没有手机号，登录后必须再点一次 Sign in。更稳的是上面的百炼 API Key。</Text>
      {!loggedIn ? <Text>用千问账号授权要先登录邮箱。API Key 不需要登录。</Text> : profile.qwenLinked ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <p data-testid="qwen-linked" style={{ margin: 0 }}>已连接千问{profile.qwenMemberType ? "（" + profile.qwenMemberType + "）" : ""}{profile.qwenPaid ? "" : "。当前不是 Plus/Pro，调用时会提示升级。"}</p>
          <button type="button" disabled={!!busy} onClick={() => void disconnect()} style={btn(false)}>{busy === "off" ? "正在断开…" : "断开千问账号"}</button>
        </div>
      ) : (
        <button type="button" data-testid="qwen-connect" disabled={!!busy} onClick={() => void start()} style={btn(true)}>{busy === "start" ? "正在连接…" : showPending ? "重新发起授权" : "连接千问账号"}</button>
      )}
      {showPending && pending ? (
        <div data-testid="qwen-code" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 14, borderRadius: 14, border: "1px solid #e3b34c", background: "#1c1218" }}>
          <span style={{ color: "#f6e7c1", fontSize: 14 }}>{opened ? "如果自动打开的窗口是空白的，用下面这个按钮。" : "还差一步：打开千问授权页"}</span>
          <a data-testid="qwen-open" href={pending.url} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)} style={{ ...btn(true), display: "flex", alignItems: "center", justifyContent: "center", minHeight: 52, fontSize: 17, fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap" }}>打开千问授权页</a>
          <ol data-testid="qwen-steps" style={{ margin: 0, paddingLeft: 18, color: "#f6e7c1", fontSize: 13, lineHeight: 1.5 }}>
            <li>点上方按钮打开千问国际版（支持邮箱/Google/Apple）</li>
            <li>登录后务必点页面上的 Sign in 确认（10 分钟内有效）</li>
            <li>切回本页自动生效</li>
          </ol>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "nowrap" }}>
            <button type="button" data-testid="qwen-copy" onClick={() => { void copyText(pending.userCode).then((ok) => setInfo(ok ? "验证码已复制" : "复制失败，请看下面的验证码")); }} style={btn(false)}>复制验证码</button>
            <span data-testid="qwen-countdown" style={{ color: "#e3b34c", fontSize: 14, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{remainLabel(pending.expiresAt, now)}</span>
          </div>
          <span data-testid="qwen-user-code" style={{ color: "#8e8e93", fontSize: 12 }}>备用验证码：{pending.userCode}</span>
          <button type="button" onClick={cancel} style={btn(false)}>取消</button>
        </div>
      ) : null}
      {info ? <p role="status" style={{ margin: 0, color: "#f6e7c1" }}>{info}</p> : null}
      {err ? <p data-testid="ai-service-error" role="alert" style={{ margin: 0, color: "#ff8f9a" }}>{err}</p> : null}
    </div>
  );
}
