// Re-checks the checked country notes (country_notes_checked.ts) against their official sources.
// For each note, the cited page is fetched (plainly, with GLD's own user agent; a site that refuses
// automated reads is reported, never worked around) and two things are checked:
//   - the note's quote is still on the page, word for word (spacing, quote marks and dashes aside);
//   - every number in the note's text is on the page, as digits or in words ("thirty days").
// Nothing is changed: the result is a report for a person to act on.

import { extractText } from "./extract.js";
import { CHECKED_NOTES, type CheckedNote } from "./country_notes_checked.js";
import { MIN_READABLE_CHARS, defaultFetcher, htmlText, type SourceFetcher } from "./source_watch.js";

/**
 * ok: quote and numbers found. changed: the page loads but the quote is gone (re-check the note).
 * review: the quote is there but a number in the note is not (check the figure by hand).
 * unreachable: the page didn't load (blocked, moved or down). unreadable: too little text,
 * usually a page drawn with JavaScript; check by hand.
 */
export type NoteCheckStatus = "ok" | "changed" | "review" | "unreachable" | "unreadable";

export interface NoteCheckResult {
  country: string;
  topic: string;
  url: string;
  status: NoteCheckStatus;
  /** Numbers in the note's text that the page doesn't contain. */
  missing_numbers: string[];
  /** Why a page could not be checked, e.g. "HTTP 403". */
  reason: string | null;
}

export function normalise(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/[   ​­]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// Number words, in English and in the languages of the checked notes' sources (German, French, Spanish, Dutch).
// Only whole words: compounds such as "dreiundzwanzig" are not read, so such a figure is listed for a person to check.
const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  zwei: 2, drei: 3, vier: 4, "fünf": 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, "zwölf": 12, zwanzig: 20, "dreißig": 30,
  deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, quinze: 15, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
  twee: 2, drie: 3, vijf: 5, zes: 6, zeven: 7, negen: 9, tien: 10, twaalf: 12, twintig: 20, dertig: 30,
};
const SCALES: Record<string, number> = {
  hundred: 100, thousand: 1_000, million: 1_000_000, billion: 1_000_000_000,
  hundert: 100, tausend: 1_000, cent: 100, mille: 1_000, cien: 100, ciento: 100, mil: 1_000, honderd: 100, duizend: 1_000,
};
const JOINERS = new Set(["and", "und", "et", "y", "en"]);

