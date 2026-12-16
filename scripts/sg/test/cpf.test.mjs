// Tests for the prototype CPF calculator. Run: node --test scripts/sg/test/
// Expected figures marked "CPF Board example N" are copied from CPF Board's PDF "Examples for computation
// of Additional Wage (AW) Ceiling" (cpf_payroll/cpf-aw-ceiling-method). Others are computed by hand from
// the rate tables and noted inline.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { loadKb } from "../lib/kb.mjs";
import { computeCpf, ageBandIndex, prYear, sdl, CPF_STATUS } from "../lib/cpf.mjs";

const kb = loadKb();
const sc = (dob, extra = {}) => ({ residency: "citizen", date_of_birth: dob, employment_start: "2026-01-01", ...extra });
const months = (from, to, ow, aw = {}) => { const out = []; for (let m = from; m <= to; m++) { const k = `2026-${String(m).padStart(2, "0")}`; out.push({ month: k, ow: typeof ow === "function" ? ow(m) : ow, aw: aw[m] ? [{ amount: aw[m], label: `AW ${k}` }] : [] }); } return out; };
const m = (r, month) => r.months.find((x) => x.month === month);
const awSubject = (r, month) => m(r, month).aw_subject_this_month.reduce((s, a) => s + a.amount, 0);

describe("CPF age band changes from the month after the birthday", () => {
  test("55th birthday in June 2026: June still 55 and below, July above 55 to 60", () => {
    assert.equal(ageBandIndex("1971-06-15", "2026-06"), 0);
    assert.equal(ageBandIndex("1971-06-15", "2026-07"), 1);
  });
  test("birthday on the 1st and on the last day of the month behave the same", () => {
    assert.equal(ageBandIndex("1971-06-01", "2026-06"), 0);
    assert.equal(ageBandIndex("1971-06-01", "2026-07"), 1);
    assert.equal(ageBandIndex("1971-06-30", "2026-06"), 0);
    assert.equal(ageBandIndex("1971-06-30", "2026-07"), 1);
  });
  test("60th, 65th and 70th birthdays", () => {
    assert.equal(ageBandIndex("1966-03-14", "2026-03"), 1);
    assert.equal(ageBandIndex("1966-03-14", "2026-04"), 2);
    assert.equal(ageBandIndex("1961-11-20", "2026-11"), 2);
    assert.equal(ageBandIndex("1961-11-20", "2026-12"), 3);
    assert.equal(ageBandIndex("1956-12-31", "2026-12"), 3);
    assert.equal(ageBandIndex("1956-12-31", "2027-01"), 4);
  });
  test("CPF Board example 10: turns 55 in June 2026, OW $10,000, AW $100,000", () => {
    const r = computeCpf(kb, sc("1971-06-15"), months(1, 12, 10_000, { 2: 5_000, 4: 5_000, 6: 5_000, 8: 20_000, 10: 65_000 }));
    assert.equal(r.status, CPF_STATUS.OK);
    assert.deepEqual([m(r, "2026-06").contribution.employer, m(r, "2026-06").contribution.employee], [1_360, 1_600]);
    assert.deepEqual([m(r, "2026-07").contribution.employer, m(r, "2026-07").contribution.employee], [1_280, 1_440]);
    assert.equal(awSubject(r, "2026-02"), 5_000);
    assert.equal(awSubject(r, "2026-04"), 1_000);
    assert.equal(awSubject(r, "2026-06"), 0);
    assert.equal(r.months.reduce((s, x) => s + awSubject(r, x.month), 0), 6_000);
    assert.deepEqual([r.totals.employer, r.totals.employee], [15_840 + 1_020, 18_240 + 1_200]);
  });
});

