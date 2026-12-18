// Singapore MVP hiring scope: employees who are Singapore Citizens or Permanent Residents only.
// Contractors and foreign nationals (work passes, immigration) get an out-of-scope message and
// no checklist or contract. Other countries' hiring flows are unchanged.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";
import { createGldServer } from "../src/gld/server.js";
import type { JsonCompleter } from "../src/gld/ai.js";
import { HiringQuestionPlanner } from "../src/gld/services/hiring_ai.js";
import { hiringChecklist, hiringQuestions, hiringShortAnswer, sampleContract, sgBasicMonthly, singaporeOutOfScope, singaporeScopeMessage, SG_AGE_BANDS, SG_ENTITY_OPTIONS, SG_PAY_QUESTION, SG_RESIDENCY_OPTIONS } from "../src/gld/services/hiring.js";
import { SCENARIOS } from "../src/gld/services/scenarios.js";
import { attachSources, checkMinimumWage, countryLaw, LAW_CHECKED_ON, SG_CPF_BANDS } from "../src/gld/services/country_law.js";
import { createTestCustomer } from "./helpers/accounts.js";

const PW = "a long test password";
const ids = (country: string | null, a: Record<string, string>) => hiringQuestions(country, a).map((q) => q.id);
const CONTRACTOR_ONLY = ["control", "exclusivity", "engagement_term", "equipment", "bir_registered", "tax_registration"];
const EMPLOYEE = { worker_type: "Employee" };
const CITIZEN = { ...EMPLOYEE, sg_residency: "Singapore Citizen" };
const PR = { ...EMPLOYEE, sg_residency: "Singapore Permanent Resident (PR)" };
const FOREIGN = { ...EMPLOYEE, sg_residency: "Neither (foreign national)" };
const SG_CO = { engaging_entity: "Yes, our company is registered in Singapore" };
const hiring = SCENARIOS.hiring!;

describe("Singapore hiring questions (MVP scope)", () => {
  it("asks 'employee?' first, offering only employee or contractor (no 'Not sure' classification route)", () => {
    const [first] = hiringQuestions("Singapore", {});
    expect(first!.id).toBe("worker_type");
    expect(first!.options).toEqual(["Employee", "Independent contractor / freelancer"]);
    expect(first!.required).toBe(true);
    expect(ids("Singapore", {})).toEqual(["worker_type"]);
  });
  it("then asks whether the person is a Singapore Citizen or PR, before any other question", () => {
    const qs = hiringQuestions("Singapore", EMPLOYEE);
    expect(qs.map((q) => q.id)).toEqual(["sg_residency"]);
    expect(qs[0]!.options).toEqual([...SG_RESIDENCY_OPTIONS]);
    expect(qs[0]!.required).toBe(true);
  });
  it("a Citizen gets the employee questions, with no work-permit and no contractor question", () => {
    // Step 2: the "own Singapore company" question comes first (see the Step 2 tests below).
    expect(ids("Singapore", CITIZEN)).toEqual(["engaging_entity"]);
    const got = ids("Singapore", { ...CITIZEN, ...SG_CO });
    expect(got).toEqual(expect.arrayContaining(["role", "pay", "contract_term", "hours"]));
    expect(got).not.toContain("work_permit");
    expect(got).not.toContain("pr_start_month");
    for (const id of CONTRACTOR_ONLY) expect(got).not.toContain(id);
  });
  it("a PR is also asked, optionally, the month PR status began (kept for later CPF guidance; no rate or amount stated)", () => {
    const qs = hiringQuestions("Singapore", PR);
    const pr = qs.find((q) => q.id === "pr_start_month")!;
    expect(pr).toBeDefined();
    expect(pr.required).toBe(false);
    expect(qs[0]!.id).toBe("pr_start_month");
    expect(`${pr.question} ${pr.why}`).not.toMatch(/\d+(?:\.\d+)?\s*%|S?\$\s?\d/);
    expect(qs.map((q) => q.id)).not.toContain("work_permit");
    expect(ids("Singapore", { ...PR, pr_start_month: "March 2025" })).not.toContain("pr_start_month");
  });
  it.each([
    ["a foreign national", FOREIGN, "foreign"],
    ["'not sure' typed as the worker type", { worker_type: "Not sure" }, "unsure"],
  ])("%s: out of scope, and no further question is asked", (_l, a, reason) => {
    expect(singaporeOutOfScope("Singapore", a)).toBe(reason);
    expect(hiringQuestions("Singapore", a)).toEqual([]);
  });
  it("a contractor (freelancer) is in scope: the contractor questions, with no Citizen/PR or work-permit question", () => {
    const a = { worker_type: "Independent contractor / freelancer" };
    expect(singaporeOutOfScope("Singapore", a)).toBeNull();
    const asked = ids("Singapore", a);
    expect(asked).toEqual(expect.arrayContaining(["engaging_entity", "role", "pay", "control", "exclusivity", "engagement_term"]));
    for (const id of ["worker_type", "sg_residency", "pr_start_month", "work_permit", "manual_work", "contract_term", "probation", "hours"]) expect(asked).not.toContain(id);
    // The scope limits on residency and the engaging company are for employees only.
    expect(singaporeOutOfScope("Singapore", { ...a, engaging_entity: "Our company abroad (no local entity)" })).toBeNull();
  });
  it("Citizens and PRs, and unanswered questions, are in scope", () => {
    for (const a of [{}, EMPLOYEE, CITIZEN, PR, { ...PR, pr_start_month: "Not provided" }]) expect(singaporeOutOfScope("Singapore", a)).toBeNull();
  });
  it("other countries keep their questions: 'Not sure', the contractor questions and the work-permit question", () => {
    expect(hiringQuestions("Malaysia", {})[0]!.options).toContain("Not sure");
    expect(ids("Malaysia", { worker_type: "Independent contractor / freelancer" })).toEqual(expect.arrayContaining(["control", "exclusivity", "engagement_term"]));
    expect(ids("Malaysia", EMPLOYEE)).toContain("work_permit");
    expect(ids("India", EMPLOYEE)).not.toContain("sg_residency");
    for (const c of ["Malaysia", "Philippines", "India", null]) expect(singaporeOutOfScope(c, FOREIGN)).toBeNull();
  });
});

