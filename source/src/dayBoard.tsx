import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { addDays, weekday } from "./logic";

export function monthDates(iso: string): string[] {
  const [y, m] = iso.split("-").map(Number);
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const out: string[] = [];
  for (let i = 0; i < 31; i++) {
    const day = addDays(start, i);
    if (day.slice(0, 7) !== start.slice(0, 7)) break;
    out.push(day);
  }
  return out;
}

export function shiftMonth(iso: string, delta: number): string {
  const [y, m] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  const z = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${z(dt.getUTCMonth() + 1)}-01`;
}

export function leadingBlanks(iso: string): number {
  const w = weekday(iso);
  return w === 0 ? 6 : w - 1;
}

export type CalCell = {
  date: string;
  status: string;
  kind: "train" | "cardio" | "rest" | string;
  mark: string;
  part: string;
};

const WEEK = ["一", "二", "三", "四", "五", "六", "日"];

export function DayBoard({ title, mode, days, blanks, selected, onMode, onPrev, onNext, onOpen }: {
  title: string;
  mode: "week" | "month";
  days: CalCell[];
  blanks: number;
  selected: string;
  onMode: (mode: "week" | "month") => void;
  onPrev: () => void;
  onNext: () => void;
  onOpen: (date: string) => void;
}) {
  return <div data-testid="day-cal">
    <div className="ct-calbar">
      <button type="button" aria-label={mode === "week" ? "上一周" : "上一月"} onClick={onPrev}>‹</button>
      <b>{title}</b>
      <button type="button" aria-label={mode === "week" ? "下一周" : "下一月"} onClick={onNext}>›</button>
      <div className="ct-seg2" role="group" aria-label="日历范围">
        <button type="button" className={mode === "week" ? "on" : ""} aria-pressed={mode === "week"} onClick={() => onMode("week")}>周历</button>
        <button type="button" className={mode === "month" ? "on" : ""} aria-pressed={mode === "month"} onClick={() => onMode("month")}>月历</button>
      </div>
    </div>
    <div className="ct-calhead">{WEEK.map((d) => <span key={d}>{d}</span>)}</div>
    <div className="ct-cal">
      {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
      {days.map((day) => {
        const cls = day.status === "超出" ? "over" : day.status === "未超标" ? "ok" : "none";
        const num = Number(day.date.slice(8));
        return <button type="button" key={day.date} className={`ct-cell ${cls}${day.date === selected ? " on" : ""}`} data-testid={`day-${day.date}`} data-status={day.status} onClick={() => onOpen(day.date)}>
          <b>{num}</b>
          <small>{day.mark}{day.part ? ` ${day.part}` : ""}</small>
          <i />
        </button>;
      })}
    </div>
  </div>;
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  if (typeof document === "undefined") return null;
  return createPortal(<div className="ct-sheet" role="dialog" aria-label={title} onClick={onClose}>
    <div className="ct-sheet-card" onClick={(event) => event.stopPropagation()}>
      <div className="ct-chead"><h2 className="ct-ctitle">{title}</h2><button type="button" onClick={onClose}>关闭</button></div>
      {children}
    </div>
  </div>, document.body);
}
