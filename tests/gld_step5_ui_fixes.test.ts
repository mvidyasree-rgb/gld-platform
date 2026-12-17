// Step 5: fixes from the UI audit. Synthetic data only (fictional companies and employees).
// B1 answer corrections (all countries), B2 current question in view, B3 Singapore contract hours,
// B4 skipped answers, and the Singapore salary label, pay period, unreadable salary, LQS reminder,
// S$ formatting and "Optional" tag.
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";
import { createGldServer } from "../src/gld/server.js";
import { hiringChecklist, sampleContract } from "../src/gld/services/hiring.js";
import { checkMinimumWage, countryLaw } from "../src/gld/services/country_law.js";
import { correctedAnswers } from "../src/gld/services/triage.js";
import { createTestCustomer } from "./helpers/accounts.js";

const PW = "a long test password";
const SG = { worker_type: "Employee", sg_residency: "Singapore Citizen", engaging_entity: "Yes, our company is registered in Singapore", role: "Office clerk", work_location: "At our office in Singapore" };
const item = (country: string, a: Record<string, string>, topic: string) => hiringChecklist(country, a).find((c) => c.topic === topic);
const salaryClause = (country: string, a: Record<string, string>) => sampleContract(country, a).text.match(/The Employee is paid[^\n]*/)?.[0] ?? "";

describe("B1: a correction replaces the answer", () => {
  it("applies only to answered questions, and an empty correction is ignored", () => {
    expect(correctedAnswers({ pay: "SGD 3,800", role: "Clerk" }, { pay: "SGD 2,000", deadline: "7 days", role: "" })).toEqual({ pay: "SGD 2,000", role: "Clerk" });
    expect(correctedAnswers({ pay: "SGD 3,800" }, {})).toEqual({ pay: "SGD 3,800" });
  });
});