describe("Singapore hiring result (MVP scope)", () => {
  it("out of scope: the message only, with no checklist, no contract, no routes and no AI summary", () => {
    for (const [a, reason] of [[FOREIGN, "foreign"], [{ worker_type: "Not sure" }, "unsure"]] as const) {
      const r = hiring.result("Singapore", a, { description: "I want to hire someone in Singapore and send an offer" });
      expect(r.out_of_scope).toBe(true);
      expect(r.short_answer).toBe(singaporeScopeMessage(reason));
      expect(r.checklist).toEqual([]);
      expect(r.drafts).toEqual([]);
      expect(r.engagement_options).toBeNull();
      expect(r.short_answer).toMatch(/Singapore Citizens or Singapore Permanent Residents \(PRs\), and engaging independent contractors \(freelancers\)/);
      expect(r.short_answer).toMatch(/No compliance checklist or contract has been prepared/);
    }
  });
  it("in scope (Citizen or PR employee): checklist and employment contract as before, and no work-permit item", () => {
    for (const a of [CITIZEN, PR]) {
      const r = hiring.result("Singapore", { ...a, role: "Engineer", pay: "SGD 5,000 per month" }, { description: "hire an engineer in Singapore" });
      expect(r.out_of_scope).toBeUndefined();
      expect(r.checklist.length).toBeGreaterThan(0);
      expect(r.drafts[0]!.kind).toBe("employment");
      expect(r.checklist.map((c) => c.topic)).not.toContain("Work permit");
      expect(r.checklist.map((c) => c.topic)).not.toContain("Worker classification");
    }
  });
  it("in scope: no contractor / platform / Employer of Record comparison is shown", () => {
    // Step 2: an Employer of Record, platform/agency or company abroad is now out of scope (tested below).
    for (const engaging_entity of ["Yes, our company is registered in Singapore", "Our company registered in Singapore"]) {
      const r = hiring.result("Singapore", { ...CITIZEN, engaging_entity }, { description: "hire an engineer in Singapore" });
      expect(r.out_of_scope).toBeUndefined();
      expect(r.engagement_options).toBeNull();
    }
  });
  it("other countries keep their engagement routes", () => {
    for (const c of ["Malaysia", "Philippines", "India", "United Kingdom"]) {
      const r = hiring.result(c, { worker_type: "Employee", engaging_entity: "Through an Employer of Record (EOR)" }, { description: "hire someone" });
      expect(r.engagement_options!.routes).toEqual(["Direct contractor", "Contractor platform / agency", "Employer of Record", "Own local entity"]);
      expect(r.engagement_options!.suggested).toBe("Employer of Record");
    }
  });
  it("the checklist adds no CPF or SHG figure that depends on the residency answer", () => {
    const base = hiringChecklist("Singapore", EMPLOYEE);
    expect(hiringChecklist("Singapore", CITIZEN)).toEqual(base);
    // Step 3: a PR hire gets a note on graduated rates in the CPF item, with no rate or amount in it.
    const pr = hiringChecklist("Singapore", { ...PR, pr_start_month: "March 2025" });
    const cpf = (l: typeof base) => l.find((c) => c.topic === "CPF contributions")!;
    // Step 7: a PR hire also gets the IR21 tax clearance reminder (IRAS: non-Singapore Citizen employees only).
    expect(pr.filter((c) => c.topic !== "CPF contributions" && c.topic !== "Tax clearance (Form IR21)")).toEqual(base.filter((c) => c.topic !== "CPF contributions"));
    expect(pr.map((c) => c.topic)).toContain("Tax clearance (Form IR21)");
    expect(base.map((c) => c.topic)).not.toContain("Tax clearance (Form IR21)");
    // Step 13 (M3): the year of PR status is worked out from the month given, so the rates part of the CPF item now differs
    // (graduated rates first in years 1 and 2); the rest of the item is the same as for a Citizen. Rates, not amounts.
    const tail = (d: string) => d.slice(d.indexOf("Lower, phased-in rates"));
    expect(tail(cpf(pr).detail)).toBe(tail(cpf(base).detail));
    expect(cpf(pr).detail).toMatch(/They became a PR in March 2025, so (on .* they are in year 2 of PR status|they have been in the third year of PR status)/);
    expect(cpf(pr).detail).not.toMatch(/S\$\s?\d+(,\d{3})*(\.\d+)? (is|are) (payable|due)/);
  });
  it("the end-of-questions message matches the outcome", () => {
    const ready = hiring.ready as (c: string | null, a: Record<string, string>) => string;
    expect(ready("Singapore", FOREIGN)).toMatch(/outside this service/);
    expect(ready("Singapore", FOREIGN)).not.toMatch(/sample contract/);
    expect(ready("Singapore", CITIZEN)).toMatch(/compliance checklist and a sample contract/);
    expect(ready("Malaysia", FOREIGN)).toMatch(/compliance checklist and a sample contract/);
  });
});

