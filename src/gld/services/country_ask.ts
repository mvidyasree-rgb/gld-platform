// A customer's own legal question, answered side by side for several countries.
//
// Every answer is built only from GLD's checked country notes (countryNotes in country_law.ts),
// never from a model's general knowledge: the model may only restate and cite the notes it is
// given, links come from the notes and never from the model, and a country whose notes do not
// cover the question says so and points to an attorney. Without a model (or when its reply cannot
// be checked) the most relevant notes are shown as they are.

import { z } from "zod";
import type { ChatFn } from "../ollama.js";
import { GLD_COUNTRIES } from "../model.js";
import { GldError, parse } from "../core.js";
import { countryNotes, countryScope, dropWrongFigures, type CountryNote, type LawSource } from "./country_law.js";

export const ASK_MAX_COUNTRIES = 5;
/** Questions one user may ask in a rolling hour (each can mean one model call per country). */
export const ASK_PER_HOUR = 20;

export const CountryAskSchema = z
  .object({
    question: z.string().trim().min(10, "Ask a question of at least 10 characters.").max(500, "Keep the question under 500 characters."),
    countries: z
      .array(z.enum(GLD_COUNTRIES))
      .min(1, "Choose at least one country.")
      .max(ASK_MAX_COUNTRIES, `Choose up to ${ASK_MAX_COUNTRIES} countries.`)
      .transform((c) => [...new Set(c)]),
  })
  .strict();

export interface AskPoint { topic: string; detail: string; source: LawSource | null; checked_on: string; reverify: boolean }
export interface CountryAnswer {
  country: string;
  /** Which rules the notes describe, when that needs saying (e.g. "Federal rules; states differ"). */
  scope: string | null;
  /** answered: the notes cover it; not_covered: notes exist but not on this; no_notes: no checked notes for this country yet. */
  status: "answered" | "not_covered" | "no_notes";
  /** A short answer in plain English, or null when not answered. */
  answer: string | null;
  /** The checked notes the answer rests on, with their sources. */
  points: AskPoint[];
  /** "ai" when the model wrote the answer from the notes, "notes" when the notes are shown as they are. */
  method: "ai" | "notes" | null;
}
export interface CountryAskResult { question: string; answers: CountryAnswer[]; engine: string; disclaimer: string }

export const ASK_DISCLAIMER =
  "General information from Pynk Counsel's checked country notes, not legal advice. Laws and figures change; check the source and talk to an attorney before you act.";

