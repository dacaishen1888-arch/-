import { useEffect, useState, type ChangeEvent } from "react";
import { Text } from "grok/canvas";
import { useSyncStatus } from "./accountSync";
import { aiRoute, currentProviderLabel, showZhipuSettings } from "./aiClient";
import { loadAi, testZhipu, type AiCfg } from "./aiChat";
import { getEngine } from "./sync";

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
  const [pending, setPending] = useState<{ userCode: string; url: string; interval: number } | null>(null);
  const put = (k: keyof AiCfg, v: string) => setC((o) => ({ ...o, [k]: v }));
  useEffect(() => {
    if (!pending) return;
    let stop = false;
    let timer = 0;
    const tick = async () => {
      try {
        const json = await engine.authed("/qwen/poll", {});
        if (stop) return;
        const status = String(json.status || "");
        if (status === "connected") {
          const memberType = typeof json.memberType === "string" ? json.memberType : null;
          const paid = json.paid === true;
          engine.noteQwen(true, memberType, paid);
          setPending(null);
          setInfo(paid ? "千问账号已连接。" : `已连接，但这个账号不是 Plus/Pro 订阅（当前：${memberType || "未知"}）。识别时会提示升级。`);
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
        if (!stop) setErr(error instanceof Error ? error.message : "授权失败");
      }
    };
    timer = window.setTimeout(() => void tick(), Math.max(2, pending.interval) * 1000);
    return () => { stop = true; window.clearTimeout(timer); };
  }, [pending, engine]);
  const start = async () => {
    setBusy("start"); setErr(""); setInfo("");
    try {
      const json = await engine.authed("/qwen/start", {});
      const userCode = String(json.userCode || "");
      const url = String(json.verificationUriComplete || json.verificationUri || "https://chat.qwen.ai/device");
      const interval = Number(json.interval) || 5;
      setPending({ userCode, url, interval });
      window.open(url, "_blank", "noopener,noreferrer");
      setInfo("已打开千问授权页。如果被拦住了，点下面的链接，在页面输入验证码。");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "连接失败");
    } finally { setBusy(""); }
  };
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
          <p data-testid="qwen-linked" style={{ margin: 0 }}>已连接千问{profile.qwenMemberType ? `（${profile.qwenMemberType}）` : ""}{profile.qwenPaid ? "" : "。当前不是 Plus/Pro，调用时会提示升级。"}</p>
          <button type="button" disabled={!!busy} onClick={() => void disconnect()} style={btn(false)}>{busy === "off" ? "正在断开…" : "断开千问账号"}</button>
        </div>
      ) : (
        <button type="button" data-testid="qwen-connect" disabled={!!busy} onClick={() => void start()} style={btn(true)}>{busy === "start" ? "正在连接…" : "连接千问账号"}</button>
      )}
      {pending ? (
        <div data-testid="qwen-code" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <p style={{ margin: 0 }}>验证码 <b style={{ color: "#fff", letterSpacing: 1 }}>{pending.userCode}</b></p>
          <a href={pending.url} target="_blank" rel="noreferrer">打开千问授权页</a>
          <button type="button" onClick={() => setPending(null)} style={btn(false)}>取消</button>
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
            <button type="button" onClick={() => { const cfg = { ...c, key: c.key.trim() }; localStorage.setItem("fl_ai", JSON.stringify(cfg)); setSt(`正在连接 ${cfg.base || ""} ，模型 ${cfg.tm} …`); void testZhipu(cfg).then((s) => setSt(s)).catch((e: Error) => setSt(e.message || "测试失败")); }} style={btn(false)}>测试连接</button>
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
