import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { api, codeIn, recordingMailer, resetDb } from "./helpers";
import type { OutboundMail } from "../src/channel";

let now = 1_700_000_000_000;
let sent: OutboundMail[] = [];
const deps = () => ({ mailer: recordingMailer(sent), now: () => now });

async function login(email: string): Promise<string> {
  const sentRes = await api("/auth/send", { method: "POST", body: { email }, deps: deps() });
  expect(sentRes.status).toBe(200);
  const code = codeIn(sent[sent.length - 1].text);
  const res = await api("/auth/verify", { method: "POST", body: { email, code }, deps: deps() });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

describe("shared barcodes", () => {
  beforeEach(async () => {
    now = 1_700_000_000_000;
    sent = [];
    await resetDb();
  });

  it("stores per 100g, lets the author update, and keeps other people from overwriting", async () => {
    expect((await api("/barcode/6901234567890", { deps: deps() })).status).toBe(404);
    expect((await api("/barcode/6901234567890", { method: "POST", body: { name: "牛奶", kcal: 60, protein: 3, carbs: 5, fat: 3 }, deps: deps() })).status).toBe(401);
    const author = await login("a@b.cn");
    now += 61_000;
    const saved = await api("/barcode/6901234567890", {
      method: "POST",
      token: author,
      body: { name: "酸奶", basis: "serving", servingG: 200, kcal: 120, protein: 8, carbs: 10, fat: 4 },
      deps: deps(),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ kcal: 60, protein: 4, carbs: 5, fat: 2, servingG: 200, basis: "100g" });
    const read = await api("/barcode/6901234567890", { deps: deps() });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ name: "酸奶", kcal: 60 });
    now += 1000;
    expect((await api("/barcode/6901234567890", { method: "POST", token: author, body: { name: "酸奶原味", kcal: 62, protein: 4, carbs: 5, fat: 2 }, deps: deps() })).status).toBe(200);
    now += 61_000;
    const other = await login("b@b.cn");
    expect((await api("/barcode/6901234567890", { method: "POST", token: other, body: { name: "别人的", kcal: 1, protein: 1, carbs: 1, fat: 1 }, deps: deps() })).status).toBe(409);
    const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM barcodes").first<{ n: number }>();
    expect(Number(rows?.n)).toBe(1);
  });

  it("limits how fast one person can contribute", async () => {
    const token = await login("a@b.cn");
    now += 61_000;
    for (let i = 0; i < 20; i++) {
      const code = `69012345${String(100000 + i).slice(1)}`;
      const res = await api(`/barcode/${code}`, { method: "POST", token, body: { name: `食物${i}`, kcal: 100, protein: 5, carbs: 10, fat: 2 }, deps: deps() });
      expect(res.status).toBe(200);
    }
    expect((await api("/barcode/6901234599999", { method: "POST", token, body: { name: "超了", kcal: 100, protein: 1, carbs: 1, fat: 1 }, deps: deps() })).status).toBe(429);
  });
});