const STOP = new Set("a an the and or of to in on for with at by from is are be can do does did how what when which who whom whose why my our your their his her its this that these those there here it as if any about into than then them they we you i me us much many more most some such only also just not no yes have has had will would should could may might must shall per get got".split(" "));
/** Words that appear in most notes and so say nothing about which note fits. */
const GENERIC = new Set("employee employees employer employers staff worker workers company business someone person people year years month months week weeks day days service time work".split(" "));
/** Everyday words customers use, mapped to the words the notes use. */
const SYNONYMS: Record<string, string[]> = {
  fire: ["ending", "termination", "dismissal", "notice"], dismiss: ["ending", "termination", "dismissal"], sack: ["ending", "termination"], terminate: ["ending", "termination", "notice"],
  redundancy: ["retrenchment", "severance"], layoff: ["retrenchment", "severance"], retrench: ["retrenchment", "severance"],
  salary: ["wage", "pay", "salary"], wages: ["wage", "pay"], pay: ["wage", "pay", "salary"], overtime: ["hours", "overtime"],
  holiday: ["leave", "holidays"], holidays: ["leave", "holidays"], vacation: ["leave"], sick: ["leave", "sick"], maternity: ["leave", "maternity"],
  freelancer: ["freelancer", "contractor"], contractor: ["contractor", "freelancer"], consultant: ["contractor", "freelancer"],
  invoice: ["invoice", "unpaid", "recovering", "demand", "claims"], debt: ["unpaid", "recovering", "demand", "claims"], owe: ["unpaid", "recovering", "demand"],
  sue: ["sued", "court", "claims", "limit"], lawsuit: ["sued", "court"], court: ["court", "sued", "claims"],
  visa: ["permit", "work", "foreign"], foreigner: ["foreign", "permit"], hire: ["employing", "contract", "permit"], hiring: ["employing", "contract"],
  data: ["privacy", "data"], gdpr: ["privacy"], ip: ["owns", "work", "copyright"], copyright: ["owns", "copyright"],
  pension: ["contributions", "provident", "cpf", "epf"], insurance: ["contributions", "insurance"], tax: ["tax", "withholding"],
  probation: ["probation"], notice: ["ending", "notice", "termination"], resign: ["leaving", "notice"], quit: ["leaving", "notice"], noncompete: ["non-compete", "restraint"], interest: ["interest", "late-payment"],
};

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/non[- ]compete/g, "noncompete")
    .replace(/\blet (?:\w+ )?go\b|\blay(?:ing)? off\b|\blaid off\b/g, " fire ").match(/[a-z][a-z'-]{1,}/g)?.filter((w) => w.length > 2 && !STOP.has(w) && !GENERIC.has(w) && !GENERIC.has(w.replace(/s$/, ""))) ?? [];
}

/** The notes most relevant to a question, best first, by plain word matching (no model). */
export function relevantNotes(question: string, notes: CountryNote[], limit = 3): CountryNote[] {
  const terms = new Set<string>();
  for (const w of words(question)) {
    terms.add(w.replace(/s$/, ""));
    for (const s of SYNONYMS[w] ?? SYNONYMS[w.replace(/s$/, "")] ?? []) terms.add(s);
  }
  if (!terms.size) return [];
  // Whole words only (with an optional plural), so "pay" does not match "late-payment".
  // Terms hold only letters, hyphens and apostrophes, none of which is special in a pattern.
  const patterns = [...terms].filter((t) => t.length >= 3).map((t) => new RegExp(`(^|[^a-z])${t}(s|es)?(?![a-z])`));
  const scored = notes.map((n) => {
    const topic = n.topic.toLowerCase();
    const body = n.detail.toLowerCase();
    let score = 0;
    for (const re of patterns) {
      if (re.test(topic)) score += 3;
      if (re.test(body)) score += 1;
    }
    return { n, score };
  });
  return scored.filter((s) => s.score >= 3).sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.n);
}

const toPoint = (n: CountryNote): AskPoint => ({ topic: n.topic, detail: n.detail, source: n.source, checked_on: n.checked_on, reverify: n.reverify });

function fromNotes(country: string, question: string, notes: CountryNote[]): CountryAnswer {
  const hits = relevantNotes(question, notes);
  const scope = countryScope(country);
  if (!hits.length) return { country, scope, status: "not_covered", answer: null, points: [], method: null };
  return { country, scope, status: "answered", answer: null, points: hits.map(toPoint), method: "notes" };
}

const SYSTEM = [
  "You answer a business customer's legal question for ONE country, using ONLY the numbered notes you are given.",
  "Rules:",
  "- Use only facts, figures, laws and time limits that appear in the notes. Never add anything from your own knowledge.",
  "- Keep every condition the notes attach to a rule: who it applies to (for example only a 'worker'), when it applies (for example only if the contract sets no notice period), and exceptions. Never state a rule more broadly than the note does.",
  "- Start with what the customer should check first when the notes say so (for example the contract or appointment letter), then the fallback rule.",
  "- Do not write links, case names or statute names that are not in the notes.",
  "- If the notes do not answer the question, say it is not covered.",
  "- If the notes say which part of the country they cover (scope), say so when it matters, e.g. that a state or province may differ.\n- Plain English for a business owner, at most 120 words. No greeting, no advice to 'consult a lawyer' (the app adds that).",
  'Reply with JSON only, no other text: {"covered": true or false, "answer": "...", "notes": ["N3", "N7"]}',
  'where "notes" lists the ids of every note the answer relies on. When covered is false, answer is "" and notes is [].',
].join("\n");

function prompt(country: string, question: string, notes: CountryNote[]): string {
  const lines = notes.map((n) => `[${n.id}] ${n.topic}: ${n.detail}${n.basis ? ` (Basis: ${n.basis})` : ""}`);
  const scope = countryScope(country);
  return `Country: ${country}${scope ? `\nScope of the notes: ${scope}` : ""}\nQuestion: ${question}\n\nNotes:\n${lines.join("\n")}`;
}

