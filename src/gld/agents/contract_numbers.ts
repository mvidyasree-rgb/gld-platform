// Number checks for employment contracts: code reads the figure a clause states (days of leave,
// pay date, overtime rate, retirement age, deduction cap, hours, notice) and compares it with the
// figure in GLD's Singapore knowledge base. The model is not asked about a rule that code has
// decided, so it cannot misread "14 days" as fewer than the minimum.
//
// Every check names the phrases it relies on in the provision's rule text. If the knowledge base
// no longer states them (the law or the wording changed), the check does not run and the model
// judges the clause as before: code never applies a figure the knowledge base does not state.
import type { SgProvision } from "../knowledge/sg_kb.js";

export interface NumberResult {
  verdict: "conflict" | "complies";
  /** Exact words of the clause the result rests on. */
  quote: string;
  /** One sentence: what the clause says against what the knowledge base requires. */
  issue: string;
  /** Every sentence the result rests on, when more than the quote (e.g. both notice periods). */
  covers?: string[];
}
export interface NumberCheck extends NumberResult {
  provision: SgProvision;
}

interface Check {
  id: string;
  /** Phrases the provision's rule text must contain for this check to apply. */
  relies_on: string[];
  run(c: Parsed, now: Date): NumberResult | null;
}

/** A clause split into sentences, each with a lower-case copy where number words are digits. */
interface Parsed {
  sentences: { text: string; n: string }[];
  /** The whole clause, normalised. */
  n: string;
}

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, eighteen: 18, twenty: 20, thirty: 30, forty: 40, sixty: 60,
};

export function normaliseNumbers(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[‐-―]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|eighteen|twenty|thirty|forty|sixty)\b/g, (w) => String(WORDS[w]))
    .replace(/\ba (day|week|month)('s|s')/g, "1 $1$2")
    .replace(/\bone and a half times\b|\btime and a half\b/g, "1.5 times")
    .replace(/\bdouble\b/g, "2 times");
}

