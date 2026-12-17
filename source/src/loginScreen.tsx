import { useEffect, useState } from "react";
import { API_BASE, syncLogin, syncSendCode } from "./sync";

function apiDown(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : "";
  return /网络|不可用|超时|服务器|fetch|Failed/i.test(msg);
}

const input = { minHeight: 44, width: "100%", boxSizing: "border-box" as const, padding: "10px 12px", borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16 };
const btn = (primary: boolean): Record<string, string | number> => ({ minHeight: 44, padding: "0 14px", borderRadius: 10, border: primary ? "none" : "1px solid #5c3c48", background: primary ? "#c42a62" : "#24161c", color: "#fff", fontSize: 16, fontWeight: 700 });

/** 强制登录打开后的首屏。注册和登录是同一个邮箱验证码流程。 */
export function LoginScreen({ onLocal }: { onLocal: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [info, setInfo] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [cool, setCool] = useState(0);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let stop = false;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 4000);
    fetch(`${API_BASE}/me`, { signal: ctrl.signal }).then((res) => {
      if (!stop && res.status >= 500) setOffline(true);
    }).catch(() => { if (!stop) setOffline(true); }).finally(() => window.clearTimeout(timer));
    return () => { stop = true; ctrl.abort(); };
  }, []);
  useEffect(() => {
    if (!cool) return;
    const timer = window.setInterval(() => setCool((left) => Math.max(0, left - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cool]);
  const send = async () => {
    const to = email.trim();
    if (!to) { setErr("请填写邮箱"); return; }
    setBusy("send"); setErr(""); setInfo("");
    try {
      await syncSendCode(to);
      setInfo("验证码已发送，请查收邮件。10 分钟内有效。");
      setCool(60);
    } catch (error) {
      if (apiDown(error)) setOffline(true);
      setErr(error instanceof Error ? error.message : "发送失败");
    } finally { setBusy(""); }
  };
  const login = async () => {
    if (!email.trim()) { setErr("请填写邮箱"); return; }
    if (!/^\d{6}$/.test(code.trim())) { setErr("请填写 6 位验证码"); return; }
    setBusy("login"); setErr("");
    try { await syncLogin(email.trim(), code.trim()); }
    catch (error) { if (apiDown(error)) setOffline(true); setErr(error instanceof Error ? error.message : "登录失败"); }
    finally { setBusy(""); }
  };
  return (
    <div data-testid="login-screen" style={{ minHeight: "100vh", background: "#10080d", color: "#f6e7c1", fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif' }}>
      <div style={{ maxWidth: 420, margin: "0 auto", padding: "calc(28px + env(safe-area-inset-top)) 20px 32px", display: "flex", flexDirection: "column", gap: 14 }}>
        <h1 style={{ margin: "12px 0 0", fontSize: 32, color: "#fff" }}>我的卡路里</h1>
        <p style={{ margin: 0, lineHeight: 1.5 }}>用邮箱验证码登录。第一次用这个邮箱会自动注册，不用单独开账号。</p>
        <p style={{ margin: 0, lineHeight: 1.5 }}>这台手机上已经记过的饮食和体重，登录后会自动合并到账号里，不会丢掉。离线时仍可在本机记录，联网后再同步。</p>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#cbb6c0", fontSize: 13 }}>邮箱</span>
          <input style={input} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" value={email} placeholder="you@example.com" onChange={(event) => setEmail(event.target.value)} />
        </label>
        <button type="button" disabled={!!busy || cool > 0} onClick={() => void send()} style={btn(true)}>{cool > 0 ? `已发送（${cool}秒）` : busy === "send" ? "发送中…" : "发送验证码"}</button>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#cbb6c0", fontSize: 13 }}>验证码</span>
          <input style={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} placeholder="6 位数字" onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
        </label>
        <button type="button" disabled={!!busy} onClick={() => void login()} style={btn(true)}>{busy === "login" ? "登录中…" : "登录"}</button>
        {info ? <p role="status" style={{ margin: 0, lineHeight: 1.45 }}>{info}</p> : null}
        {err ? <p data-testid="login-error" role="alert" style={{ margin: 0, color: "#ff8f9a", lineHeight: 1.45 }}>{err}</p> : null}
        {offline ? <button type="button" data-testid="login-skip" onClick={onLocal} style={{ marginTop: 18, alignSelf: "center", minHeight: 36, padding: 0, border: "none", background: "none", color: "#8e8e93", fontSize: 13, textDecoration: "underline" }}>暂不登录，本机使用</button> : null}
      </div>
    </div>
  );
}
