import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChatFn } from "../src/gld/ollama.js";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { DEMO_PASSWORD, seedDemo } from "../src/gld/seed.js";
import { COUNTRY_LAW, countryNotes, countryScope } from "../src/gld/services/country_law.js";
import { CHECKED_NOTES } from "../src/gld/services/country_notes_checked.js";
import { ASK_PER_HOUR, CountryAskService, dropUnsupportedFigures, readModelReply, relevantNotes } from "../src/gld/services/country_ask.js";

const NOW = new Date("2026-12-18T09:00:00Z");
const now = () => NOW;
const reply = (content: string): ReturnType<ChatFn> => Promise.resolve({ content, tool_calls: [], prompt_tokens: null, output_tokens: null });
const NOTICE = "How much notice do I have to give when I fire an employee?";

describe("country notes", () => {
  it("numbers every checked note, with a source, for each country with a profile", () => {
    for (const c of Object.keys(COUNTRY_LAW)) {
      const notes = countryNotes(c, NOW);
      expect(notes.length).toBeGreaterThan(10);
      expect(new Set(notes.map((n) => n.id)).size).toBe(notes.length);
      expect(notes.every((n) => n.source?.url.startsWith("https://"))).toBe(true);
      // Contract template clauses ("[one / two / three] months") are drafting text, not checked rules.
      expect(notes.filter((n) => /\[[^\]]*\/[^\]]*\]/.test(n.detail))).toEqual([]);
    }
    expect(countryNotes("Atlantis", NOW)).toEqual([]);
  });

  it("finds the notes that match everyday wording", () => {
    const hits = relevantNotes(NOTICE, countryNotes("India", NOW));
    expect(hits[0]!.topic).toBe("Ending employment");
    expect(relevantNotes("Can we let her go next month?", countryNotes("Singapore", NOW))[0]!.topic).toBe("Ending employment");
    // Whole words: "pay" must not match "late-payment".
    expect(relevantNotes("What overtime pay applies?", countryNotes("Philippines", NOW)).map((n) => n.topic)).not.toContain("Late-payment interest");
    expect(relevantNotes("What colour is the sky on Mars tonight?", countryNotes("India", NOW))).toEqual([]);
  });
});

describe("checked notes for countries without a full profile", () => {
  it("covers the ten countries, each note with a scope, an official https source and the quote it was checked against", () => {
    expect(Object.keys(CHECKED_NOTES).sort()).toEqual(["Australia", "Canada", "France", "Germany", "Ireland", "Netherlands", "Spain", "United Arab Emirates", "United Kingdom", "United States"]);
    for (const [country, c] of Object.entries(CHECKED_NOTES)) {
      expect(COUNTRY_LAW[country]).toBeUndefined();
      expect(c.scope.length).toBeGreaterThan(5);
      expect(c.checked_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.notes.length).toBeGreaterThan(10);
      for (const n of c.notes) {
        expect(n.source.url).toMatch(/^https:\/\//);
        expect(n.quote.length).toBeGreaterThan(10);
        expect(n.detail.split(/\s+/).length).toBeLessThanOrEqual(60);
        expect(n.detail).not.toMatch(/\[[^\]]*\/[^\]]*\]/);
      }
    }
  });

  it("serves them as numbered notes with the country's scope", () => {
    const uk = countryNotes("United Kingdom", NOW);
    expect(uk.length).toBe(CHECKED_NOTES["United Kingdom"]!.notes.length);
    expect(uk.map((n) => n.id).slice(0, 3)).toEqual(["N1", "N2", "N3"]);
    expect(uk[0]).toMatchObject({ checked_on: CHECKED_NOTES["United Kingdom"]!.checked_on, reverify: false });
    expect(countryScope("United States")).toMatch(/states differ/i);
    expect(countryScope("India")).toBeNull();
    expect(relevantNotes("How much notice must I give if I let someone go?", countryNotes("Ireland", NOW))[0]!.topic).toBe("Ending employment");
  });

  it("answers from them, and shows the scope on the answer", async () => {
    const s = new CountryAskService({ chat: null, engine: null, now });
    const r = await s.ask("u1", { question: "Does a freelancer or my company own the copyright in work I commissioned?", countries: ["United Kingdom", "United States"] });
    for (const a of r.answers) {
      expect(a.status).toBe("answered");
      expect(a.scope).toBe(CHECKED_NOTES[a.country]!.scope);
      expect(a.points[0]!.topic).toBe("Who owns a freelancer's work");
    }
  });
});

