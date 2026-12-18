import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from "react";
import { Text } from "grok/canvas";
import { COMMON_FOODS, SHORTCUTS, hitFromShortcut, looksLikeLabel, recallBarcode, rememberBarcode, type BarHit } from "./commonFoods";
import { contributeBarcode, lookupBarcode, syncToken, toPer100 } from "./barcodeLookup";
import { MEALS, type Food } from "./logic";
import { useSyncStatus } from "./accountSync";
import { AiNeedConnect, aiRoute, chat } from "./aiClient";
import { addLocalHit, buildChatMessages, dedupeSentences, entriesFromPending, fallbackTurn, loadAi, loadTalk, looksLikeApiKey, newPendingId, pendingFromHit, pendingFromPhoto, pendingToFood, per100, resolveTurn, saveTalk, scalePending, upsertPending, withBase, PHOTO_SYS, type PendingFood, type ReplyFormat } from "./aiChat";
import { portionFromName } from "./parseMeal";
import { QwenKeyBox, loadQwenKey } from "./qwenKey";
import { QwenOauthPanel } from "./qwenOauth";
import { getEngine } from "./sync";
import { formatTrainReply, parseTrainUtterance, type TrainDraft } from "./train";

const MEAL_C: Record<string, string> = { "早餐": "#f0c85a", "训练后": "#ff7aa2", "午餐": "#e2b6f2", "晚餐": "#d08ae0", "加餐": "#ffb086" };

type Msg = { id: string; role: "user" | "assistant"; text: string };
type BarFood = { n: string; k: number; p: number; c: number; f: number; g: number; u: string; t?: string; mine?: boolean; servingG?: number };

const downscale = (file: File): Promise<string> => new Promise((res, rej) => {
  const u = URL.createObjectURL(file);
  const im = new Image();
  im.onload = () => {
    const edge = Math.max(im.width, im.height) || 1;
    const s = Math.min(1, 1024 / edge);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(im.width * s));
    c.height = Math.max(1, Math.round(im.height * s));
    c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
    URL.revokeObjectURL(u);
    res(c.toDataURL("image/jpeg", 0.82));
  };
  im.onerror = () => {
    URL.revokeObjectURL(u);
    rej(new Error("这张照片解不开。如果是 HEIC，请在相册里改存为 JPEG，或用相机重拍。"));
  };
  im.src = u;
});

function loadPending(): PendingFood[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem("ct_ai_pending_v27") || "[]");
    return Array.isArray(raw) ? raw.filter((x) => x && x.name && x.id) : [];
  } catch { return []; }
}

async function readBarcodeFile(file: File): Promise<string> {
  try {
    const { BrowserMultiFormatReader } = await import("@zxing/browser");
    const rd = new BrowserMultiFormatReader();
    const url = URL.createObjectURL(file);
    try { return (await rd.decodeFromImageUrl(url)).getText(); }
    finally { URL.revokeObjectURL(url); }
  } catch { return ""; }
}

function answerKnown(text: string, connectQwen: boolean): string {
  const food = COMMON_FOODS.find((f) => f.aliases.some((a) => a.length >= 2 && text.includes(a))) || null;
  if (!food) return connectQwen
    ? "这是营养问题，没有记成食物。连接千问账号后可以让模型一起回答。"
    : "这是营养问题，没有记成食物。可以到设置里填写智谱 Key，让模型一起回答。";
  return `${food.name}大约每100g ${Math.round(food.k)} kcal，蛋白 ${food.p}g、碳水 ${food.c}g、脂肪 ${food.f}g。这是内置估算，没有写入饮食记录。`;
}