describe("1st and 2nd year PR rates", () => {
  test("PR year counting: year 2 from the month after the 1st anniversary", () => {
    assert.equal(prYear("2025-03-15", "2025-03"), 1);
    assert.equal(prYear("2025-03-15", "2026-03"), 1);
    assert.equal(prYear("2025-03-15", "2026-04"), 2);
    assert.equal(prYear("2025-03-15", "2027-03"), 2);
    assert.equal(prYear("2025-03-15", "2027-04"), 3);
    assert.equal(prYear("2025-03-15", "2025-02"), 0);
  });
  const pr = (dob, extra = {}) => ({ residency: "PR", date_of_birth: dob, pr_since: "2025-03-15", employment_start: "2026-03-01", ...extra });
  test("year 1 G/G, age 40, OW $9,000: 9% of $8,000 = $720 (employee 5% = $400)", () => {
    const r = computeCpf(kb, pr("1986-05-05"), [{ month: "2026-03", ow: 9_000 }]);
    assert.deepEqual(m(r, "2026-03").contribution, { total: 720, employee: 400, employer: 320 });
    assert.equal(m(r, "2026-03").scheme, "gg_year1");
    assert.ok(r.assumptions.some((a) => /G\/G/.test(a)), "default G/G must be stated as an assumption");
  });
  test("year 2 G/G from April 2026: 24% = $1,920 (employee 15% = $1,200)", () => {
    const r = computeCpf(kb, pr("1986-05-05"), [{ month: "2026-03", ow: 9_000 }, { month: "2026-04", ow: 9_000 }]);
    assert.deepEqual(m(r, "2026-04").contribution, { total: 1_920, employee: 1_200, employer: 720 });
  });
  test("year 1 F/G after joint application: 22% = $1,760 (employee $400)", () => {
    const r = computeCpf(kb, pr("1986-05-05", { pr_joint_application: "FG" }), [{ month: "2026-03", ow: 9_000 }]);
    assert.deepEqual(m(r, "2026-03").contribution, { total: 1_760, employee: 400, employer: 1_360 });
    assert.equal(r.assumptions.length, 0);
  });
  test("year 2 G/G, age 57: 18.5% = $1,480 (employee 12.5% = $1,000); previously refused, now from the official table", () => {
    const r = computeCpf(kb, pr("1969-03-14"), [{ month: "2026-03", ow: 9_000 }, { month: "2026-04", ow: 9_000 }]);
    assert.deepEqual(m(r, "2026-04").contribution, { total: 1_480, employee: 1_000, employer: 480 });
  });
  test("year 1 G/G, age 62: 8.5% = $680 (employee $400)", () => {
    const r = computeCpf(kb, pr("1964-01-10"), [{ month: "2026-03", ow: 9_000 }]);
    assert.deepEqual(m(r, "2026-03").contribution, { total: 680, employee: 400, employer: 280 });
  });
  test("wage month before the PR date is rejected", () => {
    // Test fixed after first run: it originally started employment in Jan 2025 with no January wages, so the
    // calculator (correctly) stopped earlier at the missing month and returned missing_facts.
    const r = computeCpf(kb, { ...pr("1986-05-05"), employment_start: "2025-02-01" }, [{ month: "2025-02", ow: 5_000 }]);
    assert.equal(r.status, CPF_STATUS.INVALID);
  });
});

