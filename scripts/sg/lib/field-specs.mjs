// What a quote must look like to count as evidence for each extracted field (prototype). Not production code.
//
// These rules check EVIDENCE, not compliance: a quote that passes them shows only that the document contains text
// stating the field. Whether a requirement is met is decided afterwards by the rules in kets.mjs and pipeline.mjs.
// The rules here are about wording (does the sentence talk about this field?) and about reading values from the
// verified quote; they add no Singapore legal requirement. Where a classification depends on the meaning of a legal
// term, it is listed in docs/sg/GAPS.md for lawyer review (e.g. what counts as a "fixed deduction").

const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, eighteen: 18, twenty: 20, "twenty-four": 24, thirty: 30, sixty: 60 };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NUM_WORD = Object.keys(WORD_NUM).sort((a, b) => b.length - a.length).join("|");

/** All durations in a text, e.g. "one (1) month's", "2 weeks", "24 months". Returns [{ n, unit, text, index }]. */
export function parseDurations(text) {
  const re = new RegExp(`\\b(?:(${NUM_WORD})\\s*(?:\\((\\d+)\\)\\s*)?|(\\d+)\\s*)(day|week|month|year)s?\\b`, "gi");
  const out = [];
  for (const m of String(text).matchAll(re)) {
    const word = m[1] ? WORD_NUM[m[1].toLowerCase()] : null;
    const paren = m[2] ? Number(m[2]) : null;
    if (word !== null && paren !== null && word !== paren) continue; // "one (2)": ambiguous, not read
    out.push({ n: word ?? Number(m[3]), unit: m[4].toLowerCase(), text: m[0].trim(), index: m.index });
  }
  return out;
}

/**
 * "equal" | "different" | "not_comparable". Days and weeks compare exactly, as do months and years. Across the two,
 * only calendar arithmetic is used: a month is 28 to 31 days and a year 365 or 366 days. If those ranges cannot
 * overlap the periods are certainly different (2 weeks vs 1 month); if they can (4 weeks vs 1 month), the answer
 * would need an assumption, so it is "not_comparable".
 */
export function compareDurations(a, b) {
  const exact = (d) => (d.unit === "day" ? { u: "d", v: d.n } : d.unit === "week" ? { u: "d", v: d.n * 7 } : d.unit === "month" ? { u: "m", v: d.n } : { u: "m", v: d.n * 12 });
  const x = exact(a), y = exact(b);
  if (x.u === y.u) return x.v === y.v ? "equal" : "different";
  const range = (d) => (d.unit === "day" ? [d.n, d.n] : d.unit === "week" ? [7 * d.n, 7 * d.n] : d.unit === "month" ? [28 * d.n, 31 * d.n] : [365 * d.n, 366 * d.n]);
  const [a0, a1] = range(a), [b0, b1] = range(b);
  return a1 < b0 || b1 < a0 ? "different" : "not_comparable";
}

