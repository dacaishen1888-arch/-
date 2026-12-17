import { useEffect, useState } from "react";
import { Section, Text } from "grok/canvas";
import { formatSyncTime, subscribeSync, syncDeleteAccount, syncLogin, syncLogout, syncNow, syncSendCode, type SyncStatus } from "./sync";

export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  useEffect(() => subscribeSync(setStatus), []);
  return status ?? { loggedIn: false, email: null, phase: "off", lastSyncAt: null, lastError: null, queued: 0 };
}

function phaseLabel(status: SyncStatus): string {
  if (!status.loggedIn) return status.lastError || "未登录。不登录也可以记录，数据只留在这台手机。";
  if (status.phase === "syncing") return "正在同步…";
  if (status.phase === "error") return status.lastError || "同步失败";
  if (status.phase === "pending") return status.lastError || (status.queued ? `有 ${status.queued} 项等待同步` : "等待同步");
  if (status.lastSyncAt) return `已同步 · 上次 ${formatSyncTime(status.lastSyncAt)}`;
  return "已登录，等待第一次同步";
}

function dotLabel(status: SyncStatus): string {
  if (status.phase === "error") return "同步失败";
  if (status.phase === "pending") return "等待同步";
  if (status.phase === "syncing") return "正在同步";
  return "已同步";
}

export function SyncDot() {
  const status = useSyncStatus();
  if (!status.loggedIn) return null;
  return <span className={`ct-syncdot ${status.phase}`} data-testid="sync-dot" data-share-hide="1" role="img" aria-label={dotLabel(status)} />;
}

export function AccountSync() {
  const status = useSyncStatus();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [info, setInfo] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [cool, setCool] = useState(0);
  useEffect(() => {
    if (!cool) return;
    const timer = window.setInterval(() => setCool((left) => Math.max(0, left - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cool]);
  const shown = err;
  const send = async () => {
    const to = email.trim();
    if (!to) { setErr("请填写邮箱"); return; }
    setBusy("send"); setErr(""); setInfo("");
    try {
      await syncSendCode(to);
      setInfo("验证码已发送，请查收邮件。10 分钟内有效。");
      setCool(60);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "发送失败");
    } finally { setBusy(""); }
  };
  const login = async () => {
    if (!email.trim()) { setErr("请填写邮箱"); return; }
    if (!/^\d{6}$/.test(code.trim())) { setErr("请填写 6 位验证码"); return; }
    setBusy("login"); setErr("");
    try { await syncLogin(email.trim(), code.trim()); setInfo(""); setCode(""); }
    catch (error) { setErr(error instanceof Error ? error.message : "登录失败"); }
    finally { setBusy(""); }
  };
  const input = { minHeight: 44, width: "100%", boxSizing: "border-box" as const, padding: "10px 12px", borderRadius: 10, border: "1px solid #34373c", background: "#0b0b0b", color: "#fff", fontSize: 16 };
  return <Section heading="账号与同步">
    <div data-testid="account-sync" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <Text>登录后，这台手机和另一台会合并饮食、体重记录。智谱 Key 只留在本机，不会上传。</Text>
      <p data-testid="sync-status" role="status" style={{ margin: 0, color: "#f6e7c1", fontSize: 14, lineHeight: 1.45 }}>{info || phaseLabel(status)}</p>
      {status.loggedIn ? <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <p data-testid="sync-email" style={{ margin: 0, fontSize: 16 }}>当前邮箱 {status.email}</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" disabled={busy === "sync"} onClick={() => { setBusy("sync"); setErr(""); void syncNow().finally(() => setBusy("")); }} style={btn(true)}>{busy === "sync" ? "同步中…" : "立即同步"}</button>
          <button type="button" onClick={() => { if (!window.confirm("退出后本机数据还在，只是不再自动同步。")) return; setErr(""); void syncLogout(); }} style={btn(false)}>退出</button>
          <button type="button" onClick={() => { if (!window.confirm("删除云端账号和全部云端数据？本机记录会保留。此操作不能撤销。")) return; setBusy("del"); setErr(""); void syncDeleteAccount().catch((error: unknown) => setErr(error instanceof Error ? error.message : "删除失败")).finally(() => setBusy("")); }} style={{ ...btn(false), color: "#ff8f9a", borderColor: "#ff8f9a" }}>{busy === "del" ? "正在删除…" : "删除云端数据"}</button>
        </div>
      </div> : <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#8e8e93", fontSize: 13 }}>邮箱</span><input style={input} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoCorrect="off" value={email} placeholder="you@example.com" onChange={(event) => setEmail(event.target.value)} /></label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" disabled={!!busy || cool > 0} onClick={() => void send()} style={btn(true)}>{cool > 0 ? `已发送（${cool}秒）` : busy === "send" ? "发送中…" : "发送验证码"}</button>
        </div>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#8e8e93", fontSize: 13 }}>验证码</span><input style={input} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} placeholder="6 位数字" onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
        <button type="button" disabled={!!busy} onClick={() => void login()} style={btn(true)}>{busy === "login" ? "登录中…" : "登录"}</button>
      </div>}
      {shown ? <p data-testid="sync-error" style={{ margin: 0, color: "#ff8f9a", fontSize: 14, lineHeight: 1.45 }}>{shown}</p> : null}
    </div>
  </Section>;
}

function btn(primary: boolean): Record<string, string | number> {
  return { minHeight: 44, padding: "0 14px", borderRadius: 10, border: primary ? "none" : "1px solid #5c3c48", background: primary ? "#c42a62" : "#140c10", color: "#fff", fontSize: 15, cursor: "pointer" };
}