/** The values a written figure can have: "1,286" and "1.286" may be thousands or decimals; "1 897,35" is 1897.35. */
function readings(m: string): number[] {
  const t = m.replace(/[\s'\u00A0\u202F]/g, "");
  const out = [Number(t.replace(/[.,]/g, ""))];
  const last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  if (last >= 0) out.push(Number(t.slice(0, last).replace(/[.,]/g, "") + "." + t.slice(last + 1)));
  return out.filter(Number.isFinite);
}
const FIGURE = /\d{1,3}(?:[ '\u00A0\u202F.,]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;

/** Every number in a text: figures ("1,286", "8,25", "1 897,35") and number words ("ten thousand", "acht", "quince mil"). */
export function numbersIn(text: string): Set<number> {
  const out = new Set<number>();
  for (const m of text.match(FIGURE) ?? []) {
    for (const n of readings(m)) out.add(n);
    for (const part of m.match(/\d+/g) ?? []) out.add(Number(part));
  }
  let total = 0, current = 0, inNumber = false;
  const flush = () => { if (inNumber) out.add(total + current); total = 0; current = 0; inNumber = false; };
  for (const w of text.toLowerCase().split(/[^\p{L}]+/u)) {
    const compound = /^(\p{L}+?)(?:wöchig|monatig|jährig|tägig|stündig)/u.exec(w)?.[1];
    if (compound && compound in UNITS) { flush(); out.add(UNITS[compound]!); continue; }
    if (w in UNITS) { current += UNITS[w]!; inNumber = true; }
    else if (w in SCALES) {
      const sc = SCALES[w]!;
      if (!inNumber) { current = 1; inNumber = true; }
      if (sc === 100) current *= 100;
      else { total += current * sc; current = 0; }
    } else if (JOINERS.has(w) && inNumber) continue;
    else flush();
  }
  flush();
  return out;
}

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
/**
 * What in a note is a reference or a date rather than a figure of the rule: section numbers ("§ 199",
 * "KSchG § 23", "section 66AAB", "RCW 4.16.040(2)"), days of the month ("31 December") and years.
 */
const NOT_FIGURES = [
  /§+\s*\d+[a-z]*(?:\(\d+\))*/gi,
  /\b(?:sections?|articles?|art\.|rules?|RCW|O\.C\.G\.A\.)\s+[\d.\-–]+[a-z]*(?:\([\da-z]+\))*/gi,
  new RegExp(`\\b\\d{1,2}\\s+(?:${MONTHS})\\b|\\b(?:${MONTHS})\\s+\\d{1,2}\\b`, "g"),
];

/** Figures in the note's text that the page lacks. References, dates and years (1900–2099) are not checked. */
export function missingNumbers(detail: string, pageNumbers: Set<number>): string[] {
  const text = NOT_FIGURES.reduce((t, re) => t.replace(re, " "), detail);
  const found = (text.match(/\d+(?:,\d{3})*(?:\.\d+)?/g) ?? []).filter((m) => !/^(19|20)\d\d$/.test(m));
  return [...new Set(found)].filter((m) => !readings(m).some((n) => pageNumbers.has(n)));
}

/** Checks one note against a page's text. */
export function checkNoteText(note: Pick<CheckedNote, "quote" | "detail">, pageText: string): { status: "ok" | "changed" | "review"; missing_numbers: string[] } {
  const page = normalise(pageText);
  // Spaces are ignored: removing a page's tags leaves stray ones ("17 weeks .", "44 e heure"), and a PDF breaks
  // words across lines ("sum- mons"). Every other character of the quote must match.
  const squash = (t: string) => t.replace(/\s+/g, "");
  const quote = squash(normalise(note.quote));
  if (!squash(page).includes(quote) && !squash(page.replace(/(\p{L})- (\p{L})/gu, "$1$2")).includes(quote)) return { status: "changed", missing_numbers: [] };
  const missing = missingNumbers(note.detail.replace(/^[A-Z][A-Za-z ]+: /, ""), numbersIn(page));
  return { status: missing.length ? "review" : "ok", missing_numbers: missing };
}

type PageResult = { text: string } | { error: string; unreadable?: boolean };

async function readPage(url: string, fetcher: SourceFetcher): Promise<PageResult> {
  try {
    const r = await fetcher(url);
    if (r.status >= 400) return { error: `HTTP ${r.status}` };
    const isPdf = /pdf/i.test(r.contentType) || r.body.subarray(0, 5).toString() === "%PDF-";
    const text = isPdf ? (await extractText("source.pdf", r.body.toString("base64"))).text : htmlText(r.body.toString("utf8"));
    if (text.replace(/\s+/g, " ").trim().length < MIN_READABLE_CHARS) return { error: "too little text (probably drawn with JavaScript)", unreadable: true };
    return { text };
  } catch (e) {
    return { error: (e as Error).message.slice(0, 120) };
  }
}

export interface NotesCheckOptions {
  /** Only these countries (default: all with checked notes). */
  countries?: string[];
  fetcher?: SourceFetcher;
  /** Pages fetched at once. Kept low to be gentle on government sites. */
  concurrency?: number;
}

/** Checks every checked note against its source. Each page is fetched once, however many notes cite it. */
export async function checkNotes(opts: NotesCheckOptions = {}): Promise<NoteCheckResult[]> {
  const fetcher = opts.fetcher ?? defaultFetcher;
  const countries = opts.countries?.length ? opts.countries : Object.keys(CHECKED_NOTES);
  const notes = countries.flatMap((country) => (CHECKED_NOTES[country]?.notes ?? []).map((n) => ({ country, n })));
  const urls = [...new Set(notes.map(({ n }) => n.source.url))];
  const pages = new Map<string, PageResult>();
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 3, urls.length)) }, async () => {
    while (next < urls.length) {
      const url = urls[next++]!;
      pages.set(url, await readPage(url, fetcher));
    }
  }));
  return notes.map(({ country, n }) => {
    const page = pages.get(n.source.url)!;
    const base = { country, topic: n.topic, url: n.source.url };
    if ("error" in page) return { ...base, status: page.unreadable ? "unreadable" : "unreachable", missing_numbers: [], reason: page.error };
    return { ...base, ...checkNoteText(n, page.text), reason: null };
  });
}
