// Step 13: the Singapore Medium and Low issues from the Step 12 audit (M1–M9). Singapore only.
// Sources: Employment Act 1968 read on Singapore Statutes Online (version in force from 5/12/2025): s. 2 (workman), s. 9(1),
// s. 10(2)–(5), s. 11, s. 35, ss. 36–38; CPF Board rate tables from 1 Jan 2026 and 1 Jan 2027 and its PR-year rule; IRAS
// "How to complete the Form IR21" (deemed exercise, Tracking Option); MOM leave, consultation-fee and notice pages; MOM and
// TAFEP on the Workplace Fairness Act 2025 (expected by end-2027); CPF Board on self-help group contributions.
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachSources, countryLaw, SG_CPF_BANDS } from "../src/gld/services/country_law.js";
import {
  hiringChecklist, hiringQuestions, sampleContract, sgHoursPatternOver, sgOfferHours, sgParseMonth, sgPartIvStatus, sgPrYear,
  sgWeeklyHours, singaporeCpf, SG_IR21_HOWTO_URL, SG_MANUAL_OPTIONS, SG_PR_GRADUATED,
} from "../src/gld/services/hiring.js";
import { SCENARIOS } from "../src/gld/services/scenarios.js";

const CO = { worker_type: "Employee", engaging_entity: "Yes, our company is registered in Singapore", personal_data: "Yes", ip: "Yes" };
const S1: Record<string, string> = { ...CO, sg_residency: "Singapore Citizen", role: "Finance Manager", work_location: "Hybrid", pay: "SGD 7,500", manual_work: "No", sg_age_band: "55 or below", contract_term: "Regular (permanent)", probation: "No probation", hours: "8 hours a day, Monday to Friday", benefits: "Medical insurance or other medical benefits" };
const S2: Record<string, string> = { ...CO, sg_residency: "Singapore Permanent Resident (PR)", pr_start_month: "March 2025", role: "Marketing Analyst", work_location: "Hybrid", pay: "SGD 4,200", manual_work: "No", sg_age_band: "55 or below", contract_term: "Fixed-term", probation: "3 months", hours: "8 hours a day, Monday to Friday", benefits: "Medical insurance or other medical benefits" };
const S3: Record<string, string> = { ...CO, sg_residency: "Singapore Citizen", role: "Warehouse Assistant", work_location: "At our office in Singapore", pay: "SGD 2,200", manual_work: "Yes", sg_age_band: "Above 55 to 60", contract_term: "Regular (permanent)", probation: "3 months", hours: "8 hours a day, six days a week", benefits: "Statutory only" };
const S4: Record<string, string> = { ...S2, pr_start_month: "January 2024", role: "Analyst", contract_term: "Regular (permanent)", benefits: "Statutory only" };
const S5: Record<string, string> = (() => { const { pr_start_month: _, ...rest } = S4; return rest; })();

const CPF_BASE = countryLaw("Singapore")!.employee.find((p) => p.topic === "CPF contributions")!.detail;
const cpf = (a: Record<string, string>, on: string) => singaporeCpf(CPF_BASE, a, new Date(`${on}T12:00:00`));
const pr = (pr_start_month: string | null, sg_age_band = "55 or below") => ({ sg_residency: "Singapore Permanent Resident (PR)", sg_age_band, pay: "SGD 4,200", ...(pr_start_month ? { pr_start_month } : {}) });
const find = (a: Record<string, string>, topic: string, country = "Singapore") => hiringChecklist(country, a).find((c) => c.topic === topic);
const docs = (a: Record<string, string>, country = "Singapore") => {
  const r = SCENARIOS.hiring!.result(country, a, { description: "hire an employee and send an offer letter" }) as { drafts: { kind: string; text: string }[] };
  return { contract: r.drafts.find((d) => d.kind !== "offer_letter")!.text, offer: r.drafts.find((d) => d.kind === "offer_letter")!.text };
};
const section = (text: string, heading: string) => text.match(new RegExp(`\\d+\\. ${heading}\\n([^\\n]*)`))?.[1] ?? "";

afterEach(() => { vi.useRealTimers(); });

