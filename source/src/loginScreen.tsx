import { useEffect, useRef, useState } from "react";
import { API_BASE, syncLogin, syncSendCode } from "./sync";

function apiDown(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : "";
  return /网络|不可用|超时|服务器|fetch|Failed/i.test(msg);
}

/** 强制登录打开后的首屏。注册和登录是同一个邮箱验证码流程。 */
export function LoginScreen({ onLocal }: { onLocal: () => void }) {
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState(["", "", "", "", "", ""]);
  const [info, setInfo] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [cool, setCool] = useState(0);
  const [offline, setOffline] = useState(false);
  const boxes = useRef<Array<HTMLInputElement | null>>([]);
  const code = digits.join("");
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
  const fillCode = (raw: string, from = 0) => {
    const chars = raw.replace(/\D/g, "").slice(0, 6 - from).split("");
    setDigits((prev) => {
      const next = [...prev];
      chars.forEach((ch, i) => { if (from + i < 6) next[from + i] = ch; });
      return next;
    });
    const focusAt = Math.min(5, from + chars.length);
    boxes.current[chars.length ? focusAt : from]?.focus();
  };
  const send = async () => {
    const to = email.trim();
    if (!to) { setErr("请填写邮箱"); return; }
    setBusy("send"); setErr(""); setInfo("");
    try {
      await syncSendCode(to);
      setInfo("验证码已发送，请查收邮件。10 分钟内有效。");
      setCool(60);
      boxes.current[0]?.focus();
    } catch (error) {
      if (apiDown(error)) setOffline(true);
      setErr(error instanceof Error ? error.message : "发送失败");
    } finally { setBusy(""); }
  };
  const login = async () => {
    if (!email.trim()) { setErr("请填写邮箱"); return; }
    if (!/^\d{6}$/.test(code)) { setErr("请填写 6 位验证码"); return; }
    setBusy("login"); setErr("");
    try { await syncLogin(email.trim(), code); }
    catch (error) { if (apiDown(error)) setOffline(true); setErr(error instanceof Error ? error.message : "登录失败"); }
    finally { setBusy(""); }
  };
  return (
    <div className="ct-login" data-testid="login-screen">
      <style>{LOGIN_CSS}</style>
      <div className="ct-login-card">
        <div className="ct-login-mark" aria-hidden="true">
          <svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="22" fill="none" stroke="url(#lg)" strokeWidth="4" /><circle cx="32" cy="32" r="10" fill="none" stroke="#e3b34c" strokeWidth="3" /><defs><linearGradient id="lg" x1="8" y1="8" x2="56" y2="56"><stop offset="0" stopColor="#ff6b93" /><stop offset="1" stopColor="#d4376c" /></linearGradient></defs></svg>
        </div>
        <h1>我的卡路里</h1>
        <p className="ct-login-tag">记下每一口，看见还剩多少。</p>
        <p className="ct-login-note">邮箱验证码即可登录。第一次使用会自动注册。这台手机上已有的记录，登录后会合并进账号。</p>
        <label className="ct-login-field">邮箱
          <input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" value={email} placeholder="you@example.com" onChange={(event) => setEmail(event.target.value)} />
        </label>
        <button type="button" className="ct-login-go" disabled={!!busy || cool > 0} aria-busy={busy === "send"} onClick={() => void send()}>{cool > 0 ? `${cool} 秒后重发` : busy === "send" ? "发送中…" : "发送验证码"}</button>
        <div className="ct-login-code" role="group" aria-label="验证码">
          {digits.map((digit, index) => (
            <input key={index} ref={(node) => { boxes.current[index] = node; }} inputMode="numeric" autoComplete={index === 0 ? "one-time-code" : "off"} maxLength={index === 0 ? 6 : 1} aria-label={`验证码第 ${index + 1} 位`} value={digit} onChange={(event) => {
              const raw = event.target.value;
              if (raw.length > 1) { fillCode(raw, index); return; }
              const ch = raw.replace(/\D/g, "").slice(-1);
              setDigits((prev) => prev.map((item, i) => i === index ? ch : item));
              if (ch && index < 5) boxes.current[index + 1]?.focus();
            }} onKeyDown={(event) => {
              if (event.key === "Backspace" && !digits[index] && index > 0) boxes.current[index - 1]?.focus();
            }} onPaste={(event) => { event.preventDefault(); fillCode(event.clipboardData.getData("text"), index); }} />
          ))}
        </div>
        <button type="button" className="ct-login-go solid" disabled={!!busy} aria-busy={busy === "login"} onClick={() => void login()}>{busy === "login" ? "登录中…" : "登录"}</button>
        {info ? <p className="ct-login-ok" role="status">{info}</p> : null}
        {err ? <p className="ct-login-err" data-testid="login-error" role="alert">{err}</p> : null}
        {offline ? <button type="button" className="ct-login-skip" data-testid="login-skip" onClick={onLocal}>暂不登录，本机使用</button> : null}
      </div>
    </div>
  );
}

const LOGIN_CSS = `
.ct-login{min-height:100vh;color:#f6e7c1;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",system-ui,sans-serif;background:
  radial-gradient(90% 55% at 50% -8%, rgba(212,55,108,.42), transparent 58%),
  radial-gradient(70% 40% at 100% 110%, rgba(227,179,76,.16), transparent 46%),
  #10080d}
.ct-login-card{max-width:400px;margin:0 auto;padding:calc(48px + env(safe-area-inset-top)) 28px 40px;display:flex;flex-direction:column;gap:16px}
.ct-login-mark{width:64px;height:64px}
.ct-login-mark svg{width:64px;height:64px;filter:drop-shadow(0 8px 18px rgba(212,55,108,.35))}
.ct-login h1{margin:4px 0 0;font-size:34px;line-height:1.05;letter-spacing:-.4px;color:#fff;font-weight:800}
.ct-login-tag{margin:0;color:#e3b34c;font-size:15px;letter-spacing:.04em}
.ct-login-note{margin:0;color:#cbb6c0;font-size:14px;line-height:1.55}
.ct-login-field{display:flex;flex-direction:column;gap:8px;margin-top:8px;color:#a89496;font-size:12px;letter-spacing:.08em}
.ct-login-field input,.ct-login-code input{min-height:52px;box-sizing:border-box;border-radius:14px;border:1px solid rgba(227,179,76,.28);background:rgba(20,12,16,.72);color:#fff;font-size:17px;padding:0 14px}
.ct-login-field input:focus,.ct-login-code input:focus{outline:none;border-color:#e3b34c;box-shadow:0 0 0 3px rgba(227,179,76,.16)}
.ct-login-go{min-height:48px;border-radius:14px;border:1px solid rgba(227,179,76,.35);background:transparent;color:#f6e7c1;font-size:16px;font-weight:650;cursor:pointer}
.ct-login-go.solid{border:none;background:linear-gradient(100deg,#ff6b93,#d4376c 55%,#e3b34c);color:#fff;font-weight:750;box-shadow:0 10px 24px rgba(212,55,108,.28)}
.ct-login-go:disabled{opacity:.55;cursor:default}
.ct-login-code{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.ct-login-code input{padding:0;text-align:center;font-size:24px;font-weight:700;font-variant-numeric:tabular-nums}
.ct-login-ok{margin:0;color:#f6e7c1;font-size:14px;line-height:1.45}
.ct-login-err{margin:0;color:#ff8f9a;font-size:14px;line-height:1.45}
.ct-login-skip{align-self:center;margin-top:12px;min-height:36px;padding:0;border:none;background:none;color:#8e8e93;font-size:13px;text-decoration:underline;cursor:pointer}
`;
