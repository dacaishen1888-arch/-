import { useMemo, useState } from "react";
import { LineChart } from "grok/canvas";
import { weekday, type Body, type TrainPart, type WeekPlan } from "./logic";
import { EXERCISES, copySession, epleySeries, lastSession, type Lift } from "./train";
import { noteLiftEntriesDeleted } from "./sync";

const PARTS: { id: TrainPart; label: string }[] = [
  { id: "push", label: "推" },
  { id: "pull", label: "拉" },
  { id: "legs", label: "腿" },
  { id: "cardio", label: "有氧" },
  { id: "rest", label: "休息" },
  { id: "custom", label: "自定义" },
];

export function TrainPanel({ date, plan, lifts, setLifts, body, onMeasure, flash }: {
  date: string;
  plan: WeekPlan;
  lifts: Record<string, Lift[]>;
  setLifts: (fn: (cur: Record<string, Lift[]>) => Record<string, Lift[]>) => void;
  body: Body[];
  onMeasure: (row: { w?: number; waist?: number; bf?: number; lbm?: number; muscle?: number; vf?: number }) => void;
  flash: (message: string) => void;
}) {
  const part = plan[weekday(date)]?.part || "push";
  const [name, setName] = useState(EXERCISES.find((item) => item.part === part)?.name || "");
  const [kg, setKg] = useState("60");
  const [reps, setReps] = useState("8");
  const [sets, setSets] = useState("4");
  const [form, setForm] = useState({ w: "", waist: "", bf: "", lbm: "", muscle: "", vf: "" });
  const today = lifts[date] || [];
  const library = EXERCISES.filter((item) => part === "custom" || part === "rest" || item.part === part);
  const previous = lastSession(lifts, date, part);
  const names = useMemo(() => {
    const seen = new Set<string>();
    Object.values(lifts).flat().forEach((lift) => seen.add(lift.name));
    return [...seen];
  }, [lifts]);
  const [chartName, setChartName] = useState(names[0] || "杠铃卧推");
  const series = epleySeries(lifts, chartName);
  const add = () => {
    const liftName = name.trim();
    if (!liftName) { flash("先选一个动作"); return; }
    const lift: Lift = { id: Date.now(), name: liftName.slice(0, 24), kg: parseFloat(kg) || 0, reps: Math.max(1, Math.round(parseFloat(reps) || 1)), sets: Math.max(1, Math.round(parseFloat(sets) || 1)), part };
    setLifts((cur) => ({ ...cur, [date]: [...(cur[date] || []), lift] }));
    flash(`已记下 ${liftName}`);
  };
  const copy = () => {
    if (!previous) { flash("还没有同部位的训练"); return; }
    const next = copySession(previous.lifts);
    setLifts((cur) => ({ ...cur, [date]: [...(cur[date] || []), ...next] }));
    flash(`已复制 ${previous.date} 的${PARTS.find((item) => item.id === part)?.label || ""}训练`);
  };
  const remove = (id: number) => { noteLiftEntriesDeleted(date, [id]); setLifts((cur) => ({ ...cur, [date]: (cur[date] || []).filter((lift) => lift.id !== id) })); };
  const saveBody = () => {
    const num = (value: string) => { const n = parseFloat(value); return n > 0 ? n : undefined; };
    const row = { w: num(form.w), waist: num(form.waist), bf: num(form.bf), lbm: num(form.lbm), muscle: num(form.muscle), vf: num(form.vf) };
    if (!row.w && !row.waist && !row.bf && !row.lbm && !row.muscle && !row.vf) { flash("先填一项体测"); return; }
    onMeasure(row);
    setForm({ w: "", waist: "", bf: "", lbm: "", muscle: "", vf: "" });
  };
  const field = (key: keyof typeof form, label: string, placeholder: string) => (
    <label className="ct-pf"><span>{label}</span><input aria-label={label} inputMode="decimal" placeholder={placeholder} value={form[key]} onChange={(ev) => setForm((cur) => ({ ...cur, [key]: ev.target.value }))} /></label>
  );
  return <div data-testid="train-panel" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
    <section className="ct-card">
      <div className="ct-chead"><h2 className="ct-ctitle">今天的训练</h2><span className="ct-cycle">{PARTS.find((item) => item.id === part)?.label}</span></div>
      <p className="ct-note">部位在数据分析的「计划」里按星期设置。这里记重量、次数和组数。估算 1RM 用 Epley：重量 ×（1 + 次数 / 30），次数超过 12 按 12 算。</p>
      <div className="ct-kinds" role="group" aria-label="动作库">{library.map((item) => <button type="button" key={item.name} className={name === item.name ? "on" : ""} onClick={() => setName(item.name)}>{item.name}</button>)}</div>
      <label className="ct-pf"><span>动作</span><input aria-label="动作名称" value={name} placeholder="自定义动作" onChange={(ev) => setName(ev.target.value)} /></label>
      <div className="ct-pgrid">
        <label className="ct-pf"><span>重量 kg</span><input aria-label="重量" inputMode="decimal" value={kg} onChange={(ev) => setKg(ev.target.value)} /></label>
        <label className="ct-pf"><span>次数</span><input aria-label="次数" inputMode="decimal" value={reps} onChange={(ev) => setReps(ev.target.value)} /></label>
        <label className="ct-pf"><span>组数</span><input aria-label="组数" inputMode="decimal" value={sets} onChange={(ev) => setSets(ev.target.value)} /></label>
      </div>
      <div className="ct-train-actions">
        <button type="button" className="ct-wide" onClick={add}>记下这组</button>
        <button type="button" className="ct-wide quiet" data-testid="copy-session" onClick={copy}>{previous ? `复制 ${previous.date.slice(5)} 的训练` : "复制上次同部位"}</button>
      </div>
      {today.map((lift) => <div key={lift.id} className="ct-day" data-testid={`lift-${lift.id}`}>
        <div className="ct-day-top"><b>{lift.name}</b><button type="button" aria-label={`删除 ${lift.name}`} onClick={() => remove(lift.id)}>删除</button></div>
        <p className="ct-note">{lift.part === "cardio" ? `${lift.kg > 0 ? `阻力 ${lift.kg} · ` : ""}${lift.reps} 分钟` : `${lift.kg} kg × ${lift.reps} 次 × ${lift.sets} 组 · 估算 1RM ${epleySeries({ [date]: [lift] }, lift.name)[0]?.value || 0}`}</p>
      </div>)}
    </section>
    <section className="ct-card">
      <div className="ct-chead"><h2 className="ct-ctitle">力量走势</h2></div>
      <label className="ct-pf"><span>动作</span><input aria-label="走势动作" value={chartName} onChange={(ev) => setChartName(ev.target.value)} list="lift-names" /></label>
      <datalist id="lift-names">{names.map((item) => <option key={item} value={item} />)}</datalist>
      {series.length > 1 ? <LineChart points={series.map((point) => ({ label: point.date.slice(5), value: point.value }))} floor={Math.max(0, Math.floor(Math.min(...series.map((point) => point.value)) - 5))} ceiling={Math.ceil(Math.max(...series.map((point) => point.value)) + 5)} unit="kg" labels={["估算 1RM"]} /> : <p className="ct-note">同一个动作记到两天，这里才会画出曲线。</p>}
    </section>
    <section className="ct-card" data-testid="measure-form">
      <div className="ct-chead"><h2 className="ct-ctitle">体测</h2></div>
      <p className="ct-note">和数据分析里的体重记在同一条记录上。去脂体重可以手填；只填了体重和体脂率时，按体重 ×（1 − 体脂率）算。</p>
      <div className="ct-pgrid">
        {field("w", "体重 kg", "80")}
        {field("bf", "体脂率 %", "17.7")}
        {field("lbm", "去脂体重 kg", "可选")}
        {field("muscle", "骨骼肌 kg", "可选")}
        {field("vf", "内脏脂肪", "可选")}
        {field("waist", "腰围 cm", "可选")}
      </div>
      <button type="button" className="ct-wide" onClick={saveBody}>{`记到 ${date}`}</button>
      {body.filter((row) => row.w > 0).length > 1 && <LineChart points={body.filter((row) => row.w > 0).slice(-30).map((row) => ({ label: row.date.slice(5), value: row.w }))} floor={Math.floor(Math.min(...body.filter((row) => row.w > 0).map((row) => row.w)) - 1)} ceiling={Math.ceil(Math.max(...body.filter((row) => row.w > 0).map((row) => row.w)) + 1)} unit="kg" labels={["体重"]} />}
    </section>
  </div>;
}