describe("M3: CPF for a PR, by year of PR status (CPF Board's anniversary rule)", () => {
  it("reads the PR month and works out the year, with the months in which years 2 and 3 start", () => {
    expect(sgParseMonth("March 2025")).toEqual({ y: 2025, m: 2 });
    expect(sgParseMonth("mar 2025")).toEqual({ y: 2025, m: 2 });
    expect(sgParseMonth("03/2025")).toEqual({ y: 2025, m: 2 });
    expect(sgParseMonth("2025-03")).toEqual({ y: 2025, m: 2 });
    for (const x of ["", "last year", "13/2025", "Marchember 2025"]) expect(sgParseMonth(x)).toBeNull();
    const d = (s: string) => new Date(`${s}T12:00:00`);
    // Year 2 starts on the first day of the month after the first anniversary; year 3 after the second.
    expect(sgPrYear("March 2025", d("2026-03-31"))).toMatchObject({ year: 1, year2From: { y: 2026, m: 3 }, year3From: { y: 2027, m: 3 } });
    expect(sgPrYear("March 2025", d("2026-04-01"))!.year).toBe(2);
    expect(sgPrYear("March 2025", d("2026-12-17"))!.year).toBe(2);
    expect(sgPrYear("March 2025", d("2027-03-31"))!.year).toBe(2);
    expect(sgPrYear("March 2025", d("2027-04-01"))!.year).toBe(3);
    expect(sgPrYear("January 2024", d("2026-01-31"))!.year).toBe(2);
    expect(sgPrYear("January 2024", d("2026-02-01"))!.year).toBe(3);
    expect(sgPrYear("March 2026", d("2026-12-17"))).toMatchObject({ year: 1, year2From: { y: 2027, m: 3 }, year3From: { y: 2028, m: 3 } });
    expect(sgPrYear("March 2027", d("2026-12-17"))).toBeNull(); // a future month is not guessed
    expect(sgPrYear(null, d("2026-12-17"))).toBeNull();
  });
  it("graduated rates match CPF Board's 2026 and 2027 tables (unchanged in 2027) for every age band", () => {
    expect(SG_PR_GRADUATED).toEqual({
      "55 or below": { y1: [4, 5], y2: [9, 15] }, "Above 55 to 60": { y1: [4, 5], y2: [6, 12.5] },
      "Above 60 to 65": { y1: [3.5, 5], y2: [3.5, 7.5] }, "Above 65 to 70": { y1: [3.5, 5], y2: [3.5, 5] }, "Above 70": { y1: [3.5, 5], y2: [3.5, 5] },
    });
    expect(Object.keys(SG_PR_GRADUATED)).toEqual(SG_CPF_BANDS.map((b) => b.band));
  });
  it("PR since March 2025: year 2 on 17 Dec 2026, so the graduated 9% and 15% come first; full rates from 1 April 2027", () => {
    const d = cpf(pr("March 2025"), "2026-12-17");
    expect(d).toContain("They became a PR in March 2025, so on 17 December 2026 they are in year 2 of PR status (since 1 April 2026; year 3 starts on 1 April 2027)");
    expect(d).toContain("the year 2 rate is 9% from you and 15% from the employee (24% in total). From 1 April 2027 (year 3) the full rate applies: 17% from you and 20% from the employee (37% in total).");
    expect(d.indexOf("9% from you")).toBeLessThan(d.indexOf("17% from you"));
    expect(d).toContain("You and the employee may jointly apply to CPF Board to contribute at higher rates in the first two years of PR status (full rates for you, and graduated or full rates for the employee).");
    expect(d).toContain("Lower, phased-in rates apply to monthly wages up to S$750.");
    // the same PR on 1 April 2027 is on full rates (CPF Board's 2027 table)
    expect(cpf(pr("March 2025"), "2027-04-01")).toContain("they have been in the third year of PR status since 1 April 2027 and the full rates apply");
  });
  it("PR since January 2024: year 3 since 1 February 2026, full rates only, no graduated rate shown", () => {
    for (const on of ["2026-12-17", "2027-06-01"]) {
      const d = cpf(pr("January 2024"), on);
      expect(d).toContain("They became a PR in January 2024, so they have been in the third year of PR status since 1 February 2026 and the full rates apply.");
      expect(d).toContain("17% from you and 20% from the employee (37% in total)");
      expect(d).not.toMatch(/graduated|9% from you|year 2 rate/);
      expect(d).not.toContain("jointly apply");
    }
  });
  it("PR since March 2026: year 1 (4% and 5%), year 2 from 1 April 2027, year 3 from 1 April 2028", () => {
    const d = cpf(pr("March 2026"), "2026-12-17");
    expect(d).toContain("on 17 December 2026 they are in year 1 of PR status (year 2 starts on 1 April 2027; year 3 starts on 1 April 2028)");
    expect(d).toContain("the year 1 rate is 4% from you and 5% from the employee (9% in total). From 1 April 2027 (year 2) it is 9% from you and 15% from the employee (24% in total). From 1 April 2028 (year 3) the full rate applies: 17% from you and 20% from the employee (37% in total).");
  });
  it("no PR month: no year is guessed; the possible rates are shown and the date is asked for", () => {
    const d = cpf(pr(null), "2026-12-17");
    expect(d).toContain("You did not give the month they became a PR, so GLD has not worked out which year of PR status, or which rate, applies.");
    expect(d).toContain("in year 1 of PR status, 4% from you and 5% from the employee (9% in total); in year 2, 9% from you and 15% from the employee (24% in total); from year 3, the full rate.");
    expect(d).toContain("Confirm the date they became a PR.");
    expect(d).not.toMatch(/they are in year|third year of PR status since/);
    expect(cpf(pr("sometime last year"), "2026-12-17")).toContain('The month they became a PR ("sometime last year") could not be read');
    expect(cpf(pr("March 2027"), "2026-12-17")).toContain("The month they became a PR (March 2027) is after 17 December 2026");
  });
  it("uses the selected age band in each year; without a band, every band's rates", () => {
    const want: Record<string, [string, string]> = {
      "55 or below": ["the year 2 rate is 9% from you and 15% from the employee", "the full rate applies: 17% from you and 20% from the employee"],
      "Above 55 to 60": ["the year 2 rate is 6% from you and 12.5% from the employee", "the full rate applies: 16.5% from you and 19% from the employee"],
      "Above 60 to 65": ["the year 2 rate is 3.5% from you and 7.5% from the employee", "the full rate applies: 13% from you and 13% from the employee"],
      "Above 65 to 70": ["the year 2 rate is 3.5% from you and 5% from the employee", "the full rate applies: 9% from you and 7.5% from the employee"],
      "Above 70": ["the year 2 rate is 3.5% from you and 5% from the employee", "the full rate applies: 7.5% from you and 5% from the employee"],
    };
    // year 3 starts on 1 April 2027, so the full rate is CPF Board's 2027 rate for the band
    for (const [band, [y2, full]] of Object.entries(want)) { const d = cpf(pr("March 2025", band), "2026-12-17"); expect(d).toContain(y2); expect(d).toContain(full); }
    for (const band of Object.keys(want)) expect(cpf(pr("March 2026", band), "2026-12-17")).toMatch(new RegExp(`the year 1 rate is ${band === "55 or below" || band === "Above 55 to 60" ? "4" : "3\\.5"}% from you and 5% from the employee`));
    const none = cpf(pr("March 2025", "Prefer not to say"), "2026-12-17");
    expect(none).toContain("the year 2 rates are: age 55 and below, 9% from you and 15% from the employee; above 55 to 60, 6% and 12.5%; above 60 to 65, 3.5% and 7.5%; above 65, 3.5% and 5%.");
    expect(none).toContain("age 55 and below, 17% from you and 20% from the employee"); // the full table, for year 3
  });
  it("a Citizen's CPF wording is unchanged by the PR rules", () => {
    const c = { sg_residency: "Singapore Citizen", sg_age_band: "55 or below", pay: "SGD 4,200" };
    expect(cpf(c, "2026-12-17")).not.toMatch(/PR status|graduated/);
    expect(cpf({ ...c, sg_age_band: "Prefer not to say" }, "2026-12-17")).toBe(CPF_BASE);
  });
  it("Scenarios 2, 4 and 5 in the checklist (date fixed at 17 Dec 2026)", () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-17T12:00:00"));
    expect(find(S2, "CPF contributions")!.detail).toContain("the year 2 rate is 9% from you and 15% from the employee (24% in total)");
    expect(find(S4, "CPF contributions")!.detail).toContain("third year of PR status since 1 February 2026 and the full rates apply");
    expect(find(S5, "CPF contributions")!.detail).toContain("You did not give the month they became a PR");
    expect(hiringQuestions("Singapore", { worker_type: "Employee", sg_residency: "Singapore Permanent Resident (PR)" }).find((q) => q.id === "pr_start_month")!.required).toBe(false);
  });
});