describe("2027 rates", () => {
  const p57 = { residency: "PR", date_of_birth: "1969-03-14", pr_since: "2019-06-01", employment_start: "2026-12-01" };
  test("age 57, OW $9,500: Dec 2026 34% = $2,720; Jan 2027 35.5% = $2,840 (employee 19% = $1,520)", () => {
    const r = computeCpf(kb, p57, [{ month: "2026-12", ow: 9_500 }, { month: "2027-01", ow: 9_500 }]);
    assert.deepEqual(m(r, "2026-12").contribution, { total: 2_720, employee: 1_440, employer: 1_280 });
    assert.deepEqual(m(r, "2027-01").contribution, { total: 2_840, employee: 1_520, employer: 1_320 });
    assert.equal(m(r, "2027-01").rate_table.year, 2027);
  });
  test("age above 60 to 65 in 2027: 26% = $2,080 (employee 13% = $1,040)", () => {
    const r = computeCpf(kb, { ...p57, date_of_birth: "1964-01-10" }, [{ month: "2026-12", ow: 9_500 }, { month: "2027-01", ow: 9_500 }]);
    assert.deepEqual(m(r, "2027-01").contribution, { total: 2_080, employee: 1_040, employer: 1_040 });
  });
  test("low wage 2027, age 57, total wages $600: 16.5% x 600 + 0.57 x 100 = $156 (employee $57)", () => {
    const r = computeCpf(kb, { ...p57, employment_start: "2027-01-01" }, [{ month: "2027-01", ow: 600 }]);
    assert.deepEqual(m(r, "2027-01").contribution, { total: 156, employee: 57, employer: 99 });
  });
  test("graduated rates unchanged in 2027 (CPF Board): year 1 G/G age 40 is still 9%", () => {
    const r = computeCpf(kb, { residency: "PR", date_of_birth: "1986-05-05", pr_since: "2026-11-15", employment_start: "2027-01-01" }, [{ month: "2027-01", ow: 9_000 }]);
    assert.deepEqual(m(r, "2027-01").contribution, { total: 720, employee: 400, employer: 320 });
  });
  test("2028 has no stored table: the calculator refuses rather than reusing 2027 rates", () => {
    const r = computeCpf(kb, { ...p57, employment_start: "2028-01-01" }, [{ month: "2028-01", ow: 9_500 }]);
    assert.equal(r.status, CPF_STATUS.UNSUPPORTED);
    assert.equal(r.months, undefined, "no partial figures");
  });
});

describe("OW and AW ceilings (CPF Board examples)", () => {
  test("example 1: OW $9,000, AW $100,000: only $6,000 of AW subject, all in January", () => {
    const r = computeCpf(kb, sc("1980-01-01"), months(1, 12, 9_000, { 1: 12_000, 6: 10_000, 12: 78_000 }));
    assert.equal(awSubject(r, "2026-01"), 6_000);
    assert.equal(awSubject(r, "2026-06"), 0);
    assert.equal(awSubject(r, "2026-12"), 0);
    assert.deepEqual([m(r, "2026-01").contribution.employer, m(r, "2026-01").contribution.employee], [1_360 + 1_020, 1_600 + 1_200]);
  });
  test("example 2: OW $4,500: ceiling $48,000; December AW subject $3,000", () => {
    const r = computeCpf(kb, sc("1980-01-01"), months(1, 12, 4_500, { 2: 5_000, 3: 40_000, 12: 55_000 }));
    assert.deepEqual([awSubject(r, "2026-02"), awSubject(r, "2026-03"), awSubject(r, "2026-12")], [5_000, 40_000, 3_000]);
    assert.equal(m(r, "2026-12").aw_ceiling.amount, 48_000);
  });
  test("example 3: OW rises from $4,500 to $8,000 in April: ceiling recalculated to $16,500 in May", () => {
    const r = computeCpf(kb, sc("1980-01-01"), months(1, 12, (mo) => (mo <= 3 ? 4_500 : 8_000), { 1: 10_000, 5: 45_000, 12: 45_000 }));
    assert.equal(awSubject(r, "2026-01"), 10_000);
    assert.equal(m(r, "2026-05").aw_ceiling.amount, 16_500);
    assert.equal(awSubject(r, "2026-05"), 6_500);
    assert.equal(awSubject(r, "2026-12"), 0);
  });
  test("example 5: joined in June, OW $10,000: ceiling uses 7 months of OW ($46,000)", () => {
    const r = computeCpf(kb, sc("1980-01-01", { employment_start: "2026-06-01" }), months(6, 12, 10_000, { 9: 50_000, 12: 50_000 }));
    assert.equal(m(r, "2026-09").aw_ceiling.amount, 46_000);
    assert.equal(awSubject(r, "2026-09"), 46_000);
    assert.equal(awSubject(r, "2026-12"), 0);
  });
  test("example 11: OW and age change; August shortfall of $18,000 charged at the 37% rate of the months it was paid", () => {
    const r = computeCpf(kb, sc("1971-06-15"), months(1, 12, (mo) => (mo <= 6 ? 10_000 : 5_000), { 2: 20_000, 4: 20_000, 6: 20_000, 8: 20_000, 10: 20_000 }));
    assert.equal(m(r, "2026-08").aw_ceiling.amount, 24_000);
    assert.equal(awSubject(r, "2026-08"), 18_000);
    assert.ok(m(r, "2026-08").aw_subject_this_month.every((a) => a.rate_band === "55_and_below"));
    assert.deepEqual([m(r, "2026-08").contribution.employer, m(r, "2026-08").contribution.employee], [800 + 3_060, 900 + 3_600]);
    assert.equal(awSubject(r, "2026-10"), 0);
  });
  test("year-to-date OW: a December joiner's 2026 AW ceiling is $94,000; the new year starts a new ceiling", () => {
    const r = computeCpf(kb, { residency: "PR", date_of_birth: "1969-03-14", pr_since: "2019-06-01", employment_start: "2026-12-01" },
      [{ month: "2026-12", ow: 9_500, aw: [{ amount: 5_000, label: "sign-on bonus" }] }, { month: "2027-01", ow: 9_500, aw: [{ amount: 10_000, label: "test AW" }] }]);
    assert.equal(m(r, "2026-12").aw_ceiling.amount, 94_000);
    assert.equal(awSubject(r, "2026-12"), 5_000);
    assert.equal(m(r, "2027-01").aw_ceiling.amount, 6_000);
    assert.equal(awSubject(r, "2027-01"), 6_000);
  });
  test("a missing month in the year-to-date record stops the calculation", () => {
    const r = computeCpf(kb, sc("1980-01-01"), [{ month: "2026-01", ow: 9_000 }, { month: "2026-03", ow: 9_000, aw: [{ amount: 5_000 }] }]);
    assert.equal(r.status, CPF_STATUS.MISSING);
    assert.match(r.missing[0], /2026-02/);
  });
});

