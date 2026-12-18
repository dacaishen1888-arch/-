import { useState, type ChangeEvent } from "react";
import { Text } from "grok/canvas";
import { useSyncStatus } from "./accountSync";
import { aiRoute, currentProviderLabel, showZhipuSettings } from "./aiClient";
import { loadAi, testZhipu, type AiCfg } from "./aiChat";
import { QwenKeyBox } from "./qwenKey";
import { QwenOauthPanel, qwenAuthorizeUrl } from "./qwenOauth";

export { qwenAuthorizeUrl };

export function AiService({ flash }: { flash: (m: string) => void }) {
  useSyncStatus();
  const [tick, setTick] = useState(0);
  const route = aiRoute();
  const provider = currentProviderLabel();
  const showZhipu = showZhipuSettings();
  const [c, setC] = useState<AiCfg>(loadAi);
  const [st, setSt] = useState("");
  const put = (k: keyof AiCfg, v: string) => setC((o) => ({ ...o, [k]: v }));
  const input = { minHeight: 44, width: "100%", boxSizing: "border-box" as const, padding: "10px 12px", borderRadius: 10, border: "1px solid #34373c", background: "#0b0b0b", color: "#fff", fontSize: 16 };
  const btn = (primary: boolean): Record<string, string | number> => ({ minHeight: 44, padding: "0 14px", borderRadius: 10, border: primary ? "none" : "1px solid #5c3c48", background: primary ? "#c42a62" : "#24161c", color: "#fff", fontSize: 15 });
  return (
    <div id="ai-service" data-testid="ai-service" data-route={route} data-tick={tick} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <p data-testid="ai-provider" style={{ margin: 0, color: "#f6e7c1" }}>当前使用：{provider}{route === "qwen-zhipu" || route === "qwen-key-zhipu" ? "（失败时改用智谱）" : ""}</p>
      <QwenKeyBox onChange={() => setTick((n) => n + 1)} />
      <QwenOauthPanel />
      {showZhipu ? (
        <div data-testid="zhipu-settings" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <Text>智谱 Key 只给管理员账号使用，只保存在这台手机，不会上传。管理员在千问失败时才会用到它。</Text>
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
      ) : <Text>文字和拍照识别需要你自己的千问。智谱 Key 只对管理员显示。</Text>}
      {st ? <p data-testid="ai-test-result" role="status" style={{ margin: 0, color: "#f6e7c1", fontSize: 14, lineHeight: 1.45 }}>{st}</p> : null}
    </div>
  );
}