describe("Singapore hiring, Step 2: direct hiring by the customer's own Singapore company only", () => {
  const COMPANY = { ...CITIZEN, ...SG_CO, role: "Engineer", pay: "SGD 6,000 per month", contract_term: "Regular (permanent)", hours: "8 hours a day, Monday to Friday" };
  it("after Citizen/PR, asks one yes/no question about the employing company, with no abroad, EOR or platform option", () => {
    const [entity] = hiringQuestions("Singapore", CITIZEN);
    expect(entity!.id).toBe("engaging_entity");
    expect(entity!.options).toEqual([...SG_ENTITY_OPTIONS]);
    expect(entity!.required).toBe(true);
    expect(JSON.stringify(entity)).not.toMatch(/Employer of Record|EOR|platform|agency|abroad/i);
    // a PR is asked the (optional) PR month first, then the company question
    expect(ids("Singapore", PR)).toEqual(["pr_start_month", "engaging_entity"]);
  });
  it("does not ask the 'for a client' question", () => {
    const got = ids("Singapore", { ...CITIZEN, ...SG_CO });
    expect(got).not.toContain("purpose");
    expect(got).not.toContain("engaging_entity");
    expect(got).toEqual(expect.arrayContaining(["role", "pay", "contract_term", "hours"]));
  });
  it.each([
    ["no Singapore entity", "No, our company has no Singapore entity", "no_entity", /company that has no Singapore entity is outside this service/],
    ["a company abroad (earlier option)", "Our company abroad (no local entity)", "no_entity", /company that has no Singapore entity is outside this service/],
    ["an Employer of Record (earlier option)", "Through an Employer of Record (EOR)", "not_direct", /Employer of Record, an agency or a platform is outside this service/],
    ["a platform or agency (earlier option)", "Through a contractor management platform or agency", "not_direct", /Employer of Record, an agency or a platform is outside this service/],
  ])("%s: out of scope, no further question, and nothing prepared", (_l, engaging_entity, reason, msg) => {
    const a = { ...CITIZEN, engaging_entity };
    expect(singaporeOutOfScope("Singapore", a)).toBe(reason);
    expect(hiringQuestions("Singapore", a)).toEqual([]);
    const r = hiring.result("Singapore", a, { description: "hire someone in Singapore" });
    expect(r.out_of_scope).toBe(true);
    expect(r.short_answer).toMatch(msg);
    expect(r.short_answer).toMatch(/company registered in Singapore hiring a Singapore Citizen or Singapore Permanent Resident \(PR\) directly/);
    expect(r.checklist).toEqual([]);
    expect(r.drafts).toEqual([]);
    expect(r.engagement_options).toBeNull();
  });
  it("in scope: the short answer, checklist and contract never mention an Employer of Record, a platform or an agency", () => {
    for (const extra of [{}, { purpose: "For a client of ours" }] as Record<string, string>[]) { // an older matter may still hold the 'for a client' answer
      const a = { ...COMPANY, ...extra };
      const r = hiring.result("Singapore", a, { description: "hire an engineer in Singapore and send an offer" });
      const text = JSON.stringify([r.short_answer, r.checklist, r.drafts, r.next_steps, r.attorney_message]);
      // (the SDL collector, the "Skills and Workforce Development Agency", is not an engagement route)
      expect(text.replace(/Skills and Workforce Development Agency/g, "")).not.toMatch(/Employer of Record|\bEOR\b|platform|agency/i);
      expect(r.checklist.map((c) => c.topic)).not.toContain("Engaging for a client");
      expect(r.checklist.map((c) => c.topic)).not.toContain("Engaging entity");
      expect(hiringShortAnswer("Singapore", a)).toMatch(/Your Singapore company employs them directly/); // Step 7 Singapore wording
      expect(sampleContract("Singapore", a).text).toMatch(/a company organised under the laws of Singapore/);
    }
  });
  it("other countries keep the four engaging-entity options and the 'for a client' question", () => {
    for (const c of ["Malaysia", "Philippines", "India", "United Kingdom"]) {
      const qs = hiringQuestions(c, { worker_type: "Employee" });
      expect(qs.find((q) => q.id === "engaging_entity")!.options).toHaveLength(4);
      expect(qs.map((q) => q.id)).toContain("purpose");
      expect(singaporeOutOfScope(c, { worker_type: "Employee", engaging_entity: "Through an Employer of Record (EOR)" })).toBeNull();
    }
    const client = hiringChecklist("Malaysia", { worker_type: "Employee", purpose: "For a client of ours" });
    expect(client.map((c) => c.topic)).toContain("Engaging for a client");
  });
});