describe("M1: Workplace Fairness Act 2025", () => {
  it("is described as not yet in force, expected by end-2027, with the Tripartite Guidelines meanwhile and no size threshold", () => {
    const e = find(S1, "Ending employment")!;
    expect(e.detail).toContain("The Workplace Fairness Act 2025 is not yet in force: MOM and TAFEP say it is expected to take effect by end-2027. Until then, follow the Tripartite Guidelines on Fair Employment Practices (https://www.tal.sg/tafep/workplace-fairness).");
    expect(e.detail).toContain("When the Act takes effect, employers will need to put in place a grievance-handling process");
    expect(e.detail).not.toMatch(/\d+ (or more )?employees|adds anti-discrimination duties/);
    expect(e.basis).toContain("Workplace Fairness Act 2025 (not yet in force; MOM and TAFEP guidance)");
    expect(attachSources("Singapore", hiringChecklist("Singapore", S1)).find((c) => c.topic === "Ending employment")!.checked_on).toBe("2026-12-17");
  });
});

describe("M2: IR21 deemed exercise", () => {
  it("adds a conditional share option and award reminder for a PR, keeping the existing IR21 wording", () => {
    const t = find(S2, "Tax clearance (Form IR21)")!;
    expect(t.status).toBe("check");
    expect(t.detail).toMatch(/^Not needed at hiring\./);
    expect(t.detail).toContain("obtain a Letter of Undertaking from the employee and keep it in your records (this concession does not cover an overseas posting)");
    expect(t.detail).toContain("IRAS's \"deemed exercise\" rule may treat them as giving a taxable gain at that time, unless you apply to IRAS for, and qualify for, the Tracking Option");
    expect(t.detail).toContain("leave Singapore permanently or are posted to work overseas");
    expect(t.detail).toContain(SG_IR21_HOWTO_URL);
    expect(t.detail).toContain("[final tax wording to be confirmed by a tax adviser or Singapore lawyer]");
    expect(SG_IR21_HOWTO_URL).toMatch(/^https:\/\/www\.iras\.gov\.sg\/.*how-to-complete-the-form-ir21$/);
    expect(find(S1, "Tax clearance (Form IR21)")).toBeUndefined();
  });
  it("asks no new hiring question", () => {
    const ids = hiringQuestions("Singapore", { worker_type: "Employee", sg_residency: "Singapore Permanent Resident (PR)", engaging_entity: CO.engaging_entity }).map((q) => q.id).join(" ");
    expect(ids).not.toMatch(/share|option|esop|esow|award/i);
  });
});

