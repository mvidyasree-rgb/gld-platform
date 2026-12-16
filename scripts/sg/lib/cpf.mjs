// Deterministic CPF calculator for the Singapore prototype. Not production code.
//
// Every rule used here comes from the knowledge packs (cpf_payroll.json provisions and
// cpf_rate_tables.json, parsed from CPF Board PDFs). Money is handled in cents and rates in basis
// points, so rounding is exact. The calculator never returns a partial figure: it returns either
// { status: "ok", ... } or a refusal with status "missing_facts", "unsupported" or "invalid_input".

export const CPF_STATUS = Object.freeze({ OK: "ok", NOT_APPLICABLE: "not_applicable", MISSING: "missing_facts", UNSUPPORTED: "unsupported", INVALID: "invalid_input" });
const AW_ANNUAL_LIMIT = 102_000; // cpf-aw-ceiling
const AGE_THRESHOLDS = [55, 60, 65, 70];
const FULL_BANDS = ["55_and_below", "above_55_to_60", "above_60_to_65", "above_65_to_70", "above_70"];
const GG_BANDS = ["55_and_below", "above_55_to_60", "above_60_to_65", "above_65", "above_65"];

export const PROVISIONS = {
  eligibility: "cpf_payroll/cpf-who-must-contribute",
  ageBand: "cpf_payroll/cpf-age-band-change",
  prYear: "cpf_payroll/cpf-pr-year-determination",
  graduated: "cpf_payroll/cpf-pr-graduated-rates",
  rates2026: "cpf_payroll/cpf-rates-2026-citizens",
  rates2027: "cpf_payroll/cpf-rates-2027",
  lowWage: "cpf_payroll/cpf-low-wage-bands",
  owCeiling: "cpf_payroll/cpf-ow-ceiling-2026",
  awCeiling: "cpf_payroll/cpf-aw-ceiling",
  awMethod: "cpf_payroll/cpf-aw-ceiling-method",
  owAw: "cpf_payroll/cpf-ow-aw-definitions",
  rounding: "cpf_payroll/cpf-rounding",
};

// ---------------------------------------------------------------- dates
const parseDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? ""); if (!m) return null; const d = { y: +m[1], m: +m[2], d: +m[3] }; return d.m >= 1 && d.m <= 12 && d.d >= 1 && d.d <= 31 ? d : null; };
const parseMonth = (s) => { const m = /^(\d{4})-(\d{2})$/.exec(s ?? ""); return m && +m[2] >= 1 && +m[2] <= 12 ? { y: +m[1], m: +m[2] } : null; };
const idx = (y, m) => y * 12 + (m - 1);
const fmt = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

/** Age band for a wage month: a new band applies from the first day of the month after the 55th/60th/65th/70th birthday. */
export function ageBandIndex(dob, wageMonth) {
  const b = parseDate(dob), w = parseMonth(wageMonth);
  if (!b || !w) return null;
  return AGE_THRESHOLDS.filter((t) => idx(w.y, w.m) >= idx(b.y + t, b.m) + 1).length;
}

/** PR year for a wage month: year 2 from the first day of the month after the 1st anniversary, year 3 after the 2nd. */
export function prYear(prSince, wageMonth) {
  const p = parseDate(prSince), w = parseMonth(wageMonth);
  if (!p || !w) return null;
  const wi = idx(w.y, w.m);
  if (wi < idx(p.y, p.m)) return 0; // not yet a PR
  if (wi < idx(p.y + 1, p.m) + 1) return 1;
  if (wi < idx(p.y + 2, p.m) + 1) return 2;
  return 3;
}

function schemeFor(facts, wageMonth) {
  if (facts.residency === "citizen") return { scheme: "full", prYear: null, assumption: null };
  const y = prYear(facts.pr_since, wageMonth);
  if (y === 0) return { error: `Employee was not yet a PR in ${wageMonth} (PR since ${facts.pr_since}).` };
  if (y >= 3) return { scheme: "full", prYear: y, assumption: null };
  const joint = facts.pr_joint_application; // "FG" | "FF" | "GG" | null (unknown)
  if (joint === "FF") return { scheme: "full", prYear: y, assumption: null };
  if (joint === "FG") return { scheme: `fg_year${y}`, prYear: y, assumption: null };
  return { scheme: `gg_year${y}`, prYear: y, assumption: joint === "GG" ? null : "Graduated G/G rates used because they apply by default; confirm no joint F/G or F/F application has been approved by CPF Board." };
}