export function parseDate(text) {
  const m = String(text).match(/\b(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\b/i);
  if (!m) return null;
  const mm = String(MONTHS.indexOf(m[2].toLowerCase()) + 1).padStart(2, "0");
  return `${m[3]}-${mm}-${String(m[1]).padStart(2, "0")}`;
}

// G6: "SGD 9,200" as well as "S$9,200" / "$9,200". Another currency code is not read.
const money = (text) => { const m = String(text).match(/(?:S?\$|\bSGD)\s?([\d,]+(?:\.\d{2})?)/); return m ? Number(m[1].replace(/,/g, "")) : null; };
const leaveDays = (text) => {
  const m = String(text).match(new RegExp(`\\b(\\d+|${NUM_WORD})\\s*(?:\\(\\d+\\)\\s*)?(?:working\\s+)?days?\\b`, "i"));
  if (!m) return null;
  return /^\d+$/.test(m[1]) ? Number(m[1]) : WORD_NUM[m[1].toLowerCase()];
};
// G7: the payment period stated next to an amount. Looked for after the amount (up to the end of its clause segment),
// then before it within the segment ("annual basic salary", "fixed monthly transport allowance"). null when not stated.
const PERIOD_WORDS = [["year", /\b(?:per (?:annum|year)|a year|each year|annual(?:ly)?|yearly)\b|\bp\.\s?a\.?(?![a-z])/i], ["month", /\b(?:per (?:calendar )?month|a month|each month|monthly)\b/i], ["week", /\b(?:per week|a week|weekly)\b/i], ["day", /\b(?:per (?:working )?day|a day|daily)\b/i], ["hour", /\b(?:per hour|an hour|hourly)\b/i]];
function periodAround(before, after) {
  const firstIn = (t) => PERIOD_WORDS.map(([p, re]) => { const m = t.match(re); return m ? { p, i: m.index } : null; }).filter(Boolean).sort((a, b) => a.i - b.i)[0]?.p ?? null;
  const lastIn = (t) => PERIOD_WORDS.map(([p, re]) => { const all = [...t.matchAll(new RegExp(re.source, "gi"))]; return all.length ? { p, i: all[all.length - 1].index } : null; }).filter(Boolean).sort((a, b) => b.i - a.i)[0]?.p ?? null;
  return firstIn(after) ?? lastIn(before);
}
const AMOUNT = /(?:S?\$|\bSGD)\s?([\d,]+(?:\.\d{2})?)/;
/** G7 basic salary: the amount; with a stated period other than a month, { amount, period } (a monthly or unstated period keeps the bare amount, as before). */
export function salaryValue(text) {
  const t = String(text);
  const m = t.match(AMOUNT);
  if (!m) return null;
  const amount = Number(m[1].replace(/,/g, ""));
  const end = m.index + m[0].length;
  const cut = /;|\.(?=\s+[A-Z]|\s*$)/; // a sentence end, not the dot inside "p.a."
  const period = periodAround(t.slice(0, m.index).split(cut).pop(), t.slice(end).split(cut)[0]);
  return period && period !== "month" ? { amount, period } : amount;
}
const ALLOWANCE_STOP = /^(?:a|an|the|and|also|receive|be|paid|with|plus|of|your|you|will|is|are|as|or|to|per|in|addition)$/i;
const ALLOWANCE_PERIOD_WORD = { monthly: "month", annual: "year", yearly: "year", weekly: "week", daily: "day" };
/**
 * G7 fixed allowances: every allowance with an amount in the text, in order, as { name, amount, period }; null if none.
 * "a fixed monthly transport allowance of S$300 and a fixed housing allowance of S$500" gives two entries; the period is
 * only the one stated for that allowance (null otherwise), and amounts are never added together.
 */
export function parseAllowances(text) {
  const t = String(text);
  const out = [];
  const seg = (s) => s.split(/[.;,]|\band\b/i);
  // "<name> allowance of S$300" and "S$300 (per month) as (a) <name> allowance".
  for (const m of t.matchAll(/((?:[A-Za-z-]+\s+){0,4})allowances?\s+(?:of|amounting to|at|is|will be)\s+(?:S?\$|\bSGD)\s?([\d,]+(?:\.\d{2})?)/gi)) {
    const words = m[1].trim().split(/\s+/).filter(Boolean);
    let k = words.length; while (k > 0 && !ALLOWANCE_STOP.test(words[k - 1])) k--;
    const own = words.slice(k);
    const adjPeriod = own.map((w) => ALLOWANCE_PERIOD_WORD[w.toLowerCase()]).find(Boolean) ?? null;
    const nameWords = own.filter((w) => !/^(?:fixed|monthly|annual|yearly|weekly|daily)$/i.test(w));
    const end = m.index + m[0].length;
    const period = adjPeriod ?? periodAround("", seg(t.slice(end))[0]);
    out.push({ name: [...nameWords, "allowance"].join(" ").toLowerCase(), amount: Number(m[2].replace(/,/g, "")), period, at: m.index });
  }
  for (const m of t.matchAll(/(?:S?\$|\bSGD)\s?([\d,]+(?:\.\d{2})?)\s+((?:per (?:month|annum|year|week|day)|a (?:month|year)|monthly)\s+)?(?:as (?:an? )?|for (?:an? )?)?((?:(?!and\b|or\b)[a-z-]+\s+){1,2})allowances?\b/gi)) {
    if (out.some((o) => Math.abs(o.at - m.index) < 60 && o.amount === Number(m[1].replace(/,/g, "")))) continue;
    const nameWords = m[3].trim().split(/\s+/).filter((w) => !ALLOWANCE_STOP.test(w) && !/^(?:fixed|monthly|annual|yearly|weekly|daily)$/i.test(w));
    if (!nameWords.length) continue;
    const pw = (m[2] ?? "") + " " + m[3];
    out.push({ name: [...nameWords, "allowance"].join(" ").toLowerCase(), amount: Number(m[1].replace(/,/g, "")), period: periodAround("", pw) ?? ALLOWANCE_PERIOD_WORD[m[3].trim().split(/\s+/)[0].toLowerCase()] ?? null, at: m.index });
  }
  return out.length ? out.sort((a, b) => a.at - b.at).map(({ at, ...x }) => x) : null;
}
/**
 * G8 fixed deductions: every deduction in the text as { description, amount, period }, in order. The amount is the one
 * stated for the deduction (amounts that follow "salary is/of" or "allowance of/is" are not deductions); the description
 * is what it is for ("for staff accommodation"); the period only when stated. A fixed deduction stated without an
 * amount gives one entry with amount null. Amounts are never added together.
 */
const DEDUCTION_FOR = /\bfor (?:the |your |a |an )?([a-z][a-z -]*?)(?=\s+(?:and|will|each|every|per|monthly|from|is|are|shall|of)\b|[,;.()]|$)/i;
export function parseDeductions(text) {
  const t = String(text);
  const cut = /;|\.(?=\s+[A-Z]|\s*$)/;
  const out = [];
  for (const m of t.matchAll(new RegExp(AMOUNT.source, "g"))) {
    const before = t.slice(0, m.index);
    if (/\b(?:salary|pay|wages?|allowances?)\s+(?:is|of|will be|amounting to)\s*$/i.test(before)) continue;
    const after = t.slice(m.index + m[0].length).split(cut)[0];
    // "for <what>" after the amount; else "<what> charge/fee/deduction of" before it, keeping only the words after the last
    // article or stop word (so a clause heading such as "Deductions" is not part of the description).
    const forMatch = after.match(DEDUCTION_FOR);
    let desc = forMatch ? forMatch[1] : null;
    if (!desc) {
      const m2 = before.split(cut).pop().match(/((?:[A-Za-z-]+\s+){0,5})(?:deduction|charge|fee|repayment)\s+of\s*$/i);
      const words = (m2?.[1] ?? "").trim().split(/\s+/).filter(Boolean);
      let k = words.length; while (k > 0 && !/^(?:a|an|the|your|of|for|and|deductions?)$/i.test(words[k - 1])) k--;
      desc = words.slice(k).filter((w) => !/^(?:fixed|monthly|annual|yearly|weekly|daily)$/i.test(w)).join(" ") || null;
    }
    out.push({ description: desc ? desc.trim().toLowerCase() : null, amount: Number(m[1].replace(/,/g, "")), period: periodAround(before.split(cut).pop(), after) });
  }
  if (out.length) return out;
  const d = t.match(DEDUCTION_FOR);
  return [{ description: d ? d[1].trim().toLowerCase() : null, amount: null, period: periodAround(t, "") }];
}
const firstDuration = (text) => { const d = parseDurations(text)[0]; return d ? { n: d.n, unit: d.unit, text: d.text } : null; };

/** Notice after confirmation: { employee, company } durations, or null if the two parties' periods cannot be told apart. */
function parseNotice(text) {
  const ds = parseDurations(text);
  if (ds.length === 1 && /\b(?:either party|both parties|each party|either side|both sides|each side)\b/i.test(text)) { const d = { n: ds[0].n, unit: ds[0].unit, text: ds[0].text }; return { employee: d, company: d }; }
  if (ds.length !== 2) return null;
  const resign = text.search(/\bresign/i), terminate = text.search(/\b(?:terminate|dismiss)/i);
  if (resign < 0 || terminate < 0) return null;
  const [first, second] = ds.map((d) => ({ n: d.n, unit: d.unit, text: d.text }));
  return resign < terminate ? { employee: first, company: second } : { employee: second, company: first };
}

const LEAVE_REFERENCE = /\b(?:polic(?:y|ies)|handbook|in accordance with|as per|subject to|prevailing)\b/i;

// Negative statements (G1). A quote that matches one of a field's `negative` patterns says the item is absent or
// excluded ("No rest day is provided", "Monthly deductions: none."). It is in the document and about the field, but it
// is never evidence that the item is provided. These are wording checks only; no legal consequence is attached here.
/** The negation is limited to a period or condition ("during probation"): it says nothing about the rest of the time. */
const NEGATION_QUALIFIER = /\b(?:during|until|before|for the first|while|in the first|prior to)\b/i;
/** The negation has an exception ("no deductions other than ..."): it is not read either way (rejected, needs_fact). */
const NEGATION_EXCEPTION = /\b(?:other than|except|excepting|save for|apart from|unless|besides|but for)\b/i;

// Context rules (G2). Some fields can only be read from the right clause: notice during probation is not the notice
// after confirmation, and the date a bonus or a claim is paid is not the salary pay date. The check looks at the
// quote's own clause part, then the sentence, then the paragraph (with a lead-in ending in ":"), and the nearest
// marker before the quote decides. These are wording rules only; they decide which clause a quote comes from.
const CONFIRMATION = /\b(?:after|upon|on|following) (?:the |your )?(?:successful )?(?:completion of |end of )?(?:the |your )?probation(?:ary)?(?: period)?\b|\bconfirm(?:ed|ation)\b|\bconfirmed in (?:your |the )?(?:employment|position|appointment)\b/gi;
const PROBATION = /\bprobation(?:ary)?\b/gi;
const SALARY = /\b(?:salar(?:y|ies)|wages?|remuneration|monthly pay)\b/gi;
const OTHER_PAYMENT = /\b(?:bonus(?:es)?|reimburse(?:d|ment|ments)?|expenses?|claims?|commissions?|incentives?)\b/gi;
const matchesOf = (re, text) => [...text.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
/** Markers in a text: { right: [positions], wrong: [positions] }; a "probation" inside "after probation" is not wrong. */
const NOTICE_MARKERS = (text) => {
  const conf = matchesOf(CONFIRMATION, text);
  const prob = matchesOf(PROBATION, text).filter((p) => !conf.some((c) => p.start >= c.start && p.end <= c.end));
  return { right: conf.map((c) => c.start), wrong: prob.map((p) => p.start) };
};
const PAY_MARKERS = (text) => ({ right: matchesOf(SALARY, text).map((m) => m.start), wrong: matchesOf(OTHER_PAYMENT, text).map((m) => m.start) });

/**
 * Field rules. must: every pattern must match the quote. mustNot: none may match (reason given).
 * min: minimum quote length in characters (default 10). parse: reads the value from the verified quote only.
 * context: which clause the quote must come from (G2), checked on the surrounding clause part, sentence and paragraph.
 * negative: patterns for a statement that the item is absent or excluded (state "negated", never evidence of the item).
 * leave: a quote that names the leave but states no number of days and refers to a policy is "reference_only".
 * examples: one passing and one failing quote, used by the regression tests (R18).
 */
export const FIELD_SPECS = {
  employer_name: { label: "the employer's name", must: [/\b(?:Employer:|Pte\.?|Ltd\.?|LLP|Limited|Inc\.?|Corporation|Corp\.)/], examples: { pass: "Employer: Harbourline Analytics Pte. Ltd. (fictional)", fail: "the Company" } },
  employee_name: { label: "the employee's name", must: [/\b(?:Employee:|Mr|Ms|Mrs|Mdm|Dr)\b|[A-Z][a-z]+ [A-Z][a-z]+/], examples: { pass: "Employee: Mr Daniel Koh Wei Jie (fictional)", fail: "you, the employee" } },
  employee_title: { label: "the employee's title", must: [/\b(?:Mr|Ms|Mrs|Mdm|Dr)\b/], examples: { pass: "Employee: Mr", fail: "Employee: Daniel" } },
  job_title_duties: { label: "the job title and duties", must: [/\b(?:appointed|position|job title|role|duties|responsib)/i], examples: { pass: "You are appointed as Senior Operations Manager.", fail: "You report to the Chief Operating Officer." } },
  start_date: { label: "the start date", must: [/\b(?:start|commenc|begin|join)/i, /\b\d{1,2} [A-Z][a-z]+ \d{4}\b/], parse: parseDate,
    // Vague terms (M2): the start date is mentioned but not specified. Used only where the clause part states no date.
    vague: [/\b(?:start|commenc|begin|join)\w*\b[^.;]*\b(?:to be|will be|as) (?:mutually )?(?:confirmed|agreed|determined|advised|notified|decided)\b/i, /\b(?:start|commencement|joining) date\b[^.;]*\b(?:TBC|TBA|TBD|to be (?:confirmed|agreed|determined|advised))\b/i, /\b(?:start|commenc|begin|join)\w*\b[^.;]*\b(?:TBC|TBA|TBD)\b/], examples: { pass: "Your employment starts on 1 December 2026.", fail: "Date: 20 November 2026" } },
  fixed_term_end: { label: "the end date or duration of a fixed-term contract", must: [/\b(?:fixed[- ]term|ends on|end date|expire|until|for a period of)/i], examples: { pass: "This fixed-term contract ends on 30 November 2027.", fail: "Your employment starts on 1 December 2026." } },
  daily_hours: { label: "the daily working hours", must: [/\b\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?\s*(?:to|-|until)\s*\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)|\b\d+(?:\.\d+)? hours (?:a|per) day\b|\b(?:[01]?\d|2[0-3]):[0-5]\d\s*(?:to|-|until|and)\s*(?:[01]?\d|2[0-3]):[0-5]\d\b|\bbetween\s+\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?\s+and\s+\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)/i],
    // G6: "09:00 to 18:00" (24-hour, with a colon) and "between 9 am and 6 pm" are read as daily hours. A quote shorter than
    // the minimum is accepted only if it is a complete am/pm time range ("9am-6pm") in a clause part about working hours. A time range introduced by
    // "overtime" in the clause part the quote sits in is not the normal daily working hours.
    // Vague terms (W5, W9): the hours are mentioned but not specified. Used only where the clause part states no time range.
    // A clause about overtime is not a statement of the normal hours ("Overtime may be required at times as determined").
    vagueExclude: /\bovertime\b/i,
    vague: [/\b(?:normal|usual|standard|regular|ordinary) (?:office|business) hours\b/i, /\b(?:times?|hours?|schedule)\b[^.;]*\b(?:to be|as|will be) (?:mutually )?(?:agreed|determined|confirmed|advised|notified|decided|assigned)\b/i, /\bflexible (?:working )?hours\b/i],
    shortContext: /\b(?:working hours|work(?:ing)? time|hours of work|office hours|you will work|normal hours)\b/i,
    shortOk: /^\s*\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm)\s*(?:-|–|to)\s*\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm)\s*$/i,
    partMustNot: [[/\bovertime\b[^.;]*?\b\d{1,2}(?:[.:]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?\s*(?:to|-|until|and)\s*\d/i, "is about overtime hours, not the normal daily working hours"]], examples: { pass: "9.00 am to 6.00 pm", fail: "Monday to Friday" } },
  days_per_week: { label: "the number of working days per week", must: [/\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s*(?:to|-)\s*(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b|\b\d(?:\.\d)? (?:working )?days (?:a|per) week\b|\b(?:five|six|5|6)[- ]day (?:work )?week\b/i], examples: { pass: "Monday to Friday", fail: "9.00 am to 6.00 pm" } },
  // G6: "rest days", "off-days", "days off" (plural) are read as the rest day; every negative and conditional pattern
  // covers the same wordings, so a plural negative is never read as positive.
  rest_day: { label: "the rest day", must: [/\b(?:rest[- ]days?|off[- ]?days?|days? off)\b/i], negative: [/\bno (?:weekly )?(?:rest[- ]days?|off[- ]?days?|days? off)\b(?!\s+(?:pay|work|allowance|rate))/i, /\bnot (?:be )?(?:entitled to|given|provided with|granted) (?:a |any )?(?:weekly )?(?:rest[- ]days?|off[- ]?days?|days? off)\b/i, /\b(?:rest[- ]days?|off[- ]?days?|days? off)\b[^.]*\b(?:is|are) not (?:provided|given|granted|applicable|available)\b/i,
    // G6 negation coverage: "Rest day: none." and "You will not have a rest day."
    /\b(?:rest[- ]days?|off[- ]?days?|days? off)\s*[:–—-]\s*(?:none|nil|not applicable|n\/a)\b/i, /\b(?:not|never) (?:have|get|receive|be (?:entitled to|given|provided with|granted|allowed)) (?:a |any )?(?:weekly )?(?:rest[- ]days?|off[- ]?days?|days? off)\b/i],
    // A rest day stated only on a condition ("If a rest day is granted, it will be Sunday."): not evidence that one is
    // provided, and not a statement that there is none (G6).
    conditional: [/\b(?:if|in the event that|should|where)\b[^.;]*\b(?:rest[- ]days?|off[- ]?days?|days? off)\b[^.;]*\b(?:is|are) (?:granted|given|provided|allowed|approved|available)\b/i],
    examples: { negated: "No rest day is provided.", pass: "Your rest day is Sunday.", fail: "Monday to Friday" } },
  place_of_work: { label: "the place of work", must: [/\b(?:place of work|workplace|work location|based at|located at|office at)\b/i], examples: { pass: "Your place of work is our office at Anson Road, Singapore.", fail: "Harbourline Analytics Pte. Ltd., Singapore" } },
  salary_period: { label: "the salary period", must: [/\b(?:salary period|pay period)\b/i], examples: { pass: "The salary period is the calendar month.", fail: "Salary will be paid by the 10th of the following month." } },
  basic_salary: { label: "the basic salary", must: [/\b(?:basic (?:monthly )?(?:salary|pay)|base salary)\b/i, /(?:\$|\bSGD)\s?[\d,]+/], parse: salaryValue, examples: { pass: "Your basic salary is S$9,200 per month", fail: "a fixed monthly transport allowance of S$300" } },
  fixed_allowances: { label: "a fixed allowance", must: [/\ballowance\b/i, /\$\s?[\d,]+/], parse: parseAllowances, collect: true, negative: [/\bno (?:\w+ )?allowances?\b/i, /\ballowances?\s*:\s*(?:none|nil|not applicable)\b/i, /\bnot (?:be )?entitled to (?:any )?(?:\w+ )?allowances?\b/i], examples: { negated: "You are not entitled to any housing allowance.", pass: "a fixed monthly transport allowance of S$300", fail: "Your basic salary is S$9,200 per month" } },
  fixed_deductions: {
    label: "a fixed deduction",
    must: [/\bdeduct/i, /\b(?:fixed|each month|every month|per month|monthly)\b/i],
    parse: parseDeductions, collect: true, collectFromClause: true, // G8: each deduction read and listed (see parseDeductions)
    mustNot: [[/\b(?:loss|damage)\b/i, "describes a deduction for loss or damage, which is made only when an event occurs, not a fixed deduction"], [/\bmay deduct\b/i, "describes a deduction the Company may make, not a fixed deduction"], [/\bCPF\b/, "describes the CPF contribution, assessed separately"]],
    negative: [/\bno (?:fixed |monthly )?deductions?\b/i, /\bdeductions?\s*:\s*(?:none|nil|not applicable)\b/i, /\bno (?:amount|sum)s? (?:will|shall) be deducted\b/i],
    examples: { negated: "Monthly deductions: none.", pass: "A fixed deduction of S$200 for accommodation will be made each month.", fail: "The Company may deduct from your salary any loss or damage to Company property caused by you." },
  },
  pay_day: { label: "the pay date", must: [/\b(?:paid|payment|pay ?day)\b/i], context: { markers: PAY_MARKERS, wrong: "is about the payment of a bonus, claim, reimbursement or commission, not the salary pay date", ambiguous: "the clause names both salary and another payment, so the salary pay date cannot be told apart", none: "the clause does not say it is about salary or wages", requireRight: true }, parse: (t) => { const m = t.match(/\bby the (\d{1,2})(?:st|nd|rd|th) (?:day )?of the following month\b/i); return m ? Number(m[1]) : null; }, examples: { pass: "Salary will be paid by the 10th of the following month.", fail: "The salary period is the calendar month." } },
  payslip: { label: "payslips", must: [/\bpay ?slips?\b/i], parse: (t) => ({ itemised: /\bitemi[sz]ed\b/i.test(t) }), negative: [/\bno pay ?slips?\b/i, /\bpay ?slips? (?:will|shall) not be (?:issued|provided|given)\b/i], examples: { negated: "No payslips will be issued.", pass: "You will receive an itemised payslip each month.", fail: "Salary will be paid by the 10th of the following month." } },
  overtime_excluded: { label: "the exclusion from overtime pay", must: [/\bovertime\b/i, /\b(?:not entitled|no overtime|not eligible|excluded|not be paid)\b/i], examples: { pass: "As a managerial employee, you are not entitled to overtime pay.", fail: "Overtime is paid at 1.5 times the hourly basic rate." } },
  other_salary_components: { label: "other salary components (bonus, incentive)", must: [/\b(?:bonus|incentive|commission|annual wage supplement|AWS|variable pay)\b/i], examples: { pass: "You may be eligible for a discretionary annual performance bonus.", fail: "Your basic salary is S$9,200 per month" } },
  sign_on_bonus: { label: "the sign-on bonus", must: [/\b(?:sign-?on|joining) bonus\b/i], parse: (t) => { const a = money(t); const m = t.match(/your (\w+ \d{4}) salary/); return a === null ? null : { amount: a, month: m ? m[1] : null }; }, examples: { pass: "one-time sign-on bonus of S$5,000, paid together with your December 2026 salary", fail: "a discretionary annual performance bonus" } },
  employer_cpf_rate: { label: "the employer CPF rate", must: [/\bCPF\b/, /\d+(?:\.\d+)?%/], parse: (t) => { const m = t.match(/(\d+(?:\.\d+)?)%/); return m ? Number(m[1]) : null; }, examples: { pass: "The Company will contribute employer CPF at 17% of your wages", fail: "your employee contribution will be deducted from your salary at the prevailing rates" } },
  employee_cpf_deducted: { label: "the deduction of the employee's CPF share", must: [/\b(?:CPF|contribution)\b/i, /\bdeduct/i], examples: { pass: "your employee contribution will be deducted from your salary at the prevailing rates", fail: "The Company will contribute employer CPF at 17% of your wages" } },
  annual_leave: { label: "annual leave", must: [/\bannual leave\b/i], leave: true, parse: leaveDays,
    // G5: wording that does not establish the entitlement. Checked on the quote and on the clause part it sits in.
    // Discretionary or uncertain: the number of days is not fixed ("at the Company's discretion", "up to 14 days",
    // "to be confirmed"). Another subject: a clause about carrying forward, encashing or forfeiting leave; its days are
    // not the entitlement, and it is read as stating the entitlement only where a segment of its own does.
    uncertain: [/\bdiscretion(?:ary)?\b/i, /\bup to\s+(?:\d+|\w+ \(\d+\))/i, /\b(?:a )?maximum of\b/i, /\bnot (?:more than|exceeding)\s+(?:\d+|\w+ \(\d+\))/i, /\bto be (?:confirmed|determined|agreed|advised|decided)\b/i, /\bmay be granted\b/i, /\bas (?:may be )?(?:approved|determined|decided) by\b/i],
    otherSubject: /\b(?:carr(?:y|ied|ies|ying) (?:forward|over)|encash\w*|forfeit\w*|in lieu of (?:unused|untaken|outstanding) (?:annual )?leave)\b/i, negative: [/\bnot (?:be )?entitled to (?:any )?(?:paid )?annual leave\b/i, /\bno (?:paid )?annual leave\b/i, /\bannual leave\s*:\s*(?:none|nil)\b/i], examples: { negated: "You are not entitled to paid annual leave.", pass: "You are entitled to 14 days of paid annual leave per calendar year.", fail: "Medical leave is granted in accordance with the Company's policy." } },
  outpatient_sick_leave: { label: "outpatient sick leave", must: [/\b(?:sick|medical|outpatient) leave\b/i], mustNot: [[/^\s*hospitali[sz]ation leave/i, "is about hospitalisation leave"]], leave: true, parse: leaveDays, negative: [/\bnot (?:be )?entitled to (?:any )?(?:paid )?(?:outpatient )?(?:sick|medical) leave\b/i, /\bno (?:paid )?(?:outpatient )?(?:sick|medical) leave\b/i], examples: { negated: "You are not entitled to paid sick leave.", pass: "Outpatient sick leave: 14 days a year after 3 months' service.", fail: "You are entitled to 14 days of paid annual leave per calendar year." } },
  hospitalisation_leave: { label: "hospitalisation leave", must: [/\bhospitali[sz]ation\b/i], leave: true, parse: leaveDays, negative: [/\bnot (?:be )?entitled to (?:any )?(?:paid )?hospitali[sz]ation leave\b/i, /\bno (?:paid )?hospitali[sz]ation leave\b/i], examples: { negated: "No hospitalisation leave is provided.", pass: "Hospitalisation leave: up to 60 days a year, inclusive of outpatient sick leave.", fail: "You are entitled to 14 days of paid annual leave per calendar year." } },
  medical_benefits: { label: "medical benefits", must: [/\b(?:medical|insurance|dental|health)\b/i], mustNot: [[/\b(?:medical|sick|hospitali[sz]ation) leave\b/i, "is about leave, not medical benefits"]], negative: [/\bno (?:group )?(?:medical|insurance|dental|health)(?: \w+)? (?:benefits?|cover(?:age)?|insurance)\b/i, /\bnot (?:be )?(?:covered by|eligible for|entitled to) (?:any )?(?:the Company's )?(?:group )?(?:medical|insurance|dental|health)\b/i,
    // G6 negation coverage: "Medical benefits: none.", "You will not receive any medical benefits.", "... are not provided."
    /\b(?:medical|insurance|dental|health)(?:\s+\w+)?(?:\s+(?:benefits?|cover(?:age)?|insurance))?\s*[:–—-]\s*(?:none|nil|not applicable|n\/a)\b/i,
    /\bnot (?:receive|have|get|be (?:provided with|given|offered)) (?:any )?(?:group )?(?:medical|insurance|dental|health)\b/i,
    /\b(?:medical|insurance|dental|health)(?: \w+)? (?:benefits?|cover(?:age)?|insurance) (?:is|are) not (?:provided|given|applicable|available|offered)\b/i], examples: { negated: "No medical benefits are provided.", pass: "You are covered by the Company's group insurance and medical benefits.", fail: "Medical leave is granted in accordance with the Company's policy." } },
  probation: { label: "the probation period", must: [/\bprobation/i], parse: firstDuration, negative: [/\bno probation(?:ary)?(?: period)?\b/i, /\bnot (?:be )?subject to (?:any |a )?probation/i,
    // G6 negation coverage: "Probation: not applicable.", "You will not serve a probation period.", "... does not apply."
    /\bprobation(?:ary)?(?: period)?\s*[:–—-]\s*(?:none|nil|not applicable|n\/a)\b/i,
    /\bnot (?:serve|undergo|be required to (?:serve|undergo)|be placed on|be on) (?:a |any )?probation/i,
    /\bprobation(?:ary)?(?: period)? (?:is|does) not appl(?:y|icable)\b/i], examples: { negated: "There is no probation period.", pass: "Your probation period is three (3) months.", fail: "After confirmation, you may resign by giving one (1) month's written notice" } },
  notice_after_confirmation: { label: "the notice period after confirmation", must: [/\bnotice\b/i],
    // G4: a general reference to legislation in place of a notice period ("notice ... as provided in the Employment
    // Act"). Used only when no notice period can be read from the clause; a clause that states a period and also
    // mentions the Act is read as stating the period.
    lawReference: [/\b(?:as (?:provided|prescribed|set out|required|stipulated|specified|laid down)(?: for)?|in accordance with|according to|pursuant to|under|as per|governed by)\b[^.;]*\b(?:Employment Act|the Act|statut\w*|legislation|law|regulations?)\b/i, /\bstatutory (?:minimum )?notice\b/i], context: { markers: NOTICE_MARKERS, wrong: "is about the probation period, not the notice after confirmation", ambiguous: "the clause covers both the probation period and the period after confirmation, so it cannot be told which the notice applies to", none: null, requireRight: false }, parse: parseNotice, negative: [/\bno notice (?:period )?(?:is |shall be |will be )?(?:required|payable|needed|given)\b/i], examples: { negated: "After confirmation, no notice is required from either party.", pass: "After confirmation, you may resign by giving one (1) month's written notice, and the Company may terminate your employment by giving two (2) weeks' notice or salary in lieu.", fail: "Your probation period is three (3) months." } },
  deduction_clause: { label: "a deduction clause", must: [/\bdeduct/i], examples: { pass: "The Company may deduct from your salary any loss or damage to Company property caused by you.", fail: "Salary will be paid by the 10th of the following month." } },
  nric_clause: { label: "collection of the NRIC", must: [/\b(?:NRIC|identity card|FIN)\b/], examples: { pass: "You consent to the Company collecting a copy of your NRIC.", fail: "You consent to the Company collecting your personal data." } },
  retention_clause: { label: "retention of personal data", must: [/\b(?:retain|retaining|retention|keep|keeping)\b/i], examples: { pass: "retaining it, together with your other personal data, indefinitely.", fail: "You consent to the Company collecting a copy of your NRIC." } },
  any_purpose: { label: "use of personal data for any purpose", must: [/\bany purpose\b/i], examples: { pass: "for any purpose", fail: "for payroll purposes" } },
  non_compete: { label: "a post-employment restraint", must: [/\b(?:compet|restrain|restraint|solicit|shall not work)/i], parse: (t) => { const d = parseDurations(t).find((x) => x.unit === "month" || x.unit === "year"); return d ? { months: d.unit === "year" ? d.n * 12 : d.n, worldwide: /\b(?:anywhere in the world|worldwide|globally)\b/i.test(t) } : null; }, examples: { pass: "For 24 months after your employment ends, you shall not work for or provide services to any business that competes with the Company anywhere in the world.", fail: "Your probation period is three (3) months." } },
  letter_date: { label: "the date of the letter", must: [/\b(?:Date|Dated)\b/i, /\b\d{1,2} [A-Z][a-z]+ \d{4}\b/], parse: parseDate, examples: { pass: "Date: 20 November 2026", fail: "Your employment starts on 1 December 2026." } },
};

// Decisive fields (G3): their value drives a check, so the whole document is scanned for other clauses stating the
// same field. A candidate must pass the same field rules as a quote (wording, context, not a negative statement) and
// have a readable value; `require` / `exclude` keep it to the same employment context (an annual-leave entitlement
// is not compared with a carry-forward limit; a salary on joining is not compared with a later revision). Values are
// compared with `same`: equal values from several clauses are not a conflict. Wording rules only.
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const LEAVE_OTHER_CONTEXT = /\b(?:carr(?:y|ied|ies) (?:forward|over)|encash\w*|forfeit\w*|additional|increments?|for each (?:completed )?years? of service|maximum of)\b/i;
export const DECISIVE = {
  notice_after_confirmation: { same: (a, b) => compareDurations(a.employee, b.employee) === "equal" && compareDurations(a.company, b.company) === "equal" },
  pay_day: { same: sameJson },
  annual_leave: { same: sameJson, exclude: LEAVE_OTHER_CONTEXT },
  outpatient_sick_leave: { same: sameJson, exclude: LEAVE_OTHER_CONTEXT },
  hospitalisation_leave: { same: sameJson, exclude: LEAVE_OTHER_CONTEXT },
  basic_salary: { same: sameJson, exclude: /\b(?:revis\w*|increase\w*|increments?|review\w*|adjust\w*|with effect|after confirmation)\b/i },
  start_date: { same: sameJson, require: /\b(?:employment|appointment|you (?:will )?(?:start|commence|join|begin))\b/i },
  probation: { same: (a, b) => compareDurations(a, b) === "equal", require: /\bperiod\b/i, exclude: /\b(?:notice|terminat\w*|extend\w*|extension)\b/i },
};

// Positive against negative statements (Fix A). For fields with negative patterns the whole contract is read for
// clauses that state the item and clauses that state there is none. Only statements about the same item and the same
// employment context are compared: a housing allowance is not a transport allowance, dental cover is not medical
// cover, and a carry-forward or encashment clause is not the leave entitlement. Wording rules only.
const itemWords = (re) => (text) => new Set([...String(text).matchAll(re)].map((m) => m[1].toLowerCase()));
const ALLOWANCE_TYPE = itemWords(/\b(?!fixed\b|monthly\b|any\b|an?\b|the\b|no\b|other\b|all\b|following\b)([a-z]+)(?:\s+and\s+[a-z]+)?\s+allowances?\b/gi);
const COVER_TYPE = itemWords(/\b(medical|dental|insurance|health|hospitali[sz]ation)\b/gi);
export const STATEMENT_SCOPE = {
  fixed_allowances: { kinds: ALLOWANCE_TYPE },
  medical_benefits: { kinds: COVER_TYPE },
  annual_leave: { exclude: LEAVE_OTHER_CONTEXT },
  outpatient_sick_leave: { exclude: LEAVE_OTHER_CONTEXT },
  hospitalisation_leave: { exclude: LEAVE_OTHER_CONTEXT },
};
/** Same item: true unless both statements name a kind (housing, transport; dental, medical) and the kinds differ. */
export function sameItem(name, a, b) {
  const kinds = STATEMENT_SCOPE[name]?.kinds;
  if (!kinds) return true;
  const ka = kinds(a), kb = kinds(b);
  if (!ka.size || !kb.size) return true;
  return [...ka].some((k) => kb.has(k));
}

export const DEFAULT_MIN_QUOTE = 10;
export { LEAVE_REFERENCE, NEGATION_QUALIFIER, NEGATION_EXCEPTION };