describe("M4: fixed-term offer letter", () => {
  it("names the fixed term and end date, labels the basic monthly salary, and matches the contract", () => {
    const { contract, offer } = docs(S2);
    expect(offer).toContain("3. START DATE, TERM AND PROBATION\nStart date: [start date]. This is fixed-term employment, from the start date until [end date], as set out in the employment contract; it ends on that date unless renewed in writing. You will be on probation for 3 months, as set out in the employment contract."); // Step 14 (E1): same period wording as the contract
    expect(contract).toContain("The Employee is engaged for a fixed term from the start date until [end date].");
    expect(offer).toContain("2. SALARY\nBasic monthly salary: SGD 4,200, with CPF contributions and the statutory benefits required by law.");
  });
  it("permanent offers stay permanent", () => {
    for (const a of [S1, S3, S4]) {
      const { offer } = docs(a);
      expect(offer).not.toMatch(/fixed-term|fixed term|\[end date\]/i);
      expect(offer).toContain("START DATE AND PROBATION\nStart date:");
    }
    expect(docs(S1).offer).toContain("Start date: [start date]. There is no probation period."); // Step 14 (E1): same sentence as the contract
  });
  it("other countries' offer letters keep their salary line", () => {
    const ph = docs({ worker_type: "Employee", role: "Analyst", pay: "PHP 40,000 per month", contract_term: "Fixed-term" }, "Philippines").offer;
    expect(ph).not.toContain("Basic monthly salary");
    expect(ph).not.toContain("This is fixed-term employment");
  });
});