function rateRow(tables, year, scheme, bandIdx) {
  const y = tables.years.find((t) => t.year === year);
  if (!y) return { error: `No CPF rate table for ${year} in the knowledge base (stored: ${tables.years.map((t) => t.year).join(", ")}).` };
  const t = y.tables.find((t) => t.scheme === scheme);
  if (!t) return { error: `No ${scheme} table for ${year}.` };
  const band = (scheme.startsWith("gg_") ? GG_BANDS : FULL_BANDS)[bandIdx];
  const row = t.bands.find((b) => b.band === band);
  if (!row) return { error: `No row for band ${band} in ${scheme} ${year}.` };
  return { row, band, owCeiling: t.ow_ceiling, table: t.table, source: y.source_url, year };
}

// ---------------------------------------------------------------- money
const cents = (dollars) => Math.round(dollars * 100);
const ROUND_UNIT = 1_000_000; // cents x basis points per dollar
const nearestDollar = (x) => Math.floor((x + ROUND_UNIT / 2) / ROUND_UNIT); // 50 cents and above round up
const floorDollar = (x) => Math.floor(x / ROUND_UNIT);

/**
 * Contribution for one month. components: [{ cents, rate }] where rate is a rate row; twCents is the
 * month's total wages paid. Rounding is applied once, to the summed OW and AW contributions (CPF PDF, step 4).
 */
function monthContribution(components, twCents, monthRate) {
  if (twCents <= 5_000) return { total: 0, employee: 0, employer: 0, band: "$50 or less" };
  if (twCents <= 75_000) {
    const r = monthRate.row;
    if (components.some((c) => c.rate !== monthRate)) return { error: "An AW shortfall from an earlier month falls in a month with total wages of $750 or less; this combination is not covered by the stored rules." };
    if (twCents <= 50_000) { const total = nearestDollar(twCents * r.tw_50_to_500.employer_bp_of_tw); return { total, employee: 0, employer: total, band: "above $50 to $500" }; }
    const phase = (twCents - 50_000) * r.tw_500_to_750.phase_in_factor_bp;
    const total = nearestDollar(twCents * r.tw_500_to_750.employer_bp_of_tw + phase);
    const employee = floorDollar(phase);
    return { total, employee, employer: total - employee, band: "above $500 to $750" };
  }
  let xt = 0, xe = 0;
  for (const c of components) { xt += c.cents * c.rate.row.tw_above_750.total_bp; xe += c.cents * c.rate.row.tw_above_750.employee_bp; }
  const total = nearestDollar(xt), employee = floorDollar(xe);
  return { total, employee, employer: total - employee, band: "above $750" };
}

// ---------------------------------------------------------------- validation
function validate(facts, payroll) {
  const missing = [], invalid = [];
  if (!facts) return { missing: ["facts"], invalid };
  if (!facts.residency) missing.push("residency (citizen, PR or foreigner)");
  else if (!["citizen", "PR", "foreigner"].includes(facts.residency)) invalid.push(`residency "${facts.residency}" is not one of citizen, PR, foreigner`);
  if (facts.residency !== "foreigner") {
    if (!facts.date_of_birth) missing.push("date of birth"); else if (!parseDate(facts.date_of_birth)) invalid.push(`date of birth "${facts.date_of_birth}" is not YYYY-MM-DD`);
    if (facts.residency === "PR") { if (!facts.pr_since) missing.push("date the employee became a PR"); else if (!parseDate(facts.pr_since)) invalid.push(`PR date "${facts.pr_since}" is not YYYY-MM-DD`); }
  }
  if (!facts.employment_start) missing.push("employment start date"); else if (!parseDate(facts.employment_start)) invalid.push(`start date "${facts.employment_start}" is not YYYY-MM-DD`);
  if (facts.employment_end && !parseDate(facts.employment_end)) invalid.push(`end date "${facts.employment_end}" is not YYYY-MM-DD`);
  if (!Array.isArray(payroll) || payroll.length === 0) missing.push("wages for at least one month");
  for (const p of payroll ?? []) {
    if (!parseMonth(p.month)) { invalid.push(`payroll month "${p.month}" is not YYYY-MM`); continue; }
    if (p.ow === undefined || p.ow === null) missing.push(`Ordinary Wages for ${p.month}`);
    else if (!Number.isFinite(p.ow) || p.ow < 0) invalid.push(`Ordinary Wages for ${p.month} must be a non-negative number`);
    for (const a of p.aw ?? []) if (!Number.isFinite(a.amount) || a.amount < 0) invalid.push(`Additional Wage "${a.label ?? "?"}" in ${p.month} must be a non-negative number`);
  }
  return { missing, invalid };
}

