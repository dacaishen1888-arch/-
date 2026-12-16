import { PY } from "./pinyinData";

export function namePinyin(name: string): { full: string; ini: string } {
  let full = "";
  let ini = "";
  for (const ch of name) {
    const p = PY[ch];
    if (p) { full += p; ini += p[0]; }
    else if (/[a-z0-9]/i.test(ch)) { const c = ch.toLowerCase(); full += c; ini += c; }
  }
  return { full, ini };
}

/** Latin queries match full pinyin or initials. Chinese queries return 0 so the name matcher stays in charge. */
export function pinyinScore(name: string, py: string | undefined, ini: string | undefined, raw: string): number {
  const q = raw.trim().toLowerCase();
  if (!q || !/^[a-z0-9]+$/.test(q)) return 0;
  const built = !py || !ini ? namePinyin(name) : null;
  const full = (py || built?.full || "").toLowerCase();
  const init = (ini || built?.ini || "").toLowerCase();
  if (!full && !init) return 0;
  if (full === q) return 96;
  if (init === q && q.length >= 2) return 84;
  if (q.length >= 2 && full.startsWith(q)) return 74;
  if (q.length >= 2 && init.startsWith(q)) return 62;
  if (q.length >= 3 && full.includes(q)) return 48;
  if (q.length >= 3 && subsequence(init, q)) return 46;
  return 0;
}

function subsequence(hay: string, needle: string): boolean {
  let i = 0;
  for (const ch of hay) {
    if (ch === needle[i]) i += 1;
    if (i === needle.length) return true;
  }
  return false;
}