describe("M5: leave and medical consultation fees", () => {
  it("the checklist separates statutory leave, government-paid schemes, consultation fees and optional insurance", () => {
    const l = find(S1, "Leave and holidays")!;
    for (const x of [
      "Annual and sick leave (Employment Act): paid annual leave starts at 7 days after 3 months' service",
      "Medical consultation fees: MOM's guidance says that once the employee has served at least 3 months, you must pay for the medical consultation when the medical certificate is issued by a government doctor or dentist or one you have approved [legal source and conditions to be confirmed by a Singapore lawyer].",
      "maternity leave of 16 weeks under the government-paid scheme", "or up to 12 weeks under the Employment Act where the government-paid scheme does not apply",
      "4 weeks of government-paid paternity leave for an eligible father",
      "shared parental leave of 10 weeks for a child born on or after 1 April 2026 (6 weeks for a child born from 1 April 2025 to 31 March 2026)",
      "childcare leave of 6 days a year for a Singapore Citizen child under 7 under the government-paid scheme", "or 2 days a year under the Employment Act otherwise",
      "For government-paid leave you pay the employee and claim reimbursement as MOM describes.",
      "are not yet in force: check MOM for the dates", "Medical insurance is optional and does not replace these obligations.",
    ]) expect(l.detail).toContain(x);
    expect(l.basis).toMatch(/Child Development Co-Savings Act 2001.*pending lawyer review/);
  });
  it("the contract names the consultation fee and leave types; insurance is extra", () => {
    const { contract } = docs(S1);
    expect(section(contract, "HOLIDAYS AND LEAVE")).toContain("After 3 months' service, the Employer pays for the medical consultation where the medical certificate is issued by a government doctor or dentist or one the Employer has approved [confirm the conditions with a Singapore lawyer].");
    expect(section(contract, "HOLIDAYS AND LEAVE")).toContain("maternity, paternity, shared parental and childcare leave");
    // with or without medical insurance chosen
    for (const a of [S1, S3]) expect(section(docs(a).contract, "BENEFITS")).toContain("Any medical insurance is in addition to, and does not replace, the medical consultation fees and leave");
  });
});

describe("M6: manual work and Part IV", () => {
  it("asks about the one-half test, drivers and supervisors, with a legal-review option", () => {
    const q = hiringQuestions("Singapore", { ...CO, sg_residency: "Singapore Citizen", role: "Technician", pay: "SGD 4,000" }).find((x) => x.id === "manual_work")!;
    expect(q.question).toBe("Will manual work take up half or more of the employee's working time in any month? (Answer Yes also if the job is operating or maintaining a vehicle that carries passengers for hire or for commercial purposes, or doing manual work while personally supervising manual workers.)");
    expect(q.why).toContain("unless their manual work never takes up half or more of their working time in a salary period");
    expect(q.why).toContain("First Schedule");
    expect(q.options).toEqual([...SG_MANUAL_OPTIONS]);
    expect(SG_MANUAL_OPTIONS).toEqual(["Yes", "No", "Not sure (needs Singapore legal review)"]);
    expect(q.question).not.toMatch(/race|religion|health|disab/i);
  });
  it("keeps the thresholds and decision logic; 'Not sure' is never decided", () => {
    const b = { ...S1, pay: "SGD 4,000" };
    expect(sgPartIvStatus({ ...b, manual_work: "Yes" })).toBe("applies");
    expect(sgPartIvStatus({ ...b, manual_work: "No" })).toBe("not");
    expect(sgPartIvStatus({ ...b, manual_work: "Not sure (needs Singapore legal review)" })).toBe("unknown");
    expect(sgPartIvStatus({ ...b, pay: "SGD 4,501", manual_work: "Yes" })).toBe("not");
    expect(sgPartIvStatus({ ...b, pay: "SGD 2,600", manual_work: "No" })).toBe("applies");
    const unsure = find({ ...b, manual_work: "Not sure (needs Singapore legal review)" }, "Hours and overtime")!.detail;
    expect(unsure).toContain("Needs Singapore legal review: GLD has not decided whether Part IV applies");
    const no = find({ ...b, manual_work: "No" }, "Hours and overtime")!.detail;
    expect(no).toContain("Part IV does not apply on that answer");
    expect(no).toContain("The employee may still be a workman if they operate or maintain a vehicle carrying passengers for hire or for commercial purposes, do manual work while supervising workmen, are in a role listed in the First Schedule to the Employment Act, or if manual work reaches half of their working time in any salary period: in those cases, have a Singapore lawyer confirm.");
    const profile = find(S1, "Hours and overtime")!.detail;
    expect(profile).toContain("someone employed partly as a workman is treated as a workman unless their work as a workman never amounts to half or more of their working time in a salary period");
    expect(profile).toContain("S$4,500 or less");
    expect(profile).toContain("S$2,600 or less");
  });
});