/**
 * CPF for a sequence of wage months with one employer.
 * facts: { residency, date_of_birth, pr_since, pr_joint_application, employment_start, employment_end }
 * payroll: [{ month: "YYYY-MM", ow, aw: [{ amount, label }] }] — every employed month of each calendar year
 *   covered, from the later of January or the start month, up to the last month listed (the AW ceiling
 *   needs this employer's year-to-date OW).
 * options.estimatedMonthlyOw: optional override for the OW estimate of remaining months.
 */
export function computeCpf(kb, facts, payroll, options = {}) {
  const tables = kb.rateTables;
  const { missing, invalid } = validate(facts, payroll);
  if (invalid.length) return { status: CPF_STATUS.INVALID, problems: invalid };
  if (missing.length) return { status: CPF_STATUS.MISSING, missing };
  if (facts.residency === "foreigner") return { status: CPF_STATUS.NOT_APPLICABLE, reason: "CPF applies only to Singapore Citizens and PRs.", provisions: [PROVISIONS.eligibility, "cpf_payroll/cpf-foreigners-excluded"] };

  const start = parseDate(facts.employment_start), end = facts.employment_end ? parseDate(facts.employment_end) : null;
  const startIdx = idx(start.y, start.m), endIdx = end ? idx(end.y, end.m) : null;
  const rows = [...payroll].sort((a, b) => a.month.localeCompare(b.month));
  const byIdx = new Map(rows.map((r) => { const m = parseMonth(r.month); return [idx(m.y, m.m), r]; }));
  if (byIdx.size !== rows.length) return { status: CPF_STATUS.INVALID, problems: ["a payroll month is listed twice"] };
  const firstIdx = idx(parseMonth(rows[0].month).y, parseMonth(rows[0].month).m), lastIdx = idx(parseMonth(rows.at(-1).month).y, parseMonth(rows.at(-1).month).m);
  if (firstIdx < startIdx) return { status: CPF_STATUS.INVALID, problems: [`payroll month ${rows[0].month} is before the employment start ${facts.employment_start}`] };
  if (endIdx !== null && lastIdx > endIdx) return { status: CPF_STATUS.INVALID, problems: [`payroll month ${rows.at(-1).month} is after the employment end ${facts.employment_end}`] };
  // Year-to-date completeness: every employed month of each year must be present.
  const gaps = [];
  for (let i = Math.max(startIdx, idx(Math.floor(firstIdx / 12), 1)); i <= lastIdx; i++) if (!byIdx.has(i)) gaps.push(fmt(i));
  if (gaps.length) return { status: CPF_STATUS.MISSING, missing: gaps.map((g) => `Ordinary and Additional Wages for ${g} (needed for this employer's year-to-date OW and the AW ceiling)`) };

  const assumptions = new Set();
  const months = [];
  const awLedger = []; // per calendar year: [{ monthIdx, cents, rate, subjectCents }]
  let year = null, owActualYtd = 0;
  for (let i = firstIdx; i <= lastIdx; i++) {
    const r = byIdx.get(i), y = Math.floor(i / 12), month = fmt(i);
    if (y !== year) { year = y; owActualYtd = 0; awLedger.length = 0; }
    const sch = schemeFor(facts, month);
    if (sch.error) return { status: CPF_STATUS.INVALID, problems: [sch.error] };
    if (sch.assumption) assumptions.add(sch.assumption);
    const bandIdx = ageBandIndex(facts.date_of_birth, month);
    const rate = rateRow(tables, y, sch.scheme, bandIdx);
    if (rate.error) return { status: CPF_STATUS.UNSUPPORTED, reason: rate.error, month, provisions: [PROVISIONS.rates2026, PROVISIONS.rates2027] };

    const owCents = cents(r.ow), owSubject = Math.min(owCents, rate.owCeiling * 100);
    owActualYtd += owSubject;
    const awPaid = (r.aw ?? []).map((a) => ({ monthIdx: i, cents: cents(a.amount), rate, label: a.label ?? "Additional Wage", subjectCents: 0 }));
    awLedger.push(...awPaid);

    // When to (re)compute the AW ceiling: at every AW payment, and in December or the last month of employment.
    const lastMonthOfYear = (i % 12) === 11, lastMonthOfEmployment = endIdx !== null && i === endIdx;
    const recompute = awPaid.length > 0 || lastMonthOfYear || lastMonthOfEmployment;
    let ceiling = null, shortfall = [], excessCents = 0, estimate = null;
    if (recompute && awLedger.length) {
      const final = lastMonthOfYear || lastMonthOfEmployment;
      const yearEndIdx = Math.min(idx(y, 12), endIdx ?? Infinity);
      const remaining = final ? 0 : Math.max(0, yearEndIdx - i);
      const estMonthly = options.estimatedMonthlyOw !== undefined ? Math.min(cents(options.estimatedMonthlyOw), rate.owCeiling * 100) : owSubject;
      if (remaining > 0) { assumptions.add(endIdx === null ? "AW ceiling estimated on the assumption that the employee stays employed to December at the current monthly OW (CPF Board's own assumption in its examples); recalculated on actual OW in December or the last month of employment." : "AW ceiling estimated using the current monthly OW until the stated end of employment."); }
      estimate = { ow_actual_ytd: owActualYtd / 100, estimated_remaining_months: remaining, estimated_monthly_ow: estMonthly / 100, final };
      ceiling = Math.max(0, AW_ANNUAL_LIMIT * 100 - owActualYtd - remaining * estMonthly);
      // Allocate the ceiling to AW in the order paid; compare with what was already subject to CPF.
      let left = ceiling;
      for (const a of awLedger) {
        const target = Math.min(a.cents, left); left -= target;
        const delta = target - a.subjectCents;
        if (delta > 0) shortfall.push({ from_month: fmt(a.monthIdx), label: a.label, cents: delta, rate: a.rate });
        if (delta < 0) excessCents += -delta;
        a.subjectCents = target;
      }
    }
    const components = [{ cents: owSubject, rate }, ...shortfall.map((s) => ({ cents: s.cents, rate: s.rate }))];
    const twCents = owCents + awPaid.reduce((s, a) => s + a.cents, 0);
    const c = monthContribution(components, twCents, rate);
    if (c.error) return { status: CPF_STATUS.UNSUPPORTED, reason: c.error, month, provisions: [PROVISIONS.lowWage] };
    months.push({
      month, age_band: rate.band, pr_year: sch.prYear, scheme: sch.scheme, rate_table: { year: rate.year, table: rate.table, source: rate.source },
      rates_pct: { total: rate.row.tw_above_750.total_bp / 100, employee: rate.row.tw_above_750.employee_bp / 100, employer: (rate.row.tw_above_750.total_bp - rate.row.tw_above_750.employee_bp) / 100 },
      ow_paid: r.ow, ow_subject: owSubject / 100, aw_paid: awPaid.map((a) => ({ label: a.label, amount: a.cents / 100 })),
      aw_ceiling: ceiling === null ? null : { amount: ceiling / 100, ...estimate },
      aw_subject_this_month: shortfall.map((s) => ({ from_month: s.from_month, label: s.label, amount: s.cents / 100, rate_year: s.rate.year, rate_band: s.rate.band })),
      aw_excess_refund_due: excessCents / 100,
      wage_band: c.band, contribution: { total: c.total, employee: c.employee, employer: c.employer },
    });
  }
  return {
    status: CPF_STATUS.OK, months, assumptions: [...assumptions],
    totals: months.reduce((t, m) => ({ total: t.total + m.contribution.total, employee: t.employee + m.contribution.employee, employer: t.employer + m.contribution.employer }), { total: 0, employee: 0, employer: 0 }),
    provisions: Object.values(PROVISIONS),
  };
}

/** Skills Development Levy for one month: 0.25% of total wages, minimum $2, maximum $11.25 (sdl-levy). */
export function sdl(totalWages) {
  if (!Number.isFinite(totalWages) || totalWages < 0) return { status: CPF_STATUS.INVALID, problems: ["total wages must be a non-negative number"] };
  const raw = Math.round(totalWages * 100 * 25 / 10_000) / 100; // 0.25%
  return { status: CPF_STATUS.OK, amount: Math.min(11.25, Math.max(2, raw)), provisions: ["cpf_payroll/sdl-levy"] };
}