describe("B1 over HTTP: Matter details, questions, checklist and contract use the corrected answer", () => {
  const clock = new Date("2026-12-17T09:00:00Z");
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
  const answerAll = async (description: string, script: Record<string, string>) => {
    let m = (await call("POST", "/matters", { description })).body;
    const asked: string[] = [];
    for (let i = 0; i < 30 && m.triage.missing_info.length; i++) {
      const q = m.triage.missing_info[0];
      asked.push(q.id);
      m = (await call("POST", `/matters/${m.id}/answers`, { answers: { [q.id]: script[q.id] ?? "Not provided" } })).body;
    }
    return { m, asked };
  };
  const correct = async (id: string, facts: Record<string, string>) => {
    const r = await call("POST", `/matters/${id}/facts`, { facts });
    expect(r.status).toBe(200);
    return r.body;
  };
  const fact = (m: any, key: string) => m.triage.facts.find((f: any) => f.key === key);
  const analyse = async (id: string) => (await call("POST", `/matters/${id}/analyse`)).body.answer;

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    seedNetwork(p);
    server = createGldServer({ platform: p, demo: false, bench: false, signup: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    createTestCustomer(p, { organisation: "Step Five Test Pte Ltd", country: "Singapore", name: "Step Five", email: "stepfive@org.example", password: PW });
    expect((await call("POST", "/auth/login", { email: "stepfive@org.example", password: PW })).status).toBe(200);
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("Singapore: the corrected salary shows as 'Edited by you' and drives Part IV, insurance and the contract", async () => {
    const { m } = await answerAll("I want to hire an employee in Singapore", { ...SG, pay: "SGD 3,800", manual_work: "No" });
    expect(fact(m, "pay")).toMatchObject({ label: "Basic monthly salary", value: "SGD 3,800", source: "answer" });
    const after = await correct(m.id, { pay: "SGD 2,000" });
    expect(fact(after, "pay")).toMatchObject({ label: "Basic monthly salary", value: "SGD 2,000", source: "customer" });
    expect(after.answers.pay).toBe("SGD 3,800"); // the original answer is kept; the correction sits on top of it
    const a = await analyse(m.id);
    const by = (t: string) => a.compliance_checklist.find((c: any) => c.topic === t);
    expect(by("Hours and overtime").detail).toContain("(S$2,000) is within both thresholds");
    expect(by("Hours and overtime").detail).not.toContain("S$3,800");
    expect(by("Work injury compensation insurance").status).toBe("required");
    expect(a.sample_contract.text).toContain("a basic salary of SGD 2,000 [per month – confirm the pay period]");
    expect(a.sample_contract.text).not.toContain("SGD 3,800");
  });

  it("Singapore: a corrected salary also changes which questions are asked", async () => {
    const { m, asked } = await answerAll("I want to hire an employee in Singapore", { ...SG, pay: "SGD 2,000" });
    expect(asked).not.toContain("manual_work"); // S$2,000 is at or below S$2,600
    expect(m.triage.missing_info).toEqual([]);
    const after = await correct(m.id, { pay: "SGD 3,800" });
    expect(after.triage.missing_info[0].id).toBe("manual_work");
  });

  it("Malaysia: a corrected pay replaces the below-minimum answer in the checklist and contract (label stays 'Pay')", async () => {
    const { m } = await answerAll("I want to hire an employee in Malaysia", { worker_type: "Employee", role: "Clerk", work_location: "At our office", pay: "RM 1,200 per month" });
    expect(m.triage.country).toBe("Malaysia");
    const after = await correct(m.id, { pay: "RM 3,000 per month" });
    expect(fact(after, "pay")).toMatchObject({ label: "Pay", value: "RM 3,000 per month", source: "customer" });
    const a = await analyse(m.id);
    const wage = a.compliance_checklist.find((c: any) => c.topic === "Minimum wage");
    expect(wage.status).not.toBe("risk");
    expect(wage.detail).not.toContain("RM 1,200");
    expect(a.sample_contract.text).toContain("The Employee is paid RM 3,000 per month, by bank transfer");
    expect(a.sample_contract.text).not.toContain("confirm the pay period"); // Singapore only
  });

  it("Philippines: a corrected role goes into the contract", async () => {
    const { m } = await answerAll("I want to hire an employee in the Philippines", { worker_type: "Employee", role: "Bookkeeper", work_location: "Makati office" });
    expect(m.triage.country).toBe("Philippines");
    const after = await correct(m.id, { role: "Accountant" });
    expect(fact(after, "role")).toMatchObject({ value: "Accountant", source: "customer" });
    const a = await analyse(m.id);
    expect(a.sample_contract.text).toContain("employed as Accountant");
    expect(a.sample_contract.text).not.toContain("Bookkeeper");
  });

  it("a skipped optional answer is still recorded (the page shows it as 'Skipped')", async () => {
    const { m } = await answerAll("I want to hire an employee in Singapore", { ...SG, pay: "SGD 2,000" });
    expect(fact(m, "sg_age_band")).toMatchObject({ value: "Not provided", source: "answer" });
  });
});

describe("B3: Singapore contract hours", () => {
  it("uses the cautious Part IV wording, not a flat 44-hour cap; other countries are unchanged", () => {
    const sg = sampleContract("Singapore", { ...SG, pay: "SGD 3,000" }).text;
    // Step 11 (H1): S$3,000 with no manual-work answer leaves Part IV unknown, so the wording stays conditional and now states the 12-hour daily limit.
    // Step 13 (M9): the daily normal-hours limits (s. 38(1)) are stated as well.
    expect(sg).toContain("Where Part IV of the Employment Act 1968 applies, normal hours of work do not exceed 8 hours a day or 44 hours a week (the Employment Act 1968 allows up to 9 hours a day where the Employee works 5 days or fewer a week, or fewer than 8 hours on one or more days, and up to 48 hours in one week where the hours in every alternate week are less than 44, within 88 hours in any 2 weeks)");
    expect(sg).toContain("the Employee does not work more than 12 hours in any one day except in the circumstances the Employment Act 1968 allows");
    expect(sg).not.toContain("hours do not exceed 44 a week");
    expect(countryLaw("Malaysia")!.contract!.hours).toContain("not exceeding 45 hours a week");
  });
});

describe("Singapore salary display", () => {
  it("contract: an amount with no period asks for the period to be confirmed; a stated period is kept", () => {
    expect(salaryClause("Singapore", { ...SG, pay: "SGD 6,000" })).toMatch(/^The Employee is paid a basic salary of SGD 6,000 \[per month – confirm the pay period\], by bank transfer/);
    expect(sampleContract("Singapore", { ...SG, pay: "SGD 6,000" }).placeholders).toContain("[per month – confirm the pay period]");
    expect(salaryClause("Singapore", { ...SG, pay: "SGD 6,000 per month" })).toMatch(/^The Employee is paid SGD 6,000 per month, by bank transfer/);
    expect(salaryClause("Singapore", { ...SG, pay: "S$72,000 a year" })).toMatch(/^The Employee is paid S\$72,000 a year, by bank transfer/);
    expect(salaryClause("Singapore", { ...SG, pay: "Not provided" })).toMatch(/^The Employee is paid \[amount, currency and frequency\], by bank transfer/);
    // Step 7: the generic tax / social security / statutory minimum wage sentence is replaced for Singapore (see tests/gld_step7_sg_legal.test.ts).
    expect(salaryClause("Singapore", { ...SG, pay: "SGD 6,000" })).not.toMatch(/social security|statutory minimum wage/);
    expect(salaryClause("Malaysia", { worker_type: "Employee", pay: "RM 3,000" })).toMatch(/^The Employee is paid RM 3,000, by bank transfer/);
  });

  it("an unreadable salary is named, with the checklist asking for it to be verified (statuses unchanged)", () => {
    const a = { ...SG, pay: "$6,000", manual_work: "Not sure" };
    const hours = item("Singapore", a, "Hours and overtime")!;
    expect(hours.status).toBe("check");
    expect(hours.detail).toContain("The salary you entered ($6,000) could not be confirmed as a basic monthly amount in SGD: verify the employee's basic monthly salary and check it against these thresholds.");
    const wica = item("Singapore", a, "Work injury compensation insurance")!;
    expect(wica.status).toBe("check");
    expect(wica.detail).toContain("The salary you entered ($6,000) could not be confirmed as a basic monthly amount in SGD: verify the employee's basic monthly salary, and check whether the job involves manual work");
    const wage = item("Singapore", a, "Progressive Wage Model and Local Qualifying Salary")!;
    expect(wage.status).toBe("check");
    expect(wage.detail).toContain("The salary you entered ($6,000) could not be confirmed as a monthly amount in SGD, so it has not been compared with the Local Qualifying Salary: verify the salary.");
    expect(item("Singapore", { ...SG, pay: "around six thousand" }, "Progressive Wage Model and Local Qualifying Salary")!.detail).toContain("could not be confirmed as a monthly amount in SGD");
    // A readable SGD amount at or above the LQS keeps the plain reminder.
    expect(item("Singapore", { ...SG, pay: "SGD 3,000" }, "Progressive Wage Model and Local Qualifying Salary")!.detail).toBe(countryLaw("Singapore")!.wageNote);
  });

  it("a skipped salary keeps the PWM and LQS reminder, with no result", () => {
    const law = countryLaw("Singapore")!;
    const wage = item("Singapore", { ...SG, pay: "Not provided" }, "Progressive Wage Model and Local Qualifying Salary")!;
    expect(wage.status).toBe("check");
    expect(wage.detail).toBe(`${law.wageNote} No salary was given, so it has not been compared with the Local Qualifying Salary: check it once the salary is agreed.`);
    expect(wage.detail).not.toMatch(/is below|meets/);
    expect(item("Singapore", { ...SG }, "Progressive Wage Model and Local Qualifying Salary")).toBeDefined();
    expect(item("Singapore", { ...SG, pay: "Not provided" }, "Hours and overtime")!.detail).toContain("No basic monthly salary was given: verify the employee's basic monthly salary");
    // Other countries: unchanged (no salary, no minimum wage item).
    expect(item("Malaysia", { worker_type: "Employee", pay: "Not provided" }, "Minimum wage")).toBeUndefined();
  });

  it("uses S$ for Singapore amounts in the LQS check; the threshold and verdict are unchanged", () => {
    const low = checkMinimumWage("Singapore", "SGD 1,500", null)!;
    expect(low).toMatchObject({ verdict: "maybe", floor: "S$1,800 a month", where: "Local Qualifying Salary", payText: "SGD 1,500" });
    expect(low.detail).toContain("The pay you entered (S$1,500) is below S$1,800");
    expect(checkMinimumWage("Singapore", "SGD 10 an hour", null)!.detail).toContain("The pay you entered (S$10 an hour)");
    expect(checkMinimumWage("Singapore", "SGD 1,800", null)!.verdict).toBe("unknown");
    for (const it of hiringChecklist("Singapore", { ...SG, pay: "SGD 1,500", manual_work: "No", sg_age_band: "55 or below" })) expect(it.detail).not.toMatch(/\bSGD \d/);
  });
});

describe("Page code (customer.js)", () => {
  const js = readFileSync(new URL("../src/gld/public/customer.js", import.meta.url), "utf8");
  it("B2: brings the current question into view once per question, only when it is off screen", () => {
    expect(js).toContain("revealQuestion(`${m.id}:${next.id}`);");
    expect(js).toMatch(/if \(shownQuestion === key\) return;/);
    expect(js).toMatch(/if \(r\.top >= top && r\.bottom <= innerHeight\) return;/);
    expect(js).toContain("prefers-reduced-motion: reduce");
  });
  it("B4: a skipped answer is shown as 'Skipped' in Matter details, the analysis and the out-of-scope page", () => {
    expect(js).toContain('const isSkipped = (f) => f.value === "Not provided" && f.source === "answer";');
    expect(js.match(/factValue\(f\)/g)?.length).toBe(3);
    expect(js).not.toMatch(/class: "v" \}, f\.value\)/);
    expect(js).toContain('value: isSkipped(f) ? "" : f.value || ""');
  });
  it("item 10: optional Singapore questions carry an 'Optional' tag as well as Skip", () => {
    expect(js).toMatch(/!next\.required && t\.country === "Singapore" \? h\("span", \{ class: "pill plain"[^)]*\}, "Optional"\)/);
    expect(js).toContain('"Skip"');
  });
});