describe("M7: notice and termination", () => {
  it("uses neutral, equal notice with salary in lieu; no suggested periods and no statutory-minimum override", () => {
    const t = section(docs(S1).contract, "TERMINATION");
    expect(t).toBe("Either party may end employment by giving [notice period – the same for both parties] written notice, or by paying salary in lieu of notice (Employment Act 1968, s. 11). The notice period is the same for the Employer and the Employee (s. 10(2)). [State the notice period. Only if the contract states none does s. 10(3) of the Employment Act 1968 set it by length of service. Notice terms to be confirmed by a Singapore lawyer.] The Employer may dismiss for misconduct after due inquiry.");
    const s3 = docs(S3).contract;
    expect(section(s3, "TERMINATION")).toMatch(/^After probation, either party may end employment by giving \[notice period – the same for both parties\] written notice/);
    expect(section(s3, "START DATE AND EMPLOYMENT STATUS")).toContain("during which either party may end employment by giving [notice period during probation – the same for both parties] written notice or salary in lieu [to be confirmed by a Singapore lawyer].");
    for (const a of [S1, S2, S3, S4, S5]) {
      const c = docs(a).contract;
      expect(c).not.toMatch(/\[one month's\]|\[one week's\]|in any case not less than the notice required/);
    }
  });
  it("a fixed term keeps the lawyer-review early-termination placeholder", () => {
    expect(section(docs(S2).contract, "TERMINATION")).toContain("[state whether early termination is allowed and, if so, the written notice (the same for both parties) or salary in lieu required; to be confirmed by a Singapore lawyer]");
  });
  it("the checklist explains contractual notice first, with the statutory periods only where the contract is silent", () => {
    const e = find(S1, "Ending employment")!.detail;
    expect(e).toContain("Notice must be in writing, and the notice period must be the same for you and the employee. The notice period is the one in the contract; only if the contract has none does the Employment Act set it by length of service (1 day for less than 26 weeks, 1 week for 26 weeks to less than 2 years, 2 weeks for 2 to less than 5 years, and 4 weeks for 5 years or more).");
    expect(e).toContain("by paying salary in lieu of notice");
    expect(e).not.toContain("statutory minimum");
  });
});

describe("M8: self-help group deductions", () => {
  it("the contract lists the SHG deduction from the employee's salary, with no amount and a counsel note", () => {
    for (const a of [S1, S2, S3]) {
      const c = section(docs(a).contract, "COMPENSATION");
      expect(c).toContain("Where a self-help group contribution applies (CDAC, ECF, MBMF or SINDA Fund), the Employer deducts it from the Employee's salary as CPF Board's guidance describes, unless the Employee has arranged with the self-help group to stop or change it [the fund and amount follow CPF Board's guidance; whether to list it as a fixed deduction in the Key Employment Terms is to be confirmed by a Singapore lawyer].");
    }
    const shg = find(S1, "Self-help group contributions")!;
    expect(shg.detail).toContain("The contribution is deducted from the employee's wages; it is not a cost you pay.");
    expect(shg.detail).toContain("can contact the self-help group");
    expect(shg.detail).not.toMatch(/\$\s?\d/);
    expect(shg.basis).toContain("whether it is a fixed deduction to list in the Key Employment Terms, to be confirmed by a Singapore lawyer");
  });
});