export function parseClause(text: string): Parsed {
  const sentences = text
    .split(/(?<=[.;!?])\s+|\n+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .map((t) => ({ text: t, n: normaliseNumbers(t) }));
  return { sentences, n: normaliseNumbers(text) };
}

/** The first sentence whose normalised form matches re. */
const sentenceFor = (c: Parsed, re: RegExp) => c.sentences.find((s) => re.test(s.n)) ?? null;
const num = (s: string | undefined) => (s === undefined ? NaN : Number(s));

const EA = "for employees covered by the Employment Act";
const PART4 = "for employees covered by Part 4 of the Employment Act";

const CHECKS: Check[] = [
  {
    id: "salary-payment-timing",
    relies_on: ["within 7 days after the end of the salary period"],
    run(c) {
      if (/overtime/.test(c.n)) return null; // overtime pay has its own limit (14 days)
      const nextMonth = /\b(?:by|on|before|no later than)(?: the)? (\d{1,2})(?:st|nd|rd|th)?(?: day)? of the (?:following|next|subsequent) month/;
      const afterEnd = /\b(?:within|by|on|no later than)(?: the)? (\d{1,2})(?:st|nd|rd|th)? (?:days?|working days?) (?:after|from|of) the end of/;
      const endOfMonth = /\b(?:on|by) the last (?:working |business |calendar )?day of (?:each|the|every) (?:calendar )?month|\bat the end of (?:each|every) (?:calendar )?month/;
      const paid = /\b(salary|wages?|pay|remuneration)\b.*\b(paid|credited|payable)\b|\b(paid|credited)\b.*\b(salary|wages?|pay)\b/;
      if (!paid.test(c.n)) return null;
      let s = sentenceFor(c, nextMonth);
      if (s) {
        const day = num(nextMonth.exec(s.n)?.[1]);
        return day > 7
          ? { verdict: "conflict", quote: s.text, issue: `The clause lets salary be paid as late as day ${day} of the following month; the knowledge base requires salary within 7 days after the end of the salary period (${EA}).` }
          : { verdict: "complies", quote: s.text, issue: `Salary by day ${day} of the following month is within 7 days after the end of the salary period.` };
      }
      s = sentenceFor(c, afterEnd);
      if (s) {
        const days = num(afterEnd.exec(s.n)?.[1]);
        return days > 7
          ? { verdict: "conflict", quote: s.text, issue: `The clause allows ${days} days after the end of the salary period; the knowledge base requires salary within 7 days after the end of the salary period (${EA}).` }
          : { verdict: "complies", quote: s.text, issue: `${days} days after the end of the period is within the 7-day limit.` };
      }
      s = sentenceFor(c, endOfMonth);
      if (s && !/following|next|subsequent/.test(s.n)) return { verdict: "complies", quote: s.text, issue: "Salary paid at the end of each month is within 7 days after the end of the salary period." };
      return null;
    },
  },
  {
    id: "annual-leave",
    relies_on: ["7 days in the 1st year", "to 14 days from the 8th year"],
    run(c) {
      if (!/annual leave/.test(c.n)) return null;
      const scale = /(\d{1,2}) (?:working )?days?\b.*?\b(?:first|1st) year\b.*?(?:increasing|rising|plus|adding|and) (?:by )?(\d) (?:working )?days? (?:for )?(?:each|every|per) (?:further |additional |subsequent )?(?:completed )?year.*?(?:up to|maximum of|to a maximum of|capped at) (\d{1,2}) days?/;
      let s = sentenceFor(c, scale);
      if (s) {
        const m = scale.exec(s.n)!;
        const [first, step, cap] = [num(m[1]), num(m[2]), num(m[3])];
        return first >= 7 && step >= 1 && cap >= 14
          ? { verdict: "complies", quote: s.text, issue: `${first} days in the first year rising by ${step} a year to ${cap} meets the minimum.` }
          : { verdict: "conflict", quote: s.text, issue: `The clause gives ${first} days in the first year, rising by ${step} a year to ${cap}; the knowledge base requires 7 days in the 1st year, increasing by 1 day each year to 14 days from the 8th year (${EA}, with at least 3 months' service).` };
      }
      const flat = /(\d{1,2}) (?:working )?days?(?: of)?(?: paid)? annual leave|annual leave (?:of|is|entitlement of) (\d{1,2}) (?:working )?days?/;
      s = sentenceFor(c, flat);
      if (!s || /\b(?:first|1st|second|2nd) year\b|each (?:further|additional|completed) year/.test(s.n)) return null;
      const m = flat.exec(s.n)!;
      const days = num(m[1] ?? m[2]);
      if (days >= 14) return { verdict: "complies", quote: s.text, issue: `${days} days a year is at least the 14 days the knowledge base requires from the 8th year.` };
      const from = days < 7 ? 1 : days - 5; // year in which the minimum (7 + years - 1) first exceeds the clause
      return {
        verdict: "conflict",
        quote: s.text,
        issue: `The clause gives ${days} days of annual leave a year${days < 7 ? "" : ` in every year, which falls below the minimum from the ${ordinal(from)} year of service`}; the knowledge base requires 7 days in the 1st year, increasing by 1 day each year to 14 days from the 8th year (${EA}, with at least 3 months' service).`,
      };
    },
  },
  {
    id: "public-holidays",
    relies_on: ["11 paid public holidays a year"],
    run(c) {
      if (!/public holidays?/.test(c.n)) return null;
      let s = sentenceFor(c, /\ball (?:the )?(?:gazetted |official |statutory )?public holidays\b/);
      if (s) return { verdict: "complies", quote: s.text, issue: "All gazetted public holidays meets the 11 a year in the knowledge base." };
      const re = /(\d{1,2}) (?:paid )?(?:gazetted )?public holidays?/;
      s = sentenceFor(c, re);
      if (!s) return null;
      const n = num(re.exec(s.n)?.[1]);
      return n >= 11
        ? { verdict: "complies", quote: s.text, issue: `${n} paid public holidays meets the 11 a year in the knowledge base.` }
        : { verdict: "conflict", quote: s.text, issue: `The clause gives ${n} paid public holidays a year; the knowledge base gives 11 paid public holidays a year (${EA}).` };
    },
  },
  {
    id: "overtime",
    relies_on: ["at least 1.5 times the hourly basic rate"],
    run(c) {
      if (!/overtime/.test(c.n)) return null;
      const times = /overtime[^.;]*?(\d+(?:\.\d+)?) times\b/;
      let s = sentenceFor(c, times);
      if (s) {
        const x = num(times.exec(s.n)?.[1]);
        return x >= 1.5
          ? { verdict: "complies", quote: s.text, issue: `${x} times the hourly basic rate meets the minimum of 1.5 times.` }
          : { verdict: "conflict", quote: s.text, issue: `The clause pays overtime at ${x} times the hourly basic rate; the knowledge base requires at least 1.5 times the hourly basic rate (${PART4}).` };
      }
      // "paid at the (employee's) (hourly) basic rate (of pay)" with no multiplier: 1 times.
      s = sentenceFor(c, /overtime[^.;]*\bpaid at (?:the |a |an )?(?:employee's |normal |same |ordinary )?(?:hourly )?(?:basic |normal |ordinary )rate\b/);
      if (s && !/\btimes\b|\b1\.5\b|\bhalf\b/.test(s.n)) return { verdict: "conflict", quote: s.text, issue: `The clause pays overtime at the basic rate (1 times); the knowledge base requires at least 1.5 times the hourly basic rate (${PART4}).` };
      return null;
    },
  },
  {
    id: "minimum-retirement-age",
    relies_on: ["64 from 1 July 2026", "65 on 1 January 2029"],
    run(c, now) {
      if (!/\bretire/.test(c.n)) return null;
      const re = /\bretire(?:ment)?\b[^.;]*?(?:age of|aged|age is|at age|at) (\d{2})\b|\bretirement age (?:is|of|will be|shall be) (\d{2})\b/;
      const s = sentenceFor(c, re);
      if (!s) return null;
      const m = re.exec(s.n)!;
      const age = num(m[1] ?? m[2]);
      const min = now >= new Date("2029-01-01T00:00:00+08:00") ? 65 : 64;
      return age >= min
        ? { verdict: "complies", quote: s.text, issue: `Retirement at ${age} is not below the minimum retirement age of ${min}.` }
        : { verdict: "conflict", quote: s.text, issue: `The clause sets retirement at ${age}; the knowledge base gives a minimum retirement age of 64 from 1 July 2026, rising to 65 on 1 January 2029.` };
    },
  },
  {
    id: "salary-deductions",
    relies_on: ["cannot exceed 50% of total salary payable"],
    run(c) {
      if (!/\bdeduct/.test(c.n)) return null;
      const re = /\bdeduct[^.;]*?(?:up to|no more than|not more than|maximum of|a maximum of) (\d{1,3}(?:\.\d+)?) ?(?:%|per ?cent)/;
      const s = sentenceFor(c, re);
      if (!s) return null;
      const pct = num(re.exec(s.n)?.[1]);
      return pct > 50
        ? { verdict: "conflict", quote: s.text, issue: `The clause allows deductions of up to ${pct}% of salary; the knowledge base says total deductions in a salary period cannot exceed 50% of total salary payable (with some exceptions, such as advances and loans).` }
        : { verdict: "complies", quote: s.text, issue: `Deductions of up to ${pct}% are within the 50% cap.` };
    },
  },
  {
    id: "sick-hospitalisation-leave",
    relies_on: ["14 days of paid outpatient sick leave", "60 days of paid hospitalisation leave"],
    run(c) {
      const out = [/(\d{1,2}) days?(?: a year)?(?: of)?(?: paid)?(?: outpatient)? (?:sick|medical) leave/, /(?:outpatient )?(?:sick|medical) leave (?:of )?(?:up to )?(\d{1,2}) days?/];
      const hosp = [/(\d{1,3}) days?(?: a year)?(?: of)?(?: paid)? hospitali[sz]ation leave/, /hospitali[sz]ation leave (?:of )?(?:up to )?(\d{1,3}) days?/];
      const find = (res: RegExp[]) => {
        for (const re of res) {
          const s = sentenceFor(c, re);
          if (s) return { s, n: num(re.exec(s.n)?.[1]) };
        }
        return null;
      };
      const o = find(out);
      const h = find(hosp);
      if (!o && !h) return null;
      const short = [o && o.n < 14 ? `${o.n} days of outpatient sick leave` : null, h && h.n < 60 ? `${h.n} days of hospitalisation leave` : null].filter(Boolean);
      const quote = (o ?? h)!.s.text;
      return short.length
        ? { verdict: "conflict", quote: short[0]!.includes("hospital") && h ? h.s.text : quote, issue: `The clause gives ${short.join(" and ")}; the knowledge base gives up to 14 days of paid outpatient sick leave and 60 days of paid hospitalisation leave (${EA}, full from 6 months' service).` }
        : { verdict: "complies", quote, issue: "The sick and hospitalisation leave stated meets the 14 and 60 days in the knowledge base." };
    },
  },
  {
    id: "hours-of-work",
    relies_on: ["9 hours a day or 44 hours a week", "8 hours a day or 44 hours a week", "more than 12 hours a day"],
    run(c) {
      if (/overtime/.test(c.n)) return null;
      const range = /(\d{1,2})(?:[.:](\d{2}))? ?(am|a\.m\.|pm|p\.m\.) ?(?:to|-|until|till) ?(\d{1,2})(?:[.:](\d{2}))? ?(am|a\.m\.|pm|p\.m\.)/;
      const perDay = /(\d{1,2}(?:\.\d+)?) (?:working |normal )?hours? (?:a|per|each) (?:working )?day/;
      const perWeek = /(\d{1,2}(?:\.\d+)?) (?:working |normal )?hours? (?:a|per|each) week/;
      let daily: number | null = null;
      let s = sentenceFor(c, range);
      if (s) {
        const m = range.exec(s.n)!;
        const t = (h: string, mm: string | undefined, ap: string) => (num(h) % 12) + (ap.startsWith("p") ? 12 : 0) + (mm ? num(mm) / 60 : 0);
        let span = t(m[4]!, m[5], m[6]!) - t(m[1]!, m[2], m[3]!);
        if (span <= 0) return null;
        const brk = /(\d(?:\.\d+)?)[- ]hours? (?:\w+ )?break|(\d{2,3})[- ]minutes? (?:\w+ )?break/.exec(c.n);
        if (brk) span -= brk[1] ? num(brk[1]) : num(brk[2]) / 60;
        daily = Math.round(span * 100) / 100;
      } else {
        s = sentenceFor(c, perDay);
        if (s) daily = num(perDay.exec(s.n)?.[1]);
      }
      const ws = sentenceFor(c, perWeek);
      let weekly = ws ? num(perWeek.exec(ws.n)?.[1]) : null;
      s ??= ws;
      if (!s || (daily === null && weekly === null)) return null;
      const days = /monday to friday|mondays? to fridays?/.test(c.n) ? 5 : /monday to saturday|mondays? to saturdays?/.test(c.n) ? 6 : /monday to sunday|every day of the week|7 days a week/.test(c.n) ? 7 : (() => {
        const m = /(\d) (?:working )?days? (?:a|per|each) week/.exec(c.n);
        return m ? num(m[1]) : null;
      })();
      if (weekly === null && daily !== null && days !== null) weekly = Math.round(daily * days * 100) / 100;
      const scope = `(${PART4}; no one may work more than 12 hours a day)`;
      const fmt = (x: number) => String(x).replace(/\.0+$/, "");
      if (daily !== null && daily > 12) return { verdict: "conflict", quote: s.text, issue: `The clause sets ${fmt(daily)} hours a day; the knowledge base says an employee may not work more than 12 hours a day.` };
      if (days !== null && daily !== null) {
        const cap = days <= 5 ? 9 : 8;
        if (daily > cap || (weekly !== null && weekly > 44))
          return { verdict: "conflict", quote: s.text, issue: `The clause sets ${fmt(daily)} hours a day over ${days} days (${fmt(weekly ?? daily * days)} hours a week); the knowledge base allows up to ${cap} hours a day and 44 hours a week when working ${days <= 5 ? "5 days or less" : "more than 5 days"} a week ${scope}.` };
        return { verdict: "complies", quote: s.text, issue: `${fmt(daily)} hours a day over ${days} days is within the limits.` };
      }
      if (weekly !== null && weekly > 44) return { verdict: "conflict", quote: s.text, issue: `The clause sets ${fmt(weekly)} hours a week; the knowledge base allows up to 44 hours a week ${scope}.` };
      if (daily !== null && daily <= 8 && (weekly === null || weekly <= 44)) return { verdict: "complies", quote: s.text, issue: `${fmt(daily)} hours a day is within the limits.` };
      return null;
    },
  },
  {
    id: "rest-days",
    relies_on: ["1 rest day per week"],
    run(c) {
      const none = /\b(?:not|no longer) (?:be )?entitled to (?:a |any )?(?:fixed |weekly )?rest days?\b|\bno (?:fixed |weekly )?rest days?\b|\bwithout (?:a |any )?rest days?\b/;
      const every = /\bevery day of the week\b|\b7 days (?:a|per|each) week\b|\bmonday to sunday\b|\bseven days a week\b/;
      let s = sentenceFor(c, none) ?? sentenceFor(c, every);
      if (s) return { verdict: "conflict", quote: s.text, issue: `The clause requires work every day of the week or gives no rest day; the knowledge base says Part 4 employees must be given 1 rest day per week (${PART4}).` };
      const days = /\bmonday to friday\b|\bmondays? to fridays?\b/.test(c.n) ? 5 : /\bmonday to saturday\b|\bmondays? to saturdays?\b/.test(c.n) ? 6 : (() => {
        const m = /\b([1-6]) (?:working )?days? (?:a|per|each) week\b/.exec(c.n);
        return m ? num(m[1]) : null;
      })();
      if (days === null) return null;
      s = sentenceFor(c, /\bmonday to (?:friday|saturday)\b|\bmondays? to (?:fridays?|saturdays?)\b|\b[1-6] (?:working )?days? (?:a|per|each) week\b/);
      return s ? { verdict: "complies", quote: s.text, issue: `Working ${days} days a week leaves at least 1 rest day per week.` } : null;
    },
  },
  {
    id: "notice-contractual",
    relies_on: ["must be the same for employer and employee"],
    run(c) {
      if (!/notice/.test(c.n)) return null;
      const dur = /(\d{1,2}) (day|week|month)s?(?:'s|'|s')? (?:\w+ )?notice|notice (?:period )?of (\d{1,2}) (day|week|month)s?/;
      const unit: Record<string, number> = { day: 1, week: 7, month: 30 };
      const employer: { d: number; t: string; s: string }[] = [];
      const employee: { d: number; t: string; s: string }[] = [];
      for (const s of c.sentences) {
        // Split "the Company may ..., but the Employee must ..." into parts with one subject each.
        for (const part of s.n.split(/,? (?:but|while|whereas|and) (?=the (?:company|employer|employee)\b)|;/)) {
          const m = dur.exec(part);
          if (!m) continue;
          const d = num(m[1] ?? m[3]) * unit[(m[2] ?? m[4])!]!;
          const t = `${num(m[1] ?? m[3])} ${(m[2] ?? m[4])!}${num(m[1] ?? m[3]) === 1 ? "" : "s"}`;
          const both = /\beither party\b|\bboth parties\b|\beither the company or the employee\b|\beach party\b/.test(part);
          const er = /\b(?:the )?(?:company|employer)\b/.test(part);
          const ee = /\b(?:the )?employee\b/.test(part);
          if (both || (er && ee && !/\bto resign\b/.test(part))) {
            employer.push({ d, t, s: s.text });
            employee.push({ d, t, s: s.text });
          } else if (/\bresign/.test(part) || (ee && !er)) employee.push({ d, t, s: s.text });
          else if (er) employer.push({ d, t, s: s.text });
        }
      }
      if (!employer.length || !employee.length) return null;
      const a = employer[0]!;
      const b = employee.find((x) => x.d !== a.d);
      if (!b) return { verdict: "complies", quote: a.s, issue: `The same notice (${a.t}) applies to both parties.` };
      return {
        verdict: "conflict",
        quote: a.s,
        covers: [...new Set([a.s, b.s])],
        issue: `The clause gives the employer ${a.t} of notice and the employee ${b.t}; the knowledge base says the notice period must be the same for employer and employee.`,
      };
    },
  },
];

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** Ids of provisions that have a number check. */
export const NUMBER_CHECK_IDS = CHECKS.map((c) => c.id);

/**
 * The number checks that decide something for this clause of an employment contract. A check
 * runs only if its provision is in `usable` and its rule still states the figures it relies on.
 */
export function numberChecks(text: string, usable: SgProvision[], now: Date): NumberCheck[] {
  const parsed = parseClause(text);
  const out: NumberCheck[] = [];
  for (const check of CHECKS) {
    const provision = usable.find((p) => p.id === check.id);
    if (!provision || !check.relies_on.every((phrase) => provision.rule.includes(phrase))) continue;
    const r = check.run(parsed, now);
    if (r && r.quote.length >= 8) out.push({ ...r, quote: r.quote.slice(0, 400), provision });
  }
  return out;
}