describe("Singapore checklist, Step 3: local employee items, CPF, SDL and SHG reminders", () => {
  const IN_SCOPE = { ...CITIZEN, ...SG_CO, role: "Engineer", pay: "SGD 6,000 per month", contract_term: "Regular (permanent)", hours: "8 hours a day, Monday to Friday" };
  const list = (a: Record<string, string>) => attachSources("Singapore", hiringChecklist("Singapore", a));
  const find = (a: Record<string, string>, topic: string) => list(a).find((c) => c.topic === topic);
  it("has no work-pass item and no work-pass criteria", () => {
    const l = list(IN_SCOPE);
    expect(l.map((c) => c.topic)).not.toContain("Work pass for foreign employees");
    expect(JSON.stringify(l)).not.toMatch(/COMPASS|S Pass \(from|minimum qualifying salary/i);
  });
  it("keeps the Local Qualifying Salary only as a condition for firms that also employ foreign workers", () => {
    // Step 7: renamed from "Minimum wage"; the LQS is stated on MOM's gross-wage basis; source is MOM's LQS page.
    const wage = find(IN_SCOPE, "Progressive Wage Model and Local Qualifying Salary")!;
    expect(wage.detail).toMatch(/If your company also employs foreign workers .*at least the Local Qualifying Salary to all other local employees: from 1 July 2026, S\$1,800 gross a month for full-time employees \(35 to 44 hours a week\) or S\$10\.50 gross an hour for part-time employees \(under 35 hours a week\)/);
    expect(wage.source!.url).toBe("https://www.mom.gov.sg/employment-practices/progressive-wage-model/local-qualifying-salary");
    const low = find({ ...IN_SCOPE, pay: "SGD 1,500 per month" }, "Progressive Wage Model and Local Qualifying Salary")!;
    expect(low.status).toBe("check"); // not "risk": it matters only if the firm employs foreign workers
    expect(low.detail).toMatch(/is below S\$1,800: if your company employs foreign workers, check the employee's gross monthly wages, not just the basic salary, against the Local Qualifying Salary/);
  });
  it("CPF: 2026 rates by age (lower for older employees), the 2027 change, the wage ceilings, and no calculation", () => {
    const cpf = find(IN_SCOPE, "CPF contributions")!;
    expect(cpf.status).toBe("required");
    expect(cpf.detail).not.toMatch(/higher rates apply to older/);
    for (const x of ["age 55 and below, 17% from you and 20% from the employee", "above 55 to 60, 16% and 18%", "above 60 to 65, 12.5% and 12.5%", "above 65 to 70, 9% and 7.5%", "above 70, 7.5% and 5%",
      "from 1 January 2027 (above 55 to 60: 16.5% and 19%; above 60 to 65: 13% and 13%)", "up to S$8,000 a month", "S$102,000 a year minus the Ordinary Wages subject to CPF", "this checklist does not calculate it"]) expect(cpf.detail).toContain(x);
    expect(cpf.source!.url).toBe("https://www.cpf.gov.sg/employer/employer-obligations/how-much-cpf-contributions-to-pay");
    // a Citizen hire gets no PR note
    expect(cpf.detail).not.toMatch(/PR status/);
  });
  it("CPF for a PR: graduated rates in the first two years, the joint application, and the PR month if given", () => {
    const pr = { ...IN_SCOPE, sg_residency: "Singapore Permanent Resident (PR)" };
    // Step 13 (M3): no month means no guess; a month given is turned into the year of PR status (detailed tests in gld_step13_sg_medium_fixes).
    expect(find(pr, "CPF contributions")!.detail).toMatch(/You did not give the month they became a PR, so GLD has not worked out which year of PR status, or which rate, applies\..*Confirm the date they became a PR\. You and the employee may jointly apply to CPF Board/);
    expect(find({ ...pr, pr_start_month: "March 2025" }, "CPF contributions")!.detail).toMatch(/They became a PR in March 2025, so (on .* they are in year 2 of PR status|they have been in the third year of PR status)/);
  });
  it("SDL: a required reminder with the CPF Board figures and source, statute flagged for lawyer confirmation", () => {
    const sdl = find(IN_SCOPE, "Skills Development Levy (SDL)")!;
    expect(sdl.status).toBe("required");
    expect(sdl.detail).toMatch(/0\.25% of each employee's monthly total wages, at least S\$2 \(wages below S\$800\) and at most S\$11\.25 \(wages above S\$4,500\)/);
    expect(sdl.basis).toMatch(/to be confirmed by a Singapore lawyer/);
    expect(sdl.source!.url).toBe("https://www.cpf.gov.sg/employer/employer-obligations/skills-development-levy");
  });
  it("SHG: a reminder only; no race or religion question, no amount, flagged for lawyer confirmation", () => {
    const shg = find(IN_SCOPE, "Self-help group contributions")!;
    expect(shg.status).toBe("check");
    expect(shg.detail).toMatch(/GLD does not ask for race or religion and does not work out the amount/);
    expect(shg.detail).not.toMatch(/\$\s?\d/);
    expect(shg.basis).toMatch(/to be confirmed by a Singapore lawyer/);
    expect(shg.source!.url).toBe("https://www.cpf.gov.sg/employer/employer-obligations/contributions-to-self-help-groups");
    const asked = [...ids("Singapore", CITIZEN), ...ids("Singapore", { ...CITIZEN, ...SG_CO }), ...ids("Singapore", { ...PR, ...SG_CO })];
    expect(asked.join(" ")).not.toMatch(/race|religion|ethnic/i);
  });
  it("Singapore items carry the 2026-12-16 check date; other countries keep theirs", () => {
    // Step 4 re-checked hours and work injury on 2026-12-17; Step 7 re-checked or added the items below on 2026-12-17.
    // Step 13 re-checked "Ending employment" and "Self-help group contributions" on 2026-12-17.
    const RECHECKED = ["Hours and overtime", "Work injury compensation insurance", "Progressive Wage Model and Local Qualifying Salary", "Written key employment terms", "Salary payment", "CPF contributions", "Leave and holidays", "Employment income reporting to IRAS", "Ending employment", "Self-help group contributions"];
    expect(new Set(list(IN_SCOPE).filter((c) => !RECHECKED.includes(c.topic)).map((c) => c.checked_on))).toEqual(new Set(["2026-12-16"]));
    expect(new Set(list(IN_SCOPE).filter((c) => RECHECKED.includes(c.topic)).map((c) => c.checked_on))).toEqual(new Set(["2026-12-17"]));
    expect(list(IN_SCOPE).filter((c) => RECHECKED.includes(c.topic))).toHaveLength(RECHECKED.length);
    const my = attachSources("Malaysia", hiringChecklist("Malaysia", { worker_type: "Employee" }));
    expect(new Set(my.map((c) => c.checked_on))).toEqual(new Set([LAW_CHECKED_ON]));
  });
});

describe("Singapore employment inputs, Step 4: basic salary, manual work, CPF age band", () => {
  const BASE = { ...CITIZEN, ...SG_CO, role: "Technician", work_location: "At our office in Singapore" };
  const qids = (a: Record<string, string>) => hiringQuestions("Singapore", a).map((q) => q.id);
  const item = (a: Record<string, string>, topic: string) => attachSources("Singapore", hiringChecklist("Singapore", a)).find((c) => c.topic === topic)!;
  const ALL_BANDS = "age 55 and below, 17% from you and 20% from the employee; above 55 to 60, 16% and 18%; above 60 to 65, 12.5% and 12.5%; above 65 to 70, 9% and 7.5%; above 70, 7.5% and 5%";

  it("asks for the basic monthly salary with the approved wording, and reads it only when it is reliable", () => {
    const pay = hiringQuestions("Singapore", BASE).find((q) => q.id === "pay")!;
    expect(pay.question).toBe("What will the basic monthly salary be, in SGD (before allowances, overtime and bonuses)?");
    expect(pay.question).toBe(SG_PAY_QUESTION);
    expect(pay.required).toBe(true);
    for (const [p, n] of [["SGD 2,600", 2600], ["S$6,000", 6000], ["6000", 6000], ["SGD 6,000 per month", 6000]] as const) expect(sgBasicMonthly({ pay: p })).toBe(n);
    for (const p of ["$6,000", "USD 4,000", "SGD 60,000 a year", "SGD 15 per hour", "Not provided", "about the market rate"]) expect(sgBasicMonthly({ pay: p })).toBeNull();
    // other countries keep their pay question
    expect(hiringQuestions("Malaysia", { worker_type: "Employee" }).find((q) => q.id === "pay")!.question).toMatch(/^How much will you pay/);
  });

  it("asks the manual-work question only above S$2,600, or when the salary can't be read", () => {
    expect(qids(BASE)).not.toContain("manual_work"); // salary not yet answered
    for (const pay of ["SGD 2,600", "SGD 1,800", "2600", "SGD 2,600 per month"]) expect(qids({ ...BASE, pay })).not.toContain("manual_work");
    for (const pay of ["SGD 2,601", "SGD 4,000", "SGD 9,000", "$6,000", "SGD 60,000 a year", "Not provided"]) {
      const q = hiringQuestions("Singapore", { ...BASE, pay }).find((x) => x.id === "manual_work")!;
      // Step 13 (M6): the question follows the Employment Act's one-half test, drivers and supervisors; "Not sure" routes to legal review.
      expect(q.question).toMatch(/^Will manual work take up half or more of the employee's working time in any month\?/);
      expect(q.options).toEqual(["Yes", "No", "Not sure (needs Singapore legal review)"]);
      expect(qids({ ...BASE, pay })[0]).toBe("manual_work"); // straight after the salary
    }
    expect(qids({ ...BASE, pay: "SGD 4,000", manual_work: "No" })).not.toContain("manual_work");
    for (const c of ["Malaysia", "Philippines", "India"]) expect(hiringQuestions(c, { worker_type: "Employee", pay: "9,000 per month" }).map((q) => q.id)).not.toContain("manual_work");
  });

  it("asks for an optional CPF age band, and never for a date of birth, NRIC or FIN", () => {
    const q = hiringQuestions("Singapore", { ...BASE, pay: "SGD 2,000" }).find((x) => x.id === "sg_age_band")!;
    expect(q.question).toBe("Which CPF age band will the employee be in?");
    expect(q.options).toEqual(["55 or below", "Above 55 to 60", "Above 60 to 65", "Above 65 to 70", "Above 70", "Prefer not to say"]);
    expect(q.options).toEqual([...SG_AGE_BANDS]);
    expect(q.required).toBe(false);
    const all = [{ ...BASE }, { ...BASE, pay: "SGD 4,000" }, { ...PR, ...SG_CO, pay: "SGD 4,000" }].flatMap((a) => hiringQuestions("Singapore", a));
    for (const x of all) {
      expect(x.id).not.toMatch(/birth|dob|nric|fin\b|race|religion/i);
      expect(x.question).not.toMatch(/date of birth|\bNRIC\b|\bFIN\b|race|religion/i);
    }
    expect(hiringQuestions("Malaysia", { worker_type: "Employee", pay: "RM 3,000" }).map((x) => x.id)).not.toContain("sg_age_band");
  });

  it("Part IV: thresholds on basic monthly salary, the manager/executive caveat, and the salary entered", () => {
    const h = (a: Record<string, string>) => item({ ...BASE, ...a }, "Hours and overtime");
    const base = h({});
    expect(base.status).toBe("check");
    // Step 13 (M6): the Employment Act's definition of a workman (s. 2), including the one-half proviso, replaces "mainly manual labour".
    expect(base.detail).toMatch(/covers a workman earning a basic monthly salary of S\$4,500 or less, and an employee who is not a workman, and not in a managerial or executive position, earning a basic monthly salary of S\$2,600 or less/);
    expect(base.detail).toMatch(/treated as a workman unless their work as a workman never amounts to half or more of their working time in a salary period/);
    expect(base.detail).toMatch(/Basic salary excludes overtime, bonuses, annual wage supplement, productivity incentive payments, reimbursements for special expenses and all allowances/);
    expect(base.detail).toMatch(/MOM's guidance indicates that managers and executives are outside Part IV: check how this applies to the role/);
    expect(base.detail).not.toMatch(/limits normal hours to 44 a week/);
    expect(base.basis).toMatch(/manager and executive wording, and how the workman definition applies to a role with mixed duties, are pending lawyer review/);
    expect(base.source!.url).toBe("https://www.mom.gov.sg/employment-practices/hours-of-work-overtime-and-rest-days");
    // Step 5: a missing salary is named as such, and the customer is asked to verify it.
    expect(base.detail).toMatch(/No basic monthly salary was given: verify the employee's basic monthly salary and check it against these thresholds\.$/);
    expect(h({ pay: "SGD 2,600" }).detail).toMatch(/\(S\$2,600\) is within both thresholds, so Part IV applies unless the role is a manager or executive role outside it\.$/);
    expect(h({ pay: "SGD 4,000", manual_work: "Yes" }).detail).toMatch(/\(S\$4,000\) is within the S\$4,500 threshold for a workman: as you said manual work takes up half or more of the working time \(or the role is otherwise a workman's\), Part IV applies/);
    expect(h({ pay: "SGD 4,000", manual_work: "No" }).detail).toMatch(/\(S\$4,000\) is above the S\$2,600 threshold .*Part IV does not apply/);
    expect(h({ pay: "SGD 4,000", manual_work: "Not sure" }).detail).toMatch(/applies only if the employee is a workman under the Employment Act .*Needs Singapore legal review: GLD has not decided whether Part IV applies/);
    expect(h({ pay: "SGD 4,500", manual_work: "Yes" }).detail).toMatch(/within the S\$4,500 threshold for a workman/);
    for (const manual_work of ["Yes", "No", "Not sure"]) expect(h({ pay: "SGD 4,501", manual_work }).detail).toMatch(/\(S\$4,501\) is above both thresholds, so Part IV does not apply/);
    for (const x of [h({}), h({ pay: "SGD 4,000", manual_work: "Yes" }), h({ pay: "SGD 9,000", manual_work: "No" })]) expect(x.status).toBe("check");
  });

  it("work injury insurance: manual at any salary, non-manual at S$2,600 basic or less, and no assumption for 'Not sure'", () => {
    const w = (a: Record<string, string>) => item({ ...BASE, ...a }, "Work injury compensation insurance");
    const rule = /all employees doing manual work, whatever their salary, and for employees doing non-manual work who earn S\$2,600 or less a month/;
    const topics = hiringChecklist("Singapore", { ...BASE, pay: "SGD 2,000" }).map((c) => c.topic);
    expect(topics.indexOf("Work injury compensation insurance")).toBe(topics.indexOf("Hours and overtime") + 1);
    const manual = w({ pay: "SGD 9,000", manual_work: "Yes" });
    expect(manual.status).toBe("required");
    expect(manual.detail).toMatch(rule);
    expect(manual.detail).toMatch(/manual work takes up half or more of the working time, buy this insurance/);
    expect(manual.source!.url).toBe("https://www.mom.gov.sg/workplace-safety-and-health/work-injury-compensation/work-injury-compensation-insurance");
    expect(manual.basis).toMatch(/meaning of manual work .* is pending lawyer review/);
    const low = w({ pay: "SGD 2,600" });
    expect(low.status).toBe("required");
    expect(low.detail).toMatch(/\(S\$2,600\), the insurance is compulsory whether or not the job is manual work/);
    const nonManual = w({ pay: "SGD 4,000", manual_work: "No" });
    expect(nonManual.status).toBe("check");
    // Step 13 (M6): a "No" answer no longer rules the insurance out outright; any manual work is flagged for a lawyer.
    expect(nonManual.detail).toMatch(/will not take up half or more of the working time and the basic monthly salary you entered \(S\$4,000\) is above S\$2,600, this requirement may not cover the employee; if the role involves any manual work, check with a Singapore lawyer/);
    for (const a of [{ pay: "SGD 4,000", manual_work: "Not sure" }, { pay: "Not provided", manual_work: "Not sure" }, { pay: "SGD 4,000" }] as Record<string, string>[]) {
      const x = w(a);
      expect(x.status).toBe("check");
      expect(x.detail).toMatch(/check whether the job involves manual work/i);
      expect(x.detail).not.toMatch(/buy this insurance|does not cover the employee/);
    }
    expect(w({ pay: "Not provided", manual_work: "No" }).detail).toMatch(/compulsory only if the basic monthly salary is S\$2,600 or less\. No basic monthly salary was given: verify the employee's basic monthly salary\./);
    for (const c of ["Malaysia", "Philippines", "India"]) expect(hiringChecklist(c, { worker_type: "Employee", pay: "9,000 per month" }).map((x) => x.topic)).not.toContain("Work injury compensation insurance");
  });

  it("CPF: the band table matches the all-bands wording, and each band shows only its own 2026 and 2027 rates", () => {
    const profile = countryLaw("Singapore")!.employee.find((p) => p.topic === "CPF contributions")!.detail;
    expect(profile).toContain(ALL_BANDS);
    expect(SG_CPF_BANDS.map((b) => `${b.text}, ${b.y2026[0]}% ${b === SG_CPF_BANDS[0] ? "from you and " : "and "}${b.y2026[1]}%${b === SG_CPF_BANDS[0] ? " from the employee" : ""}`).join("; ")).toBe(ALL_BANDS);
    const cpf = (sg_age_band: string) => item({ ...BASE, pay: "SGD 5,000", sg_age_band }, "CPF contributions").detail;
    const expected: Record<string, [string, string | null, string | null]> = {
      "55 or below": ["17% from you and 20% from the employee (37% in total)", null, "55th"],
      "Above 55 to 60": ["16% from you and 18% from the employee (34% in total)", "16.5% from you and 19% from the employee (35.5% in total)", "60th"],
      "Above 60 to 65": ["12.5% from you and 12.5% from the employee (25% in total)", "13% from you and 13% from the employee (26% in total)", "65th"],
      "Above 65 to 70": ["9% from you and 7.5% from the employee (16.5% in total)", null, "70th"],
      "Above 70": ["7.5% from you and 5% from the employee (12.5% in total)", null, null],
    };
    for (const [band, [y26, y27, next]] of Object.entries(expected)) {
      const d = cpf(band);
      expect(d).toContain(`For the CPF age band you selected (${band.charAt(0).toLowerCase() + band.slice(1)}), CPF Board's rate from 1 January 2026, for monthly wages above S$750, is ${y26}`);
      expect(d).toContain(y27 ? `From 1 January 2027 it rises to ${y27}.` : "CPF Board's 2027 rate table keeps the same rate.");
      if (next) expect(d).toContain(`When the employee reaches their ${next} birthday, the next age band's rates apply from the first day of the month after that birthday.`);
      else expect(d).not.toMatch(/birthday/);
      expect(d).not.toContain(ALL_BANDS); // only this band
      for (const keep of ["above S$50 in a month", "Lower, phased-in rates apply to monthly wages up to S$750", "S$102,000 a year minus the Ordinary Wages subject to CPF", "this checklist does not calculate it"]) expect(d).toContain(keep);
    }
  });

  it("CPF: 'Prefer not to say' or no answer keeps the all-bands guidance unchanged", () => {
    const plain = item({ ...BASE, pay: "SGD 5,000" }, "CPF contributions").detail;
    expect(plain).toBe(countryLaw("Singapore")!.employee.find((p) => p.topic === "CPF contributions")!.detail);
    expect(plain).toContain(ALL_BANDS);
    expect(item({ ...BASE, pay: "SGD 5,000", sg_age_band: "Prefer not to say" }, "CPF contributions").detail).toBe(plain);
    expect(item({ ...BASE, pay: "SGD 5,000", sg_age_band: "Not provided" }, "CPF contributions").detail).toBe(plain);
  });

  it("CPF: the S$8,000 Ordinary Wage ceiling reminder appears only when the basic salary is above it", () => {
    const d = (pay: string) => item({ ...BASE, pay, manual_work: "No" }, "CPF contributions").detail;
    expect(d("SGD 9,000")).toMatch(/The basic monthly salary you entered \(S\$9,000\) is above the S\$8,000 Ordinary Wage ceiling, so CPF on Ordinary Wages is payable only up to S\$8,000 a month\.$/);
    for (const pay of ["SGD 8,000", "SGD 5,000", "$9,000", "Not provided"]) expect(d(pay)).not.toMatch(/you entered .* above the S\$8,000/);
  });

  it("PR: the graduated-rate note stays, after the band and ceiling wording", () => {
    const pr = { ...PR, ...SG_CO, role: "Engineer", pay: "SGD 9,000", manual_work: "No", sg_age_band: "Above 55 to 60", pr_start_month: "March 2025" };
    const d = item(pr, "CPF contributions").detail;
    // Step 13 (M3): the year of PR status comes first, with that band's graduated rate in years 1 and 2; the ceiling wording still follows.
    expect(d).toMatch(/They became a PR in March 2025, so (on .* they are in year 2 of PR status.*\(above 55 to 60\).*the year 2 rate is 6% from you and 12\.5% from the employee|they have been in the third year of PR status.*16(\.5)?% from you and 1[89]% from the employee).*above the S\$8,000 Ordinary Wage ceiling/);
    // the optional PR month question is unchanged
    const month = hiringQuestions("Singapore", PR).find((q) => q.id === "pr_start_month")!;
    expect(month.required).toBe(false);
    expect(month.question).toBe("In which month and year did they become a Singapore PR (for example, March 2025)?");
    expect(month.options).toBeUndefined();
  });

  it("LQS: same threshold and status as before, read from the salary entered, with the basis flagged for lawyer review", () => {
    const low = checkMinimumWage("Singapore", "SGD 1,500", null)!;
    expect(low.verdict).toBe("maybe");
    expect(low.floor).toBe("S$1,800 a month"); // Step 5: S$ formatting; the threshold itself is unchanged
    // Step 7: MOM's LQS page states the LQS on gross wages; only the allowance components remain pending lawyer review.
    expect(low.detail).toContain("The pay you entered (S$1,500) is below S$1,800: if your company employs foreign workers, check the employee's gross monthly wages, not just the basic salary, against the Local Qualifying Salary.");
    expect(low.detail).toMatch(/Which allowances count towards gross wages is pending lawyer review\.$/);
    expect(low.detail).not.toMatch(/measured on basic salary or on total monthly pay/);
    expect(checkMinimumWage("Singapore", "SGD 1,800", null)!.verdict).toBe("unknown");
    expect(item({ ...BASE, pay: "SGD 1,500" }, "Progressive Wage Model and Local Qualifying Salary").status).toBe("check");
  });
});

describe("Singapore hiring with an AI question planner", () => {
  const contractorAi: JsonCompleter = async () => JSON.stringify({ done: false, questions: [{ id: "control", question: "Who controls the work?", why: "It decides the status.", required: true }, { id: "work_permit", question: "Do they need a work pass?", why: "Foreigners need one.", required: true }] });
  it("uses the rules questions for Singapore, so the scope questions come first and the AI cannot add contractor or work-permit questions", async () => {
    const planner = new HiringQuestionPlanner({ engine: "gemini", complete: contractorAi });
    const sg = await planner.plan({ description: "hire someone in Singapore", country: "Singapore", answers: {} });
    expect(sg.engine).toBe("rules");
    expect(sg.questions.map((q) => q.id)).toEqual(["worker_type"]);
    const sgCitizen = await planner.plan({ description: "hire someone in Singapore", country: "Singapore", answers: CITIZEN });
    expect(sgCitizen.questions.map((q) => q.id)).not.toContain("control");
    expect(sgCitizen.questions.map((q) => q.id)).not.toContain("work_permit");
  });
  it("other countries still use the AI's questions", async () => {
    const ph = await new HiringQuestionPlanner({ engine: "gemini", complete: contractorAi }).plan({ description: "hire someone in the Philippines", country: "Philippines", answers: { worker_type: "Employee" } });
    expect(ph.engine).toBe("gemini");
    expect(ph.questions.map((q) => q.id)).toEqual(["control", "work_permit"]);
  });
});

describe("Singapore hiring over HTTP", () => {
  const clock = new Date("2026-12-15T09:00:00Z");
  let p: Platform;
  let server: Server;
  let base: string;
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-gld-request": "1" } : {}), ...(cookie ? { cookie } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    return { status: res.status, body: (await res.json()) as any };
  };
  const run = async (script: Record<string, string>) => {
    const created = await call("POST", "/matters", { description: "I want to hire someone in Singapore" });
    expect(created.status).toBe(201);
    let m = created.body;
    expect(m.triage.country).toBe("Singapore");
    const asked: string[] = [];
    for (let i = 0; i < 25 && m.triage.missing_info.length; i++) {
      const q = m.triage.missing_info[0];
      asked.push(q.id);
      m = (await call("POST", `/matters/${m.id}/answers`, { answers: { [q.id]: script[q.id] ?? "Not provided" } })).body;
    }
    expect(m.triage.missing_info).toEqual([]);
    return { m, asked };
  };
  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    seedNetwork(p);
    server = createGldServer({ platform: p, demo: false, bench: false, signup: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    createTestCustomer(p, { organisation: "SG Hiring Org", country: "Singapore", name: "SG Hirer", email: "sghire@org.example", password: PW });
    expect((await call("POST", "/auth/login", { email: "sghire@org.example", password: PW })).status).toBe(200);
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("a Citizen employee: scope questions first, no contractor or work-permit question, then the checklist and contract", async () => {
    const { m, asked } = await run({ worker_type: "Employee", sg_residency: "Singapore Citizen", engaging_entity: "Yes, our company is registered in Singapore", role: "Software engineer", work_location: "At our office in Singapore", pay: "SGD 6,000 per month", contract_term: "Regular (permanent)", hours: "8 hours a day, Monday to Friday" });
    expect(asked.slice(0, 3)).toEqual(["worker_type", "sg_residency", "engaging_entity"]);
    expect(asked).not.toContain("work_permit");
    expect(asked).not.toContain("purpose");
    for (const id of CONTRACTOR_ONLY) expect(asked).not.toContain(id);
    expect(m.chat.at(-1).text).toMatch(/compliance checklist and a sample contract/);
    const a = (await call("POST", `/matters/${m.id}/analyse`)).body.answer;
    expect(a.sample_contract.kind).toBe("employment");
    expect(a.compliance_checklist.length).toBeGreaterThan(0);
    expect(a.compliance_checklist.map((c: any) => c.topic)).not.toContain("Work permit");
    expect(a.engagement_options).toBeNull();
    expect(a.out_of_scope).toBeUndefined();
    expect(m.triage.document_request.issue).toBe("hiring"); // the page titles the checklist "Compliance checklist" for hiring
    // Step 4: S$6,000 basic is above S$2,600, so manual work is asked (answered "Not provided" here), then the optional age band.
    const i = asked.indexOf("pay");
    expect(asked.slice(i, i + 3)).toEqual(["pay", "manual_work", "sg_age_band"]);
    const topics = a.compliance_checklist.map((c: any) => c.topic);
    expect(topics).toContain("Work injury compensation insurance");
    expect(a.compliance_checklist.find((c: any) => c.topic === "Work injury compensation insurance").status).toBe("check");
    expect(a.compliance_checklist.find((c: any) => c.topic === "CPF contributions").detail).toContain("age 55 and below, 17% from you and 20% from the employee; above 55 to 60");
  });
  it("a Citizen on S$2,400 basic: no manual-work question, compulsory insurance, the age band narrows the CPF rates", async () => {
    const { m, asked } = await run({ worker_type: "Employee", sg_residency: "Singapore Citizen", engaging_entity: "Yes, our company is registered in Singapore", role: "Admin assistant", work_location: "At our office in Singapore", pay: "SGD 2,400", sg_age_band: "Above 60 to 65", contract_term: "Regular (permanent)", hours: "8 hours a day, Monday to Friday" });
    expect(asked).not.toContain("manual_work");
    expect(asked).toContain("sg_age_band");
    expect(m.triage.facts.find((f: any) => f.key === "sg_age_band")?.label).toBe("CPF age band");
    const a = (await call("POST", `/matters/${m.id}/analyse`)).body.answer;
    const by = (t: string) => a.compliance_checklist.find((c: any) => c.topic === t);
    expect(by("Work injury compensation insurance").status).toBe("required");
    expect(by("Hours and overtime").detail).toMatch(/\(S\$2,400\) is within both thresholds/);
    expect(by("CPF contributions").detail).toMatch(/\(above 60 to 65\), CPF Board's rate from 1 January 2026, for monthly wages above S\$750, is 12\.5% from you and 12\.5% from the employee \(25% in total\)\. From 1 January 2027 it rises to 13% from you and 13% from the employee \(26% in total\)/);
    expect(by("CPF contributions").detail).not.toContain("age 55 and below, 17%");
  });
  it("a PR employee: the PR start month is asked (optional) and recorded as a fact", async () => {
    const { m, asked } = await run({ worker_type: "Employee", sg_residency: "Singapore Permanent Resident (PR)", pr_start_month: "March 2025", engaging_entity: "Yes, our company is registered in Singapore", role: "Analyst", pay: "SGD 5,000 per month", manual_work: "No", sg_age_band: "55 or below" });
    expect(asked.slice(0, 3)).toEqual(["worker_type", "sg_residency", "pr_start_month"]);
    expect(m.triage.facts.find((f: any) => f.key === "pr_start_month")?.value).toBe("March 2025");
    expect(m.triage.facts.find((f: any) => f.key === "manual_work")?.label).toBe("Manual work half or more of the time");
    const a = (await call("POST", `/matters/${m.id}/analyse`)).body.answer;
    expect(a.sample_contract.kind).toBe("employment");
    // Step 4: band-specific CPF wording, the PR note, and the non-manual insurance outcome
    const by = (t: string) => a.compliance_checklist.find((c: any) => c.topic === t);
    // Step 13 (M3): PR since March 2025 is in year 2 until 31 March 2027 (graduated 9% and 15%), then on full rates.
    expect(by("CPF contributions").detail).toMatch(/became a PR in March 2025, so (on .* they are in year 2 of PR status.*\(55 or below\).*9% from you and 15% from the employee \(24% in total\).*17% from you and 20% from the employee \(37% in total\)|they have been in the third year of PR status.*17% from you and 20% from the employee \(37% in total\))/);
    expect(by("Work injury compensation insurance").status).toBe("check");
    expect(by("Hours and overtime").detail).toMatch(/Part IV does not apply/);
  });
  it("a freelancer: the contractor questions, a Singapore checklist and an Independent Contractor Agreement (Singapore)", async () => {
    const created = await call("POST", "/matters", { description: "I want to offer a freelancer in Singapore" });
    let m = created.body;
    expect(m.answers.worker_type).toBe("Independent contractor / freelancer");
    const script: Record<string, string> = { engaging_entity: "Our company registered in Singapore", purpose: "For our own business", role: "Freelance graphic designer", work_location: "Remote, from home", pay: "SGD 3,000 per project", control: "They decide; we only agree the deliverables", exclusivity: "Yes, other clients too", engagement_term: "A defined project with an end date", equipment: "The contractor", personal_data: "No", ip: "Yes" };
    const asked: string[] = [];
    for (let i = 0; i < 25 && m.triage.missing_info.length; i++) { const q = m.triage.missing_info[0]; asked.push(q.id); m = (await call("POST", `/matters/${m.id}/answers`, { answers: { [q.id]: script[q.id] ?? "Not provided" } })).body; }
    expect(asked).not.toContain("worker_type");
    expect(asked).not.toContain("sg_residency");
    expect(m.chat.at(-1).text).toMatch(/compliance checklist and a sample contract/);
    const a = (await call("POST", `/matters/${m.id}/analyse`)).body.answer;
    expect(a.out_of_scope).toBeUndefined();
    expect(a.sample_contract).toMatchObject({ kind: "contractor", title: "Independent Contractor Agreement (Singapore)" });
    expect(a.sample_contract.text).toMatch(/MediSave/);
    expect(a.sample_contract.text).toMatch(/Income Tax Act 1947/);
    expect(a.sample_contract.text).toMatch(/governed by the laws of Singapore/);
    expect(a.additional_drafts.map((d: any) => d.title)).toEqual(["Offer of Engagement – Independent Contractor"]);
    const topics = a.compliance_checklist.map((c: any) => c.topic);
    expect(topics).toEqual(expect.arrayContaining(["Contractor status in practice", "Tax", "Ownership of work product"]));
    expect(topics).not.toContain("CPF contributions");
    expect(a.short_answer).toMatch(/statutory leave doesn't apply to a genuine contractor/);
    expect(a.short_answer).not.toMatch(/statutory leave and statutory leave/);
    expect(a.next_steps.join(" ")).not.toMatch(/employment contract|NOT READY/);
  });
  it.each([
    ["a foreign national", { worker_type: "Employee", sg_residency: "Neither (foreign national)" }, ["worker_type", "sg_residency"]],
    ["a company with no Singapore entity", { worker_type: "Employee", sg_residency: "Singapore Citizen", engaging_entity: "No, our company has no Singapore entity" }, ["worker_type", "sg_residency", "engaging_entity"]],
  ])("%s: stops after the scope question, says it is out of scope, and prepares no checklist or contract", async (_l, script, expectedAsked) => {
    const { m, asked } = await run(script);
    expect(asked).toEqual(expectedAsked);
    expect(m.chat.at(-1).text).toMatch(/outside this service/);
    expect(m.chat.at(-1).text).not.toMatch(/sample contract/);
    const a = (await call("POST", `/matters/${m.id}/analyse`)).body.answer;
    expect(a.compliance_checklist).toEqual([]);
    expect(a.sample_contract).toBeNull();
    expect(a.additional_drafts).toEqual([]);
    expect(a.engagement_options).toBeNull();
    expect(a.short_answer).toMatch(/Singapore Citizens? or Singapore Permanent Residents? \(PRs?\)/) // Step 2: the company-scope message words it in the singular;
    expect(a.executive_summary).toBe(a.short_answer);
    expect(a.next_steps).toEqual(["Consult a qualified Singapore advocate and solicitor about this hire."]);
    expect(JSON.stringify(a)).not.toMatch(/Employment Pass|S Pass|COMPASS/);
    // Nothing was assessed: no research, sources, findings, contract review or clauses are reported.
    expect(a.out_of_scope).toBe(true);
    expect(a.applicable_laws).toEqual([]);
    expect(a.legal_findings).toEqual([]);
    expect(a.research).toBeNull();
    expect(a.contract_review).toBeNull();
    expect(a.contract_clauses).toEqual([]);
    expect(a.limitations).toEqual(["This hire was not assessed: it is outside the scope of this service."]);
    expect(a.attorney_recommended).toBe(true);
    expect(a.attorney_reasons).toEqual(["This hire is outside the scope of this service."]);
  });
});