describe("M9: Part IV hours in the contract, checklist and offer letter", () => {
  it("Scenario 3: neither document states 48 normal hours; both point to the same limits", () => {
    const { contract, offer } = docs(S3);
    const hours = section(offer, "WORKING HOURS");
    expect(hours).not.toMatch(/six days a week|48/);
    expect(hours).toBe("[State the normal working hours and rest day, within the limits in the employment contract: no more than 44 hours a week, and 8 hours a day (or 9 where the Employment Act 1968 allows). The working pattern you entered is above these limits under Part IV of the Employment Act 1968: correct it before sending this letter.] Any work beyond normal hours is overtime, as set out in the employment contract.");
    const c = section(contract, "WORKING HOURS");
    expect(c).not.toMatch(/Normal working hours are as agreed: 8 hours a day, six days a week/);
    expect(c).toMatch(/^Normal working hours are \[state the daily start and end times, working days and rest day, totalling no more than 44 hours a week and within the daily limits below\]/);
    expect(find(S3, "Hours and overtime")!.detail).toContain("The sample contract and offer letter leave normal hours as a placeholder: correct the hours before using either document.");
  });
  it("states the daily limits, breaks, 12-hour maximum, overtime, rest day and s. 37 rest-day pay", () => {
    const c = section(docs(S3).contract, "WORKING HOURS");
    for (const x of [
      "normal hours of work do not exceed 8 hours a day or 44 hours a week",
      "up to 9 hours a day where the Employee works 5 days or fewer a week, or fewer than 8 hours on one or more days",
      "the Employee does not work more than 6 consecutive hours without a period of leisure",
      "work beyond those normal-hours limits at the Employer's request is overtime, paid at not less than 1.5 times the hourly basic rate and limited to 72 hours a month",
      "the Employee does not work more than 12 hours in any one day except in the circumstances the Employment Act 1968 allows",
      "the Employee has 1 rest day a week [state the rest day]",
      "work on a rest day is paid as section 37 of the Employment Act 1968 requires, which depends on who asked for the work and how long it lasts",
      "at the Employer's request, 1 day's pay at the basic rate for work of up to half the normal daily hours, 2 days' pay for work of more than half and up to the normal daily hours",
      "at the Employee's own request, half a day's pay, 1 day's pay, and 1 day's pay plus not less than 1.5 times the hourly basic rate",
    ]) expect(c).toContain(x);
  });
  it("within the limits, the offer letter gives the agreed hours and the Part IV summary; outside Part IV it is unchanged", () => {
    const ok = { ...S3, hours: "8 hours a day, Monday to Friday" };
    expect(section(docs(ok).offer, "WORKING HOURS")).toBe("8 hours a day, Monday to Friday. Part IV of the Employment Act 1968 applies: work beyond normal hours is overtime, paid at not less than 1.5 times the hourly basic rate, and you have 1 rest day a week, as set out in the employment contract.");
    expect(section(docs(S1).offer, "WORKING HOURS")).toBe("8 hours a day, Monday to Friday.");
    expect(sgOfferHours({ ...S1, hours: "8 hours a day, six days a week" })).toBe("8 hours a day, six days a week."); // Part IV does not apply
    expect(sgOfferHours({ ...S1, pay: "SGD 4,000", manual_work: "Not sure (needs Singapore legal review)", hours: "8 hours a day, six days a week" })).toContain("above these limits if Part IV of the Employment Act 1968 applies");
  });
  it("flags a daily pattern above 9 hours even when the week is within 44", () => {
    expect(sgWeeklyHours("10 hours a day, four days a week")).toBe(40);
    expect(sgHoursPatternOver("10 hours a day, four days a week")).toContain("is 10 hours a day, above the daily limit on normal hours");
    expect(sgHoursPatternOver("9 hours a day, Monday to Friday")).toContain("45 hours a week");
    expect(sgHoursPatternOver("8 hours a day, Monday to Friday")).toBeNull();
    expect(sgHoursPatternOver("Flexible hours")).toBeNull();
    const a = { ...S3, hours: "10 hours a day, four days a week" };
    expect(section(docs(a).contract, "WORKING HOURS")).toContain("is 10 hours a day, above the daily limit on normal hours");
    expect(section(docs(a).offer, "WORKING HOURS")).not.toContain("10 hours a day");
  });
  it("unknown Part IV keeps conditional wording and the legal-review warning", () => {
    const c = section(docs({ ...S1, pay: "SGD 4,000", manual_work: "Not sure (needs Singapore legal review)" }).contract, "WORKING HOURS");
    expect(c).toContain("Where Part IV of the Employment Act 1968 applies, normal hours of work do not exceed 8 hours a day or 44 hours a week");
    expect(c).toContain("Where Part IV applies, the Employer will not compel the Employee to work on a rest day");
    expect(c).toContain("[Confirm whether Part IV applies to the Employee:");
  });
});