export function AiChat({ date, meal, today, setDate, setMeal, flash, onCommit, onRemember, onNeedQwen, onReplace, onUndoFood, onTrain, onUndoTrain, onClose, compact = false, slim = false, buryTools = false, panel = false, direct = false, foods = [] }: {
  date: string;
  meal: string;
  today: string;
  setDate: (d: string) => void;
  setMeal: (m: string) => void;
  flash: (m: string) => void;
  onCommit: (items: PendingFood[], when: string) => void | number[];
  onRemember: (foods: BarFood[]) => void;
  onNeedQwen?: () => void;
  onReplace?: (when: string, ids: number[], items: PendingFood[]) => void | number[];
  onUndoFood?: (when: string, ids: number[]) => void;
  onTrain?: (lifts: TrainDraft[], when: string) => void | number[];
  onUndoTrain?: (when: string, ids: number[]) => void;
  onClose?: () => void;
  compact?: boolean;
  slim?: boolean;
  foods?: readonly Food[];
  buryTools?: boolean;
  panel?: boolean;
  direct?: boolean;
}) {
  const [messages, setMessages] = useState<Msg[]>(() => loadTalk().messages);
  const [format, setFormat] = useState<ReplyFormat | "">(() => loadTalk().format);
  const [pending, setPending] = useState<PendingFood[]>(loadPending);
  const [txt, setTxt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [needQwen, setNeedQwen] = useState(false);
  const [code, setCode] = useState("");
  const [bf, setBf] = useState<BarFood | null>(null);
  const [missCode, setMissCode] = useState("");
  const [barDraft, setBarDraft] = useState({ n: "", k: "", p: "", c: "", f: "", basis: "100g", g: "100" });
  const [scan, setScan] = useState(false);
  const [foodsOpen, setFoodsOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [keyRev, setKeyRev] = useState(0);
  const syncStatus = useSyncStatus();
  const qwenOn = keyRev >= 0 && (!!loadQwenKey() || (syncStatus.loggedIn && getEngine().profile().qwenLinked));
  const [lastFood, setLastFood] = useState<{ when: string; ids: number[]; items: PendingFood[] } | null>(null);
  const [lastTrain, setLastTrain] = useState<{ when: string; ids: number[]; text: string } | null>(null);
  const lastFoodRef = useRef<{ when: string; ids: number[]; items: PendingFood[] } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const vid = useRef<HTMLVideoElement | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const lock = useRef(false);
  const pendingRef = useRef(pending);
  const dateRef = useRef(date);
  pendingRef.current = pending;
  dateRef.current = date;

  useEffect(() => { try { sessionStorage.setItem("ct_ai_pending_v27", JSON.stringify(pending)); } catch { /* ignore */ } }, [pending]);
  useEffect(() => { saveTalk(messages, format); }, [messages, format]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [messages, busy]);
  useEffect(() => () => stopRef.current?.(), []);

  const pushBot = (text: string) => {
    const clean = dedupeSentences(text);
    setMessages((m) => {
      const last = [...m].reverse().find((x) => x.role === "assistant");
      if (last && last.text === clean) return m;
      return [...m, { id: newPendingId(), role: "assistant", text: clean }];
    });
  };
  const applyTurn = (turn: { pending: PendingFood[]; reply: string; date: string | null; intent: string; error?: string; format?: ReplyFormat; lock?: boolean }) => {
    if (turn.error) setErr(`${turn.error}。饮食记录没有改动。`);
    if (turn.lock && turn.format) setFormat(turn.format);
    if (turn.date && turn.intent !== "chat") { dateRef.current = turn.date; setDate(turn.date); }
    if (turn.intent !== "chat") {
      const remembered = turn.pending.filter((p) => !p.missing).map(pendingToFood);
      if (remembered.length) onRemember(remembered);
    }
    let committed = false;
    const ready = turn.pending.filter((p) => !p.missing);
    const held = turn.pending.filter((p) => p.missing);
    if (direct && turn.intent !== "chat" && !turn.error && ready.length) {
      const when = turn.date || dateRef.current;
      const revising = turn.intent === "revise" && !!lastFoodRef.current;
      const ids = revising
        ? (onReplace?.(lastFoodRef.current!.when, lastFoodRef.current!.ids, ready) || [])
        : (onCommit(ready, when) || []);
      const saved = { when, ids: Array.isArray(ids) ? ids : [], items: ready };
      lastFoodRef.current = saved;
      setLastFood(saved);
      setPending(held);
      committed = true;
    } else setPending(turn.pending);
    let reply = turn.reply || (turn.error ? "没有解析出内容，饮食记录没有改动。" : "…");
    if (committed) {
      const when = turn.date || dateRef.current;
      reply = reply.replace(/点确认添加才会写入。?/g, "").replace(/还没写入饮食记录。?/g, "").replace(/需要用户点确认添加。?/g, "").trim();
      reply = `${reply}\n已记入 ${when}。可点撤销，或改克数。`.trim();
    }
    pushBot(reply);
  };

  const sendText = async (text: string) => {
    const shown = text.trim();
    if (!shown || busy) { if (!shown) setErr("先说一下吃了什么，或问一个营养问题"); return; }
    if (looksLikeApiKey(shown)) { setErr(aiRoute() === "legacy" || aiRoute() === "need-zhipu" || aiRoute() === "zhipu" || aiRoute() === "qwen-zhipu" ? "请到设置里填写智谱 Key。对话不会保存或上传这段文字。" : "请点「接入千问」，粘贴阿里云百炼 API Key。对话不会保存或上传这段文字。"); return; }
    setErr(""); setNeedQwen(false); setBusy(true); setTxt("");
    const train = parseTrainUtterance(shown);
    if (train) {
      setMessages((m) => [...m, { id: newPendingId(), role: "user", text: shown }]);
      if (train.kind === "log") {
        const when = dateRef.current;
        const ids = onTrain?.(train.lifts, when) || [];
        const text = formatTrainReply(train.lifts);
        setLastTrain({ when, ids: Array.isArray(ids) ? ids : [], text });
        pushBot(`已记入 ${when} 的训练：${text}。没有改饮食记录。`);
      } else if (train.kind === "ask") pushBot("这是训练问题，没有记入训练记录，也没有改饮食。");
      else pushBot("可以说成「卧推120kg 4组×4次」「引体向上100个」或「楼梯机阻力10 50分钟」，这样才会记入训练。");
      setBusy(false);
      return;
    }
    setMessages((m) => [...m, { id: newPendingId(), role: "user", text: shown }]);
    const route = aiRoute();
    const noModel = route === "need-qwen" || route === "need-zhipu" || (route === "legacy" && !loadAi().key.trim());
    const blocked = (message: string) => {
      setNeedQwen(route === "need-qwen");
      setErr(message);
      pushBot(message);
    };
    try {
      if (noModel || looksLikeLabel(shown)) {
        if (/[?？]|吗|多少|为什么|热量高/.test(shown) && !/吃了|记一下|再加|改成/.test(shown)) {
          pushBot(answerKnown(shown, route === "need-qwen"));
          return;
        }
        const pref = format ? { format } : undefined;
        const fb = fallbackTurn(pendingRef.current, shown, today, foods, pref);
        if (fb) { applyTurn(fb); return; }
        if (route === "need-qwen") { blocked("连接千问账号后可用"); return; }
        if (route === "need-zhipu") { blocked("还没有可用的模型。请连接千问账号，或在 AI 服务里填写智谱 Key。"); return; }
        if (noModel) {
          blocked("还没有设置智谱 API Key，内置表也没认出食物。可以换个说法，或到设置填写（只保存在本机）。");
          return;
        }
      }
      const hist = messages.map((m) => ({ role: m.role, content: m.text }));
      const result = await chat({ messages: buildChatMessages(pendingRef.current, hist, shown), timeoutMs: 25000 });
      if (result.notice) setErr(result.notice);
      const pref = format ? { format } : undefined;
      applyTurn(resolveTurn(pendingRef.current, shown, result.text, today, foods, pref));
    } catch (e) {
      if (e instanceof AiNeedConnect) { blocked("连接千问账号后可用"); return; }
      const pref = format ? { format } : undefined;
      const fb = fallbackTurn(pendingRef.current, shown, today, foods, pref);
      if (fb) { applyTurn({ ...fb, reply: `模型暂时不可用，已改用内置食物表。${fb.reply}` }); return; }
      const msg = e instanceof Error ? e.message : "出错了";
      setErr(msg);
      pushBot(msg);
    } finally { setBusy(false); }
  };

  const onPhoto = async (file: File) => {
    if (busy) return;
    const hint = txt.trim();
    setErr(""); setNeedQwen(false); setBusy(true); setTxt("");
    const route = aiRoute();
    if (route === "legacy" && !loadAi().key.trim()) {
      const msg = "还没有智谱 API Key。请到右上角设置填写，Key 只保存在本机。填好后才能拍照认食物或营养成分表。";
      setErr(msg); pushBot(msg); setBusy(false); return;
    }
    setMessages((m) => [...m, { id: newPendingId(), role: "user", text: hint || "（拍了营养成分表）" }]);
    try {
      const code = await readBarcodeFile(file);
      const known = code ? recallBarcode(code) : null;
      if (known && !hint) {
        const item = pendingFromHit({ name: known.n, grams: 100, kcal: known.k, protein: known.p, carbs: known.c, fat: known.f });
        item.source = "barcode";
        setPending((ps) => upsertPending(ps, item));
        pushBot(`从照片读到条码，对上「${known.n}」。每100g约 ${Math.round(known.k)} kcal。可改克数，点确认才写入。`);
        return;
      }
      if (route === "need-qwen") {
        const msg = "连接千问账号后可用";
        setNeedQwen(true); setErr(msg); pushBot(msg); return;
      }
      if (route === "need-zhipu") {
        const msg = "还没有可用的模型。请连接千问账号，或在 AI 服务里填写智谱 Key。";
        setErr(msg); pushBot(msg); return;
      }
      const img = await downscale(file);
      const result = await chat({
        messages: [
          { role: "system", content: PHOTO_SYS },
          { role: "user", content: [{ type: "image_url", image_url: { url: img } }, { type: "text", text: hint || "判断这是一餐食物还是包装营养成分表。只返回 JSON，不要计算热量。" }] },
        ],
        vision: true,
        timeoutMs: 45000,
      });
      if (result.notice) setErr(result.notice);
      const seen = pendingFromPhoto(result.text, foods, meal);
      if (!seen.pending.length) { setErr(seen.reply); pushBot(seen.reply); return; }
      setPending((ps) => seen.pending.reduce((acc, item) => upsertPending(acc, item), ps));
      if (seen.pending.some((p) => p.missing)) setErr("有的没对上，请点候选或补营养。点确认添加才会写入。");
      pushBot(seen.reply);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "图片没有读成";
      setErr(`${msg}。营养未识别，请补充。`);
      pushBot("营养未识别，请补充。没有按 0 千卡写入。");
    } finally { setBusy(false); }
  };

  const guard = useRef(0);
  const arm = () => { guard.current = Date.now() + 700; };
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => arm();
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);
  const confirm = () => {
    if (Date.now() < guard.current) return;
    if (lock.current || busy || !pendingRef.current.length) return;
    const ready = pendingRef.current.filter((p) => !p.missing).map((p) => ({ ...p, meal: p.meal || meal }));
    const held = pendingRef.current.filter((p) => p.missing);
    if (!ready.length) { setErr("营养未识别，请补充"); return; }
    lock.current = true;
    const when = dateRef.current;
    pendingRef.current = held;
    setPending(held);
    onCommit(ready, when);
    const meals = [...new Set(ready.map((i) => i.meal || meal))];
    pushBot(`已添加到 ${when}${meals.length === 1 ? ` ${meals[0]}` : ""}，共 ${ready.length} 样。数字是估算，可点撤销。`);
    if (held.length) setErr("营养未识别，请补充");
    lock.current = false;
  };

  const showBar = (food: BarHit, note: string) => {
    setBf({ ...food, g: food.servingG || 100, u: "100g", t: "条码", servingG: food.servingG });
    pushBot(note);
  };
  const lookup = async (c: string) => {
    const cc = c.replace(/\D/g, "");
    if (cc.length < 8) { if (cc) setErr("条码至少要 8 位，没有添加。"); return; }
    setErr(""); setBf(null); setMissCode(""); setBusy(true);
    try {
      const found = await lookupBarcode(cc);
      if (!found.food) {
        setMissCode(cc);
        setErr(`没有查到条码 ${cc} 的营养数据，没有添加。可以拍营养成分表，或手动补充。不会记成 0 千卡。`);
        pushBot(`没有查到条码 ${cc}。`);
        return;
      }
      if (found.from !== "local") rememberBarcode(cc, found.food);
      const where = found.from === "local" ? "本机" : found.from === "cloud" ? "共享库" : "公开食物库";
      const portion = found.food.servingG ? `，每份 ${found.food.servingG}g` : "";
      showBar(found.food, `条码 ${cc}（${where}）：${found.food.n}，每100g约 ${Math.round(found.food.k)} kcal${portion}。放入待添加后，点确认才会写入。`);
    } finally { setBusy(false); }
  };
  const saveBarcode = async () => {
    const hit = toPer100({ n: barDraft.n.trim(), k: parseFloat(barDraft.k) || 0, p: parseFloat(barDraft.p) || 0, c: parseFloat(barDraft.c) || 0, f: parseFloat(barDraft.f) || 0 }, barDraft.basis === "serving" ? "serving" : "100g", parseFloat(barDraft.g) || null);
    if (!missCode || !hit) { setErr("请填写名称和营养，不能记成 0 千卡。"); return; }
    rememberBarcode(missCode, hit);
    const note = await contributeBarcode(missCode, { n: barDraft.n.trim(), k: parseFloat(barDraft.k) || 0, p: parseFloat(barDraft.p) || 0, c: parseFloat(barDraft.c) || 0, f: parseFloat(barDraft.f) || 0 }, syncToken(), barDraft.basis === "serving" ? "serving" : "100g", parseFloat(barDraft.g) || null);
    showBar(hit, `已把 ${hit.n} 存成条码 ${missCode}，按每100g。${note || "未登录时只存在本机。"}`);
    setMissCode("");
  };

  const stopCam = () => { stopRef.current?.(); stopRef.current = null; setScan(false); };
  const startCam = async () => {
    setErr(""); setScan(true);
    await new Promise((r) => setTimeout(r, 50));
    const v = vid.current; if (!v) return;
    const done = (c: string) => { stopCam(); setCode(c); lookup(c); };
    try {
      const BD = (window as unknown as { BarcodeDetector?: new (o: unknown) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
      if (BD) {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        v.srcObject = s; await v.play();
        const d = new BD({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"] });
        let on = true;
        stopRef.current = () => { on = false; s.getTracks().forEach((t) => t.stop()); };
        const tick = async () => { if (!on) return; try { const r = await d.detect(v); if (r[0]) { done(r[0].rawValue); return; } } catch { /* retry */ } setTimeout(tick, 250); };
        tick();
      } else {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const rd = new BrowserMultiFormatReader();
        const ctl = await rd.decodeFromVideoDevice(undefined, v, (res: { getText: () => string } | undefined) => { if (res) done(res.getText()); });
        stopRef.current = () => ctl.stop();
      }
    } catch { stopCam(); setErr("无法打开摄像头，请手动输入条码"); }
  };

  const addBarcode = () => {
    if (!bf) return;
    const grams = bf.servingG && bf.servingG > 0 ? bf.servingG : 100;
    const scale = grams / 100;
    const item = upsertPending(pending, {
      id: newPendingId(), name: bf.n, grams, kcal: bf.k * scale, protein: bf.p * scale, carbs: bf.c * scale, fat: bf.f * scale, meal, source: "barcode",
      baseGrams: 100, baseKcal: bf.k, baseProtein: bf.p, baseCarbs: bf.c, baseFat: bf.f,
    });
    setPending(item);
    pushBot(`「${bf.n}」放进待添加了。点确认添加才会写入 ${date}。`);
  };

  const totals = entriesFromPending(pending, meal);
  const kcal = Math.round(totals.reduce((a, e) => a + e.k, 0));
  const lab: CSSProperties = { minHeight: 44, display: "inline-flex", alignItems: "center", padding: "0 14px", borderRadius: 10, border: "1px solid #5c3c48", color: "#f2f3f5", fontSize: 15, cursor: "pointer" };

  const photoPick = (e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPhoto(f); };
  const clearTalk = () => { setMessages([]); setFormat(""); saveTalk([], ""); };
  const undoFood = () => {
    if (!lastFood) return;
    onUndoFood?.(lastFood.when, lastFood.ids);
    lastFoodRef.current = null;
    setLastFood(null);
    pushBot("已撤销刚添加的食物。");
  };
  const undoTrain = () => {
    if (!lastTrain) return;
    onUndoTrain?.(lastTrain.when, lastTrain.ids);
    setLastTrain(null);
    pushBot("已撤销刚记入的训练。");
  };
  const editLastGrams = (id: string, grams: number) => {
    if (!lastFood) return;
    const items = lastFood.items.map((item) => item.id === id ? scalePending(item, grams) : item);
    const ids = onReplace?.(lastFood.when, lastFood.ids, items) || lastFood.ids;
    const saved = { ...lastFood, ids: Array.isArray(ids) ? ids : lastFood.ids, items };
    lastFoodRef.current = saved;
    setLastFood(saved);
  };
  return (
    <div data-testid="ai-chat" className={panel ? "ct-ai-sheet" : undefined} style={panel ? undefined : { border: compact ? "none" : "1px solid #5c3c48", borderRadius: compact ? 0 : 16, padding: compact ? 0 : 12, display: "flex", flexDirection: "column", gap: 10, background: compact ? "transparent" : "#1c1218" }}>
      {panel && <header className="ct-ai-head">
        <b>对话</b>
        <span data-testid="ai-qwen-status" className={qwenOn ? "on" : ""}>{qwenOn ? "已接入千问" : "未接入"}</span>
        <button type="button" data-testid="ai-qwen-connect" onClick={() => setLinkOpen((v) => !v)}>{qwenOn ? "千问" : "接入千问"}</button>
        <button type="button" onClick={clearTalk}>清空</button>
        <button type="button" data-testid="ai-close" onClick={onClose}>关闭</button>
      </header>}
      {panel && linkOpen && <div data-testid="ai-qwen-panel" className="ct-ai-link"><QwenKeyBox onChange={() => setKeyRev((n) => n + 1)} /><QwenOauthPanel /></div>}
      <div className={`${buryTools ? "ct-bury" : ""} ct-ai-tools`} style={{ display: "flex", flexWrap: panel ? "nowrap" : "wrap", gap: 8, overflowX: panel ? "auto" : undefined }}>
        <label style={lab}>拍照<input data-testid="photo-camera" type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={photoPick} /></label>
        <label style={{ ...lab, background: "#24161c" }}>从相册选<input data-testid="photo-album" type="file" accept="image/*" style={{ display: "none" }} onChange={photoPick} /></label>
        <button type="button" data-testid="scan-btn" onClick={() => scan ? stopCam() : startCam()} style={{ ...lab, background: "#24161c" }}>{scan ? "停止扫码" : "扫条码"}</button>
      </div>
      {!slim && <div data-testid="portion-bar" className="ct-sc" aria-label="份量快捷">
        {SHORTCUTS.map((s) => <button type="button" key={s.id} data-testid={`sc-${s.id}`} onClick={() => { const hit = hitFromShortcut(s.id); if (!hit) return; setPending((ps) => addLocalHit(ps, { ...hit, meal })); }}>{s.label}</button>)}
      </div>}
      {!slim && <div>
        <button type="button" data-testid="common-toggle" aria-expanded={foodsOpen} onClick={() => setFoodsOpen(!foodsOpen)} style={{ minHeight: 36, padding: 0, border: "none", background: "none", color: "#8e8e93", fontSize: 13 }}>{foodsOpen ? "收起常见食物" : "常见食物"}</button>
        {foodsOpen && <div data-testid="common-foods" className="ct-foods" style={{ marginTop: 6 }}>{COMMON_FOODS.map((f) => <button type="button" key={f.name} onClick={() => { const hit = hitFromShortcut(SHORTCUTS.find((s) => s.food === f.name)?.id || "") || { name: f.name, grams: f.grams, kcal: f.k * f.grams / 100, protein: f.p * f.grams / 100, carbs: f.c * f.grams / 100, fat: f.f * f.grams / 100 }; setPending((ps) => addLocalHit(ps, { ...hit, meal })); }}>{`${f.portion}${f.aliases[0]}`}</button>)}</div>}
      </div>}
      {!compact && !slim && <div style={{ color: "#fff", fontWeight: 700 }}>对话记录 · 多种食物</div>}
      {!compact && !slim && <div style={{ color: "#8e8e93", fontSize: 13, lineHeight: 1.5 }}>先聊天整理，数字是估算。点「确认添加」才会写入 {date}{date === today ? "（今天）" : ""}，而且只写一次。问营养问题不会记成食物。</div>}
      {!compact && <div ref={box} className="ct-chat" role="log" aria-live="polite">
        {messages.length === 0 && <div className="ct-bub bot">可以说「早餐吃了米饭200克、两个鸡蛋」，接着「米饭改成150克」或「再加两个鸡蛋」。也可以问「鸡胸肉热量高吗」。</div>}
        {messages.map((m) => <div key={m.id} className={`ct-bub ${m.role === "user" ? "user" : "bot"}`}>{m.text}</div>)}
        {busy && <div className="ct-bub bot" role="status">正在估算…</div>}
      </div>}
      {err && <div data-testid="ai-error" role="alert" style={{ color: "#ffb020", fontSize: 14 }}>{err}{needQwen && onNeedQwen ? <button type="button" onClick={onNeedQwen} style={{ marginLeft: 8, minHeight: 36, padding: "0 10px", borderRadius: 10, border: "1px solid #e3b34c", background: "transparent", color: "#e3b34c" }}>去连接千问账号</button> : null}</div>}
      {pending.length > 0 && (
        <div data-testid="ai-pending" className="ct-pend" onPointerDown={(e) => { const t = e.target as HTMLElement; if (t.closest?.("[data-testid=ai-confirm]")) return; arm(); }}>
          <div style={{ color: "#fff", fontWeight: 700 }}>{`待添加 ${pending.length} 样 · 约 ${kcal} kcal`}</div>
          {pending.map((p) => (
            <div key={p.id} data-testid={`pend-${p.name}`} style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
              <span style={{ flex: "1 1 140px", color: "#fff", fontSize: 15 }}>{p.name}<span style={{ color: p.missing ? "#ffb020" : "#8e8e93", fontSize: 12 }}>{p.missing ? " · 营养未识别，请补充" : ` · ${p.source === "barcode" ? "条码" : p.source === "table" ? "内置" : "估算"} · 这份 ${Math.round(p.kcal)} kcal · 蛋白 ${p.protein.toFixed(1)} · 碳水 ${p.carbs.toFixed(1)} · 脂肪 ${p.fat.toFixed(1)} · 约 ${per100(p)}/100g`}</span></span>
              <input aria-label={`${p.name} 克数`} inputMode="decimal" value={String(Math.round(p.grams * 10) / 10)} onFocus={arm} onChange={(e: ChangeEvent<HTMLInputElement>) => { const v = parseFloat(e.target.value); if (!(v >= 0)) return; setPending((ps) => ps.map((x) => x.id === p.id ? scalePending(x, v) : x)); }} style={{ width: 72, minHeight: 40, borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16 }} />
              <span style={{ color: "#8e8e93" }}>克</span>
              <select aria-label={`${p.name} 餐次`} value={p.meal || meal} onChange={(e: ChangeEvent<HTMLSelectElement>) => setPending((ps) => ps.map((x) => x.id === p.id ? { ...x, meal: e.target.value } : x))} style={{ minHeight: 40, borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16 }}>
                {MEALS.map((m) => <option key={m}>{m}</option>)}
              </select>
              <button type="button" aria-label={`移除 ${p.name}`} onClick={() => setPending((ps) => ps.filter((x) => x.id !== p.id))} style={{ minWidth: 44, minHeight: 40, borderRadius: 10, border: "1px solid #5c3c48", background: "#24161c", color: "#fff" }}>✕</button>
              {p.candidates?.length ? <div data-testid={`cands-${p.name}`} style={{ display: "flex", flexWrap: "wrap", gap: 6, width: "100%" }}>{p.candidates.map((name) => <button type="button" key={name} onClick={() => { const hit = portionFromName(name, p.grams, foods); if (!hit) return; setPending((ps) => ps.map((x) => x.id === p.id ? { ...pendingFromHit(hit), id: x.id, meal: x.meal || hit.meal, candidates: undefined } : x)); }}>{name}</button>)}</div> : null}
              {p.source === "table" && !p.missing ? <button type="button" onClick={() => { onRemember([pendingToFood(p)]); flash("已存入我的食物"); }} style={{ minHeight: 36, padding: "0 10px", borderRadius: 10, border: "1px solid #5c3c48", background: "#24161c", color: "#fff" }}>存为我的食物</button> : null}
              {p.missing && <div style={{ display: "flex", flexWrap: "wrap", gap: 6, width: "100%" }}>
                {([["kcal", "热量"], ["protein", "蛋白"], ["carbs", "碳水"], ["fat", "脂肪"]] as const).map(([key, lab]) => <input key={key} aria-label={`${p.name} ${lab}`} inputMode="decimal" placeholder={lab} value={p[key] > 0 ? String(Math.round(p[key] * 10) / 10) : ""} onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const raw = e.target.value;
                  const v = raw === "" ? 0 : parseFloat(raw);
                  if (raw !== "" && !isFinite(v)) return;
                  setPending((ps) => ps.map((x) => {
                    if (x.id !== p.id) return x;
                    const next = { ...x, [key]: v };
                    const kcal = next.kcal > 0 ? next.kcal : next.protein * 4 + next.carbs * 4 + next.fat * 9;
                    const missing = !(kcal > 0) && !(next.protein > 0) && !(next.carbs > 0) && !(next.fat > 0);
                    return withBase({ ...next, kcal: missing ? 0 : kcal, missing });
                  }));
                }} style={{ width: 72, minHeight: 40, borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16 }} />)}
              </div>}
            </div>
          ))}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" data-testid="ai-confirm" onClick={confirm} style={{ minHeight: 44, padding: "0 14px", borderRadius: 12, border: "none", background: "#c42a62", color: "#fff", fontWeight: 700, fontSize: 16 }}>{`确认添加到 ${date}`}</button>
            <button type="button" onClick={() => { setPending([]); pushBot("已清空待添加，饮食记录没有改动。"); }} style={{ minHeight: 44, padding: "0 14px", borderRadius: 12, border: "1px solid #5c3c48", background: "#24161c", color: "#fff" }}>清空待添加</button>
          </div>
        </div>
      )}
      {direct && lastFood && <div data-testid="ai-last-food" className="ct-pend">
        <div style={{ color: "#fff", fontWeight: 700 }}>{`刚记入 ${lastFood.when}`}</div>
        {lastFood.items.map((p) => <label key={`${p.id}-${p.grams}`} className="ct-ai-edit"><span>{p.name}</span><input aria-label={`${p.name} 已添加克数`} inputMode="decimal" defaultValue={String(Math.round(p.grams * 10) / 10)} onBlur={(e: ChangeEvent<HTMLInputElement>) => { const v = parseFloat(e.target.value); if (!(v >= 0) || v === p.grams) return; editLastGrams(p.id, v); }} /><span>克</span></label>)}
        <button type="button" data-testid="ai-undo-food" onClick={undoFood}>撤销这餐</button>
      </div>}
      {direct && lastTrain && <div data-testid="ai-last-train" className="ct-pend"><span>{lastTrain.text}</span><button type="button" data-testid="ai-undo-train" onClick={undoTrain}>撤销训练</button></div>}
      {!compact && <div className="ct-meals ct-ai-compose" role="group" aria-label="对话餐次">
        {MEALS.map((m) => <button type="button" key={m} className={m === meal ? "on" : ""} aria-pressed={m === meal} onClick={() => setMeal(m)} style={m === meal ? { background: MEAL_C[m], borderColor: MEAL_C[m], color: "#1a1008" } : undefined}>{m}</button>)}
      </div>}
      {!compact && <textarea className="ct-ai-input" data-testid="ai-txt" value={txt} placeholder="例如：午餐一碗饭、两个鸡蛋、一掌鸡胸。米饭改成150克。或：九牛巴氏鲜奶200毫升" rows={2} onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setTxt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendText(txt); } }} style={{ minHeight: 64, padding: 10, borderRadius: 12, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16 }} />}
      {!compact && <div className="ct-ai-sendrow" style={{ display: "flex", flexWrap: "nowrap", gap: 8 }}>
        <button type="button" data-testid="ai-send" disabled={busy} onClick={() => sendText(txt)} style={{ minHeight: 44, padding: "0 16px", borderRadius: 12, border: "none", background: "#e3b34c", color: "#1a1008", fontWeight: 700, fontSize: 16, whiteSpace: "nowrap", opacity: busy ? 0.6 : 1 }}>发送</button>
        {!panel && <label style={lab}>拍照识标签<input data-testid="photo-input" type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={photoPick} /></label>}
        {!panel && <label style={{ ...lab, background: "#24161c" }}>相册条码<input data-testid="barcode-file" type="file" accept="image/*" style={{ display: "none" }} onChange={(e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; readBarcodeFile(f).then((c) => { if (c) { setCode(c.replace(/\D/g, "")); lookup(c); } else setErr("这张图里没有认出条码。可以改拍营养成分表，或手动输入。"); }); }} /></label>}
      </div>}
      {scan && <video ref={vid} playsInline muted style={{ width: "100%", maxHeight: 240, borderRadius: 10, background: "#000" }} />}
      {!compact && !panel && <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 140px" }}><span style={{ color: "#8e8e93", fontSize: 13 }}>手动输入条码</span><input data-testid="barcode-code" inputMode="numeric" value={code} onChange={(e: ChangeEvent<HTMLInputElement>) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="6959909102831" style={{ minHeight: 44, borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16, padding: "0 10px" }} /></label>
        <button type="button" data-testid="barcode-lookup" onClick={() => lookup(code)} style={{ ...lab, background: "#24161c" }}>查询</button>
      </div>}
      {missCode && <div data-testid="barcode-miss" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <Text>{`条码 ${missCode} 还没有营养。按每100g填写；如果标签是每份，选每份并写克数，会换算成每100g再保存。`}</Text>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 140px" }}><span style={{ color: "#8e8e93", fontSize: 13 }}>名称</span><input aria-label="条码食物名称" value={barDraft.n} onChange={(e: ChangeEvent<HTMLInputElement>) => setBarDraft({ ...barDraft, n: e.target.value })} style={{ minHeight: 44, borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16, padding: "0 10px" }} /></label>
          {([["k", "热量"], ["p", "蛋白"], ["c", "碳水"], ["f", "脂肪"]] as const).map(([key, lab]) => <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4 }}><span style={{ color: "#8e8e93", fontSize: 13 }}>{lab}</span><input aria-label={`条码${lab}`} inputMode="decimal" value={barDraft[key]} onChange={(e: ChangeEvent<HTMLInputElement>) => setBarDraft({ ...barDraft, [key]: e.target.value })} style={{ width: 72, minHeight: 44, borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16 }} /></label>)}
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" aria-pressed={barDraft.basis === "100g"} onClick={() => setBarDraft({ ...barDraft, basis: "100g" })} style={{ ...lab, background: barDraft.basis === "100g" ? "#e3b34c" : "#24161c", color: barDraft.basis === "100g" ? "#1a1008" : "#fff" }}>每100g</button>
          <button type="button" aria-pressed={barDraft.basis === "serving"} onClick={() => setBarDraft({ ...barDraft, basis: "serving" })} style={{ ...lab, background: barDraft.basis === "serving" ? "#e3b34c" : "#24161c", color: barDraft.basis === "serving" ? "#1a1008" : "#fff" }}>每份</button>
          {barDraft.basis === "serving" && <input aria-label="每份克数" inputMode="decimal" value={barDraft.g} onChange={(e: ChangeEvent<HTMLInputElement>) => setBarDraft({ ...barDraft, g: e.target.value })} style={{ width: 80, minHeight: 44, borderRadius: 10, border: "1px solid #5c3c48", background: "#140c10", color: "#fff", fontSize: 16 }} />}
          <button type="button" onClick={saveBarcode} style={{ ...lab, background: "#24161c" }}>存成这条条码</button>
        </div>
      </div>}
      {bf && <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <Text>{`${bf.n} · 每100g ${Math.round(bf.k)} kcal · 蛋白 ${bf.p}g · 碳水 ${bf.c}g · 脂肪 ${bf.f}g`}</Text>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button type="button" data-testid="barcode-pending" onClick={addBarcode} style={{ minHeight: 44, padding: "0 14px", borderRadius: 12, border: "none", background: "#c42a62", color: "#fff", fontWeight: 700 }}>放入待添加</button>
          <button type="button" onClick={() => { onRemember([{ ...bf, mine: true }]); flash("已存入我的食物"); }} style={{ ...lab, background: "#24161c" }}>存为我的食物</button>
        </div>
      </div>}
    </div>
  );
}