describe("CountryAskService", () => {
  it("without a model, shows the matching notes, and says when a country has none", async () => {
    // A country without notes: the UK stands in for one here.
    const s = new CountryAskService({ chat: null, engine: null, now, notesFor: (c, at) => (c === "United Kingdom" ? [] : countryNotes(c, at)) });
    const r = await s.ask("u1", { question: NOTICE, countries: ["India", "United Kingdom"] });
    expect(r.engine).toBe("notes");
    const [india, uk] = r.answers;
    expect(india).toMatchObject({ country: "India", status: "answered", answer: null, method: "notes" });
    expect(india!.points[0]!.source).not.toBeNull();
    expect(uk).toMatchObject({ country: "United Kingdom", status: "no_notes", points: [] });
    const off = await s.ask("u1", { question: "What colour is the sky on Mars tonight?", countries: ["Japan"] });
    expect(off.answers[0]!.status).toBe("not_covered");
    expect(r.disclaimer).toMatch(/not legal advice/);
  });

  it("uses the model's answer only when it cites real notes, and strips links it wrote", async () => {
    const notes = countryNotes("India", NOW);
    const ending = notes.find((n) => n.topic === "Ending employment")!;
    const chat: ChatFn = () => reply(`<think>plan</think>\`\`\`json\n{"covered": true, "answer": "Give the notice in the appointment letter [${ending.id}]. See https://made-up.example/law.", "notes": ["${ending.id}", "N999"]}\n\`\`\``);
    const s = new CountryAskService({ chat, engine: "test:model", now });
    const r = await s.ask("u1", { question: NOTICE, countries: ["India"] });
    const a = r.answers[0]!;
    expect(r.engine).toBe("test:model");
    expect(a).toMatchObject({ status: "answered", method: "ai" });
    expect(a.answer).toBe("Give the notice in the appointment letter. See");
    expect(a.answer).not.toMatch(/http|made-up/);
    expect(a.points.map((p) => p.topic)).toEqual(["Ending employment"]);
    expect(a.points[0]!.source).toEqual(ending.source);
  });

  it("falls back to the notes when the model's reply can't be checked or the model fails", async () => {
    const uncited = new CountryAskService({ chat: () => reply('{"covered": true, "answer": "Thirty days, always.", "notes": []}'), engine: "m", now });
    expect((await uncited.ask("u1", { question: NOTICE, countries: ["India"] })).answers[0]).toMatchObject({ status: "answered", method: "notes", answer: null });
    const garbage = new CountryAskService({ chat: () => reply("Sure! The answer is thirty days."), engine: "m", now });
    expect((await garbage.ask("u1", { question: NOTICE, countries: ["India"] })).answers[0]!.method).toBe("notes");
    const down = new CountryAskService({ chat: () => Promise.reject(new Error("throttled")), engine: "m", now });
    const r = await down.ask("u1", { question: NOTICE, countries: ["India"] });
    expect(r.answers[0]!.method).toBe("notes");
    expect(r.engine).toBe("notes");
  });

  it("drops a sentence whose percentage or amount is not in the cited notes", () => {
    const notes = countryNotes("France", NOW).filter((n) => n.topic === "Late-payment interest");
    const made = "You can charge at least 3 times the legal rate, which is 24.75%. A fixed €40 recovery indemnity is also due. The recommended rate is 12.40%.";
    expect(dropUnsupportedFigures(made, notes)).toBe("A fixed €40 recovery indemnity is also due. The recommended rate is 12.40%.");
    expect(dropUnsupportedFigures("Interest of 1,005 days is not a figure we check.", notes)).toBe("Interest of 1,005 days is not a figure we check.");
    const id = notes[0]!.id;
    const r = readModelReply("France", JSON.stringify({ covered: true, answer: "It is 24.75% a year. Penalties need no reminder.", notes: [id] }), notes);
    expect(r?.answer).toBe("Penalties need no reminder.");
  });

  it("reports 'not covered' when the model says the notes don't answer it", () => {
    const a = readModelReply("Japan", '{"covered": false, "answer": "", "notes": []}', countryNotes("Japan", NOW));
    expect(a).toMatchObject({ status: "not_covered", answer: null, points: [] });
  });

  it("validates the question and the countries", async () => {
    const s = new CountryAskService({ chat: null, engine: null, now });
    await expect(s.ask("u1", { question: "notice?", countries: ["India"] })).rejects.toMatchObject({ code: "validation" });
    await expect(s.ask("u1", { question: NOTICE, countries: [] })).rejects.toMatchObject({ code: "validation" });
    await expect(s.ask("u1", { question: NOTICE, countries: ["Atlantis"] })).rejects.toMatchObject({ code: "validation" });
    await expect(s.ask("u1", { question: NOTICE, countries: ["India", "Japan", "Vietnam", "Malaysia", "Thailand", "Singapore"] })).rejects.toMatchObject({ code: "validation" });
  });

  it("limits how many questions one user can ask in an hour", async () => {
    let t = NOW.getTime();
    const s = new CountryAskService({ chat: null, engine: null, now: () => new Date(t) });
    for (let i = 0; i < ASK_PER_HOUR; i++) await s.ask("u1", { question: NOTICE, countries: ["India"] });
    await expect(s.ask("u1", { question: NOTICE, countries: ["India"] })).rejects.toMatchObject({ code: "rate_limited" });
    await expect(s.ask("u2", { question: NOTICE, countries: ["India"] })).resolves.toBeTruthy();
    t += 3_600_001;
    await expect(s.ask("u1", { question: NOTICE, countries: ["India"] })).resolves.toBeTruthy();
  });
});

