import { API_BASE, SYNC_STATE_KEY } from "./sync";
import { offToFood, recallBarcode, type BarHit } from "./commonFoods";

export type BarSource = "local" | "cloud" | "off" | "miss";
export type BarLookup = { food: BarHit | null; from: BarSource };

type LookupDeps = {
  local: (code: string) => BarHit | null;
  cloud: (code: string, signal: AbortSignal) => Promise<BarHit | null>;
  off: (code: string, signal: AbortSignal) => Promise<BarHit | null>;
  timeoutMs?: number;
};

async function within<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await run(ctrl.signal);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function toPer100(food: BarHit, basis: "100g" | "serving", servingG: number | null): BarHit | null {
  if (!(food.k > 0) && !(food.p > 0) && !(food.c > 0) && !(food.f > 0)) return null;
  if (basis === "100g" || !(servingG && servingG > 0)) return { ...food, servingG: servingG && servingG > 0 ? servingG : undefined };
  const scale = 100 / servingG;
  return {
    n: food.n,
    k: Math.round(food.k * scale * 10) / 10,
    p: Math.round(food.p * scale * 10) / 10,
    c: Math.round(food.c * scale * 10) / 10,
    f: Math.round(food.f * scale * 10) / 10,
    servingG,
  };
}

/** 本机 → 云端共享库 → Open Food Facts。后两步各自超过 timeout 就放弃。 */
export async function resolveBarcode(code: string, deps: LookupDeps): Promise<BarLookup> {
  const cc = code.replace(/\D/g, "");
  if (cc.length < 8) return { food: null, from: "miss" };
  const local = deps.local(cc);
  if (local) return { food: local, from: "local" };
  const ms = deps.timeoutMs ?? 3000;
  const cloud = await within((signal) => deps.cloud(cc, signal), ms);
  if (cloud) return { food: cloud, from: "cloud" };
  const off = await within((signal) => deps.off(cc, signal), ms);
  if (off) return { food: off, from: "off" };
  return { food: null, from: "miss" };
}

function asHit(raw: unknown): BarHit | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const n = typeof row.name === "string" ? row.name : typeof row.n === "string" ? row.n : "";
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : 0;
  const food = { n, k: num(row.kcal ?? row.k), p: num(row.protein ?? row.p), c: num(row.carbs ?? row.c), f: num(row.fat ?? row.f), servingG: num(row.servingG) || undefined };
  if (!n || (!(food.k > 0) && !(food.p > 0) && !(food.c > 0) && !(food.f > 0))) return null;
  return food;
}

export async function fetchCloudBarcode(code: string, signal: AbortSignal): Promise<BarHit | null> {
  const res = await fetch(`${API_BASE}/barcode/${code}`, { signal });
  if (!res.ok) return null;
  return asHit(await res.json());
}

export async function fetchOffBarcode(code: string, signal: AbortSignal): Promise<BarHit | null> {
  const urls = [`https://world.openfoodfacts.org/api/v2/product/${code}.json`, `https://cn.openfoodfacts.org/api/v2/product/${code}.json`];
  for (const url of urls) {
    if (signal.aborted) return null;
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) continue;
      const food = offToFood(await res.json());
      if (food) return food;
    } catch {
      if (signal.aborted) return null;
    }
  }
  return null;
}

export function syncToken(): string | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SYNC_STATE_KEY) || "{}") as { token?: unknown };
    return typeof raw.token === "string" && raw.token ? raw.token : null;
  } catch {
    return null;
  }
}

export async function contributeBarcode(code: string, food: BarHit, token: string | null, basis: "100g" | "serving", servingG: number | null): Promise<string | null> {
  if (!token) return null;
  try {
    const res = await fetch(`${API_BASE}/barcode/${code}`, {
      method: "POST",
      signal: AbortSignal.timeout(3000),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: food.n, kcal: food.k, protein: food.p, carbs: food.c, fat: food.f, basis, servingG }),
    });
    if (res.status === 409) return "云端已有这条条码，本机已保存";
    if (!res.ok) return null;
    return "已贡献到共享条码库";
  } catch {
    return null;
  }
}

export function lookupBarcode(code: string): Promise<BarLookup> {
  return resolveBarcode(code, { local: recallBarcode, cloud: fetchCloudBarcode, off: fetchOffBarcode });
}