describe("rounding and safety", () => {
  test("total to nearest dollar, employee share rounded down", () => {
    const r = computeCpf(kb, sc("1986-05-05"), [{ month: "2026-01", ow: 1_234.56 }]);
    assert.deepEqual(m(r, "2026-01").contribution, { total: 457, employee: 246, employer: 211 });
  });
  test("missing date of birth: no calculation, no figures", () => {
    const r = computeCpf(kb, { residency: "PR", pr_since: "2019-06-01", employment_start: "2026-12-01" }, [{ month: "2026-12", ow: 9_500 }]);
    assert.equal(r.status, CPF_STATUS.MISSING);
    assert.ok(r.missing.includes("date of birth"));
    assert.equal(r.months, undefined);
  });
  test("missing PR date for a PR", () => {
    const r = computeCpf(kb, { residency: "PR", date_of_birth: "1969-03-14", employment_start: "2026-12-01" }, [{ month: "2026-12", ow: 9_500 }]);
    assert.equal(r.status, CPF_STATUS.MISSING);
  });
  test("foreign employee: CPF not applicable", () => {
    const r = computeCpf(kb, { residency: "foreigner", employment_start: "2026-12-01" }, [{ month: "2026-12", ow: 9_500 }]);
    assert.equal(r.status, CPF_STATUS.NOT_APPLICABLE);
  });
  test("negative wages are rejected", () => {
    const r = computeCpf(kb, sc("1986-05-05"), [{ month: "2026-01", ow: -1 }]);
    assert.equal(r.status, CPF_STATUS.INVALID);
  });
  test("SDL: $14,500 is capped at $11.25; $700 pays the $2 minimum", () => {
    assert.equal(sdl(14_500).amount, 11.25);
    assert.equal(sdl(700).amount, 2);
  });
});
