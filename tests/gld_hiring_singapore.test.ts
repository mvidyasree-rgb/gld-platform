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
import { hiringChecklist, hiringQuestions, hiringShortAnswer, sampleContract, singaporeOutOfScope, singaporeScopeMessage, SG_ENTITY_OPTIONS, SG_RESIDENCY_OPTIONS } from "../src/gld/services/hiring.js";
import { SCENARIOS } from "../src/gld/services/scenarios.js";
import { attachSources, LAW_CHECKED_ON } from "../src/gld/services/country_law.js";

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
    ["a contractor", { worker_type: "Independent contractor / freelancer" }, "contractor"],
    ["'not sure' typed as the worker type", { worker_type: "Not sure" }, "unsure"],
  ])("%s: out of scope, and no further question is asked", (_l, a, reason) => {
    expect(singaporeOutOfScope("Singapore", a)).toBe(reason);
    expect(hiringQuestions("Singapore", a)).toEqual([]);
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
    for (const [a, reason] of [[FOREIGN, "foreign"], [{ worker_type: "Independent contractor / freelancer" }, "contractor"]] as const) {
      const r = hiring.result("Singapore", a, { description: "I want to hire someone in Singapore and send an offer" });
      expect(r.out_of_scope).toBe(true);
      expect(r.short_answer).toBe(singaporeScopeMessage(reason));
      expect(r.checklist).toEqual([]);
      expect(r.drafts).toEqual([]);
      expect(r.engagement_options).toBeNull();
      expect(r.short_answer).toMatch(/Singapore Citizens or Singapore Permanent Residents \(PRs\) only/);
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
    expect(pr.filter((c) => c.topic !== "CPF contributions")).toEqual(base.filter((c) => c.topic !== "CPF contributions"));
    expect(cpf(pr).detail.startsWith(cpf(base).detail)).toBe(true);
    const note = cpf(pr).detail.slice(cpf(base).detail.length);
    expect(note).toMatch(/first or second year of PR status.*graduated rates.*jointly apply/);
    expect(note).toMatch(/became a PR in March 2025/);
    expect(note).not.toMatch(/%|S?\$\s?\d/);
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
      expect(hiringShortAnswer("Singapore", a)).toMatch(/Your local company employs them directly/);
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
    const wage = find(IN_SCOPE, "Minimum wage")!;
    expect(wage.detail).toMatch(/If your company also employs foreign workers .*at least the Local Qualifying Salary to all other local employees: from 1 July 2026, S\$1,800 a month full-time or S\$10\.50 an hour part-time/);
    expect(wage.source!.url).toMatch(/factsheet-on-lower-wage-workers-03032026\.pdf$/);
    const low = find({ ...IN_SCOPE, pay: "SGD 1,500 per month" }, "Minimum wage")!;
    expect(low.status).toBe("check"); // not "risk": it matters only if the firm employs foreign workers
    expect(low.detail).toMatch(/below the Local Qualifying Salary: check this if your company employs foreign workers/);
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
    expect(find(pr, "CPF contributions")!.detail).toMatch(/first or second year of PR status, CPF Board's lower graduated rates apply, unless you and the employee jointly apply.*Ask when they became a PR/);
    expect(find({ ...pr, pr_start_month: "March 2025" }, "CPF contributions")!.detail).toMatch(/You said they became a PR in March 2025: check with CPF Board's rules which year of PR status applies\.$/);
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
    expect(new Set(list(IN_SCOPE).map((c) => c.checked_on))).toEqual(new Set(["2026-12-16"]));
    const my = attachSources("Malaysia", hiringChecklist("Malaysia", { worker_type: "Employee" }));
    expect(new Set(my.map((c) => c.checked_on))).toEqual(new Set([LAW_CHECKED_ON]));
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
    const created = await call("POST", "/matters", { description: "I want to hire an employee in Singapore" });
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
    await p.accounts.signUpBusiness({ organisation: "SG Hiring Org", country: "Singapore", name: "SG Hirer", email: "sghire@org.example", password: PW });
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
  });
  it("a PR employee: the PR start month is asked (optional) and recorded as a fact", async () => {
    const { m, asked } = await run({ worker_type: "Employee", sg_residency: "Singapore Permanent Resident (PR)", pr_start_month: "March 2025", engaging_entity: "Yes, our company is registered in Singapore", role: "Analyst", pay: "SGD 5,000 per month" });
    expect(asked.slice(0, 3)).toEqual(["worker_type", "sg_residency", "pr_start_month"]);
    expect(m.triage.facts.find((f: any) => f.key === "pr_start_month")?.value).toBe("March 2025");
    const a = (await call("POST", `/matters/${m.id}/analyse`)).body.answer;
    expect(a.sample_contract.kind).toBe("employment");
  });
  it.each([
    ["a foreign national", { worker_type: "Employee", sg_residency: "Neither (foreign national)" }, ["worker_type", "sg_residency"]],
    ["a contractor", { worker_type: "Independent contractor / freelancer" }, ["worker_type"]],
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