describe("POST /countries/ask", () => {
  let p: Platform;
  let server: Server;
  let base: string;
  const call = async (path: string, body: unknown, cookie = "") => {
    const res = await fetch(`${base}/api/v1${path}`, { method: "POST", headers: { "content-type": "application/json", "x-gld-request": "1", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    return { status: res.status, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "", body: (await res.json()) as any };
  };
  const login = async (email: string) => (await call("/auth/login", { email, password: DEMO_PASSWORD })).cookie;

  beforeAll(async () => {
    p = createPlatform({ now, claude: null, countryAskChat: null });
    await seedDemo(p);
    server = createGldServer({ platform: p });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("answers a customer, keeps the question out of the audit log, and refuses others", async () => {
    const question = "Confidential: can we dismiss our Bengaluru engineer, and with how much notice?";
    const customer = await login("ananya@acme.example");
    const r = await call("/countries/ask", { question, countries: ["India", "Singapore"] }, customer);
    expect(r.status).toBe(200);
    expect(r.body.answers.map((a: any) => a.country)).toEqual(["India", "Singapore"]);
    expect(r.body.answers[0].status).toBe("answered");
    const log = p.audit.list({ limit: 50 }).find((l) => l.action === "countries.asked")!;
    expect(log.detail).toBe("Asked a question across India, Singapore (notes).");
    expect(JSON.stringify(log)).not.toMatch(/Bengaluru|dismiss/);
    expect((await call("/countries/ask", { question, countries: ["India"] }, await login("meera@counsel.example"))).status).toBe(403);
    expect((await call("/countries/ask", { question, countries: ["India"] })).status).toBe(401);
    const bad = await call("/countries/ask", { question: "notice?", countries: ["India"] }, customer);
    expect(bad.status).toBe(400);
    expect(bad.body.issues[0].path).toBe("question");
  });
});