/** Reads the model's JSON reply; null when it is not a usable, grounded answer. */
// Percentages and money amounts in an answer must come from the notes it cites; a sentence with any
// other figure (one the model worked out or made up) is dropped.
const FIGURE = /(?:[€£$¥₹₱฿₫]|\b(?:AED|EUR|USD|GBP|CAD|AUD|SGD|MYR|RM|PHP|INR|THB|VND|JPY)\s?)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:%|per ?cent\b)/gi;
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;
const toNumbers = (s: string) => (s.match(NUMBER) ?? []).map((n) => Number(n.replace(/,/g, ""))).filter((n) => Number.isFinite(n));
export function dropUnsupportedFigures(answer: string, cited: CountryNote[]): string {
  const known = new Set(cited.flatMap((n) => toNumbers(`${n.topic} ${n.detail} ${n.basis ?? ""}`)));
  const supported = (sentence: string) => (sentence.match(FIGURE) ?? []).every((f) => toNumbers(f).every((n) => known.has(n)));
  return answer.split(/(?<=[.!?])\s+/).filter(supported).join(" ");
}

export function readModelReply(country: string, text: string, notes: CountryNote[]): CountryAnswer | null {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```(?:json)?/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  const r = z.object({ covered: z.boolean(), answer: z.string().max(2000).default(""), notes: z.array(z.string()).max(20).default([]) }).safeParse(raw);
  if (!r.success) return null;
  const scope = countryScope(country);
  if (!r.data.covered) return { country, scope, status: "not_covered", answer: null, points: [], method: "ai" };
  const byId = new Map(notes.map((n) => [n.id, n]));
  const cited = [...new Set(r.data.notes)].map((id) => byId.get(id.trim().replace(/^\[|\]$/g, ""))).filter((n): n is CountryNote => !!n);
  // An answer that cites none of the notes cannot be checked, so it is not shown.
  if (!cited.length) return null;
  let answer = r.data.answer.replace(/https?:\/\/\S+/g, "").replace(/\[(N\d+)\]/g, "").replace(/\s{2,}/g, " ").replace(/\s+([.,;:!?])/g, "$1").trim();
  answer = dropUnsupportedFigures(dropWrongFigures(country, answer), cited).trim();
  if (answer.length < 10) return null;
  return { country, scope, status: "answered", answer, points: cited.map(toPoint), method: "ai" };
}

export interface CountryAskDeps {
  /** The model, or null to show the matching notes only. */
  chat: ChatFn | null;
  engine: string | null;
  now: () => Date;
  timeoutMs?: number;
  /** Where the notes come from (tests); default countryNotes. */
  notesFor?: (country: string, now: Date) => CountryNote[];
}

export class CountryAskService {
  #asked = new Map<string, number[]>();
  constructor(private readonly deps: CountryAskDeps) {}

  /** Throws rate_limited after ASK_PER_HOUR questions from one user in a rolling hour. */
  #allow(userId: string) {
    const now = this.deps.now().getTime();
    const recent = (this.#asked.get(userId) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= ASK_PER_HOUR) throw new GldError("rate_limited", `You've asked ${ASK_PER_HOUR} questions in the last hour. Please try again later.`);
    recent.push(now);
    this.#asked.set(userId, recent);
  }

  async ask(userId: string, input: unknown): Promise<CountryAskResult> {
    const { question, countries } = parse(CountryAskSchema, input, "question");
    this.#allow(userId);
    const answers = await Promise.all(countries.map((c) => this.#answer(c, question)));
    const usedAi = answers.some((a) => a.method === "ai");
    return { question, answers, engine: usedAi && this.deps.engine ? this.deps.engine : "notes", disclaimer: ASK_DISCLAIMER };
  }

  async #answer(country: string, question: string): Promise<CountryAnswer> {
    const notes = (this.deps.notesFor ?? countryNotes)(country, this.deps.now());
    if (!notes.length) return { country, scope: countryScope(country), status: "no_notes", answer: null, points: [], method: null };
    if (!this.deps.chat) return fromNotes(country, question, notes);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.deps.timeoutMs ?? 60_000);
    try {
      const reply = await this.deps.chat([{ role: "system", content: SYSTEM }, { role: "user", content: prompt(country, question, notes) }], [], ctrl.signal);
      return readModelReply(country, reply.content, notes) ?? fromNotes(country, question, notes);
    } catch {
      // Model unavailable or too slow: fall back to the notes themselves.
      return fromNotes(country, question, notes);
    } finally {
      clearTimeout(timer);
    }
  }
}
