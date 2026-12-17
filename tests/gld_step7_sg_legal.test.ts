// Step 7: verified Singapore legal wording and contract answer-mapping fixes.
// Synthetic answers only (fictional company and employee). Wording checked against MOM, CPF Board and IRAS pages
// on 2026-12-17; nothing here is reviewed by a lawyer or labelled legally verified.
import { describe, expect, it } from "vitest";
import { hiringChecklist, hiringShortAnswer, sampleContract } from "../src/gld/services/hiring.js";
import { attachSources, checkMinimumWage, countryLaw } from "../src/gld/services/country_law.js";
import { SCENARIOS } from "../src/gld/services/scenarios.js";

const CITIZEN = {
  worker_type: "Employee", sg_residency: "Singapore Citizen", engaging_entity: "Yes, our company is registered in Singapore",
  role: "Operations executive", work_location: "At our office in Singapore", pay: "SGD 3,800", manual_work: "No", sg_age_band: "55 or below",
  contract_term: "Regular (permanent)", probation: "3 months", hours: "8 hours a day, Monday to Friday",
};
const PR = { ...CITIZEN, sg_residency: "Singapore Permanent Resident (PR)" };
const without = (a: Record<string, string>, ...keys: string[]) => Object.fromEntries(Object.entries(a).filter(([k]) => !keys.includes(k)));
const clause = (a: Record<string, string>, heading: string) => {
  const t = sampleContract("Singapore", a).text;
  const m = t.match(new RegExp(`\\d+\\. ${heading}\\n([^\\n]*)`));
  return m?.[1] ?? "";
};
const topics = (a: Record<string, string>) => hiringChecklist("Singapore", a).map((c) => c.topic);
const find = (a: Record<string, string>, topic: string) => attachSources("Singapore", hiringChecklist("Singapore", a)).find((c) => c.topic === topic);
const result = (a: Record<string, string>) => SCENARIOS.hiring!.result("Singapore", a, { description: "I want to hire an employee in Singapore" });

describe("Phase 2: Singapore short answer, wage wording and attorney note", () => {
  it("no general tax withholding and no general minimum wage; reports income to IRAS and names PWM / LQS", () => {
    const s = hiringShortAnswer("Singapore", CITIZEN);
    expect(s).not.toMatch(/withhold/i);
    expect(s).not.toMatch(/minimum pay rules|minimum wage/i);
    // Step 9: AIS and non-AIS employers are distinguished (see tests/gld_step9_sg_contract.test.ts).
    expect(s).toContain("prepare Form IR8A for the employee each year by 1 March");
    expect(s).toContain("check whether Progressive Wage Model wages or the Local Qualifying Salary apply to your company");
    expect(s).toContain("needs a CPF Submission Number (CSN) to submit CPF contributions");
    expect(s).not.toMatch(/IR21/); // Citizens: no tax clearance
  });
  it("a PR gets the conditional IR21 sentence in the short answer", () => {
    const s = hiringShortAnswer("Singapore", PR);
    // Step 9: conditional, not automatic, for a PR.
    expect(s).toMatch(/Singapore Permanent Resident, tax clearance \(Form IR21\) may be needed later/);
    expect(s).not.toMatch(/must also seek tax clearance/);
    expect(s).not.toMatch(/withhold tax/i);
  });
  it("the attorney note no longer asks to confirm a general minimum wage for Singapore; other countries keep theirs", () => {
    expect(result(CITIZEN).attorney_message).not.toMatch(/minimum wage/i);
    expect(result(CITIZEN).attorney_message).toMatch(/Progressive Wage Model wages or the Local Qualifying Salary/);
    const my = SCENARIOS.hiring!.result("Malaysia", { worker_type: "Employee", role: "Clerk", pay: "RM 3,000 per month" }, { description: "hire in Malaysia" });
    expect(my.attorney_message).toContain("the current minimum wage, statutory benefits and probation terms");
  });
  it("other countries keep the generic short answer (minimum pay and tax withholding wording unchanged)", () => {
    expect(hiringShortAnswer("Malaysia", { worker_type: "Employee" })).toMatch(/withhold tax/);
    expect(hiringShortAnswer("Philippines", { worker_type: "Employee" })).toMatch(/withhold tax/);
  });
  it("LQS: gross-wage basis stated, basic salary not treated as deciding it, thresholds and statuses unchanged", () => {
    const note = countryLaw("Singapore")!.wageNote;
    expect(note).toContain("Singapore has no general minimum wage.");
    expect(note).toContain("S$1,800 gross a month for full-time employees (35 to 44 hours a week) or S$10.50 gross an hour for part-time employees (under 35 hours a week)");
    expect(note).toContain("MOM measures the Local Qualifying Salary on gross wages, so the basic salary alone does not decide it.");
    expect(note).toContain("administrators and drivers");
    const low = checkMinimumWage("Singapore", "SGD 1,500", null)!;
    expect(low).toMatchObject({ verdict: "maybe", floor: "S$1,800 a month" });
    expect(low.detail).toContain("check the employee's gross monthly wages, not just the basic salary");
    expect(low.detail).toMatch(/Which allowances count towards gross wages is pending lawyer review\.$/);
    expect(checkMinimumWage("Singapore", "SGD 1,800", null)!.verdict).toBe("unknown");
    expect(find({ ...CITIZEN, pay: "SGD 1,500" }, "Progressive Wage Model and Local Qualifying Salary")!.status).toBe("check");
  });
});

describe("Phase 2 and 4: Singapore checklist", () => {
  it("renames the wage item and keeps it for missing and unreadable salaries; next steps follow the new name", () => {
    for (const pay of ["SGD 3,800", "about three thousand", undefined]) {
      const a = pay ? { ...CITIZEN, pay } : without(CITIZEN, "pay");
      expect(topics(a)).toContain("Progressive Wage Model and Local Qualifying Salary");
      expect(topics(a)).not.toContain("Minimum wage");
    }
    expect(result(CITIZEN).next_steps).toContain("Check: progressive wage model and local qualifying salary.");
    expect(result(CITIZEN).next_steps.join(" ")).not.toMatch(/minimum wage/i);
    expect(find(CITIZEN, "Progressive Wage Model and Local Qualifying Salary")!.source!.url).toBe("https://www.mom.gov.sg/employment-practices/progressive-wage-model/local-qualifying-salary");
  });
  it("adds the IRAS reporting reminder for every in-scope employee, with the IRAS source", () => {
    const ir8a = find(CITIZEN, "Employment income reporting to IRAS")!;
    expect(ir8a.status).toBe("required");
    expect(ir8a.detail).toContain("prepare Form IR8A for the employee");
    expect(ir8a.detail).toContain("by 1 March of the year after the year the income is earned");
    expect(ir8a.detail).toContain("AIS is compulsory for employers with 5 or more employees"); // Step 9: year-neutral
    expect(ir8a.detail).not.toMatch(/withhold/i);
    expect(ir8a.basis).toBe("Income Tax Act 1947, s. 68(2) (as described by IRAS)");
    expect(ir8a.source!.url).toContain("iras.gov.sg/taxes/individual-income-tax/employers/filing-employee-earnings");
  });
  it("IR21 appears only for a PR, as a conditional check, never for a Citizen", () => {
    expect(topics(CITIZEN)).not.toContain("Tax clearance (Form IR21)");
    for (const month of [undefined, "March 2026", "January 2024"]) {
      const a = month ? { ...PR, pr_start_month: month } : PR;
      const ir21 = find(a, "Tax clearance (Form IR21)")!;
      expect(ir21.status).toBe("check");
      expect(ir21.detail).toMatch(/^Not needed at hiring\. Tax clearance may be needed later for a Singapore Permanent Resident employee/); // Step 9
      expect(ir21.detail).toContain("Tax clearance does not apply to Singapore Citizens.");
      expect(ir21.detail).toContain("at least one month before"); // Step 9: IRAS's filing timing (tax-clearance-for-employees page)
      expect(ir21.source!.url).toContain("tax-clearance-for-foreign-spr-employees-(ir21)");
    }
  });
  it("salary payment timing and permitted deductions (MOM) apply to Employment Act employees", () => {
    const pay = find(CITIZEN, "Salary payment")!;
    expect(pay.status).toBe("required");
    expect(pay.detail).toMatch(/^If the employee is covered by the Employment Act, pay salary at least once a month and within 7 days after the end of the salary period, and pay overtime within 14 days/);
    expect(pay.detail).toContain("generally may not exceed 50% of the total salary payable in a salary period");
    expect(pay.source!.url).toBe("https://www.mom.gov.sg/employment-practices/salary/paying-salary");
  });
  it("KETs: the 14-day deadline (EA s. 95A(2), read on SSO in Step 10); payslips and records as MOM states them", () => {
    const ket = find(CITIZEN, "Written key employment terms")!.detail;
    expect(ket).toContain("no later than 14 days after the employee starts work (Employment Act 1968, s. 95A(2))");
    expect(ket).not.toContain("The deadline for issuing them is pending lawyer review.");
    expect(ket).toContain("issue an itemised payslip with each salary payment (or within three working days of payment)");
    expect(ket).toContain("keep employment records and payslips for the latest two years");
  });
  it("sick leave eligibility and progressive entitlement; CPF due date and recovery of the employee's share; rest day under Part IV", () => {
    const leave = find(CITIZEN, "Leave and holidays")!.detail;
    expect(leave).toContain("Paid sick leave starts after 3 months' service: up to 14 days of outpatient sick leave and 60 days of hospitalisation leave (the 60 days include the 14), in full from 6 months' service and pro-rated before that.");
    const cpf = find(CITIZEN, "CPF contributions")!.detail;
    expect(cpf).toContain("CPF Board's due date is the last day of the calendar month");
    expect(cpf).toContain("fail to pay by the 14th of the following month");
    expect(cpf).toContain("You may recover the employee's share when paying the employee's wages for the month.");
    // Step 13 (M9): the Part IV limits are stated from the Employment Act text (ss. 36–38).
    expect(find(CITIZEN, "Hours and overtime")!.detail).toContain("Where Part IV applies: normal hours may not exceed 8 a day or 44 a week (9 a day for a week of 5 days or fewer, and other arrangements the Act allows)");
    expect(find(CITIZEN, "Hours and overtime")!.detail).toContain("the employee gets 1 rest day a week");
  });
  it("items still pending lawyer review keep their wording", () => {
    expect(find(CITIZEN, "Self-help group contributions")!.basis).toMatch(/to be confirmed by a Singapore lawyer/);
    expect(find(CITIZEN, "Skills Development Levy (SDL)")!.basis).toMatch(/statutory basis to be confirmed by a Singapore lawyer/);
    // Step 13 (M1): the Workplace Fairness Act 2025 is described as not yet in force (MOM and TAFEP: expected by end-2027).
    expect(find(CITIZEN, "Ending employment")!.detail).toContain("The Workplace Fairness Act 2025 is not yet in force: MOM and TAFEP say it is expected to take effect by end-2027.");
    expect(find(CITIZEN, "Ending employment")!.detail).not.toContain("adds anti-discrimination duties");
  });
});

describe("Phase 3: Singapore contract answer mapping", () => {
  it("uses the probation duration the customer gave", () => {
    for (const [answer, text] of [["3 months", "3 months"], ["6 months", "6 months"], ["2 months", "2 months"], ["4 weeks", "4 weeks"], ["1 month", "1 month"]]) {
      const c = clause({ ...CITIZEN, probation: answer }, "START DATE AND EMPLOYMENT STATUS");
      // Step 13 (M7): probation notice is a neutral contractual placeholder, the same for both parties.
      expect(c).toContain(`The Employee is on probation for ${text}, during which either party may end employment by giving [notice period during probation – the same for both parties] written notice or salary in lieu [to be confirmed by a Singapore lawyer].`);
      expect(c).not.toContain("[one week's]");
      expect(c).not.toContain("[3 / 6]");
    }
    expect(clause({ ...CITIZEN, probation: "Yes, a probation period" }, "START DATE AND EMPLOYMENT STATUS")).toContain("on probation for [probation period]");
  });
  it("unanswered probation keeps a placeholder; no probation has no 'After probation'", () => {
    const open = without(CITIZEN, "probation");
    expect(clause(open, "START DATE AND EMPLOYMENT STATUS")).toContain("[If there is a probation period:] The Employee is on probation for [probation period]");
    expect(clause(open, "TERMINATION")).toMatch(/^After any probation period, either party may end employment/);
    const none = { ...CITIZEN, probation: "No probation" };
    expect(clause(none, "START DATE AND EMPLOYMENT STATUS")).toBe("Employment starts on [start date]. There is no probation period.");
    // Step 13 (M7): neutral notice placeholder; no "in any case not less than the notice required by the Employment Act".
    expect(clause(none, "TERMINATION")).toMatch(/^Either party may end employment by giving \[notice period – the same for both parties\] written notice, or by paying salary in lieu of notice/);
    expect(sampleContract("Singapore", none).text).not.toMatch(/After probation/);
    expect(clause(CITIZEN, "TERMINATION")).toMatch(/^After probation, either party may end employment/);
  });
  it("fixed-term keeps the fixed-term and probation answers; early termination is left to the contract with no invented notice", () => {
    const fixed = { ...CITIZEN, contract_term: "Fixed-term" };
    const start = clause(fixed, "START DATE AND EMPLOYMENT STATUS");
    expect(start).toContain("The Employee is engaged for a fixed term from the start date until [end date]. Employment ends on that date unless renewed in writing.");
    expect(start).toContain("The Employee is on probation for 3 months");
    expect(start).not.toMatch(/knowingly and voluntarily/);
    const term = clause(fixed, "TERMINATION");
    expect(term).toMatch(/^After probation, before the fixed term ends, either party may end employment early only as this contract allows: \[state whether early termination is allowed/);
    expect(term).toContain("to be confirmed by a Singapore lawyer]");
    expect(term).not.toMatch(/one month|\d+ (day|week)s?'? notice/);
    const fixedNone = { ...fixed, probation: "No probation" };
    expect(clause(fixedNone, "START DATE AND EMPLOYMENT STATUS")).toContain("There is no probation period.");
    expect(clause(fixedNone, "TERMINATION")).toMatch(/^Before the fixed term ends/);
  });
  it("working hours use the answer when given and keep the cautious Part IV wording; unanswered keeps the placeholder", () => {
    for (const [answer, shown] of [["8 hours a day, Monday to Friday", "8 hours a day, Monday to Friday"], ["Flexible hours", "flexible hours"], ["Shift work, including nights", "shift work, including nights"]]) {
      const h = clause({ ...CITIZEN, hours: answer }, "WORKING HOURS");
      expect(h).toMatch(new RegExp(`^Normal working hours are as agreed: ${shown} \\[state the daily start and end times, working days and rest day\\]\\. Where Part IV of the Employment Act 1968 applies`));
      expect(h).not.toContain("[hours and days]");
      expect(h).not.toContain("Agreed pattern");
    }
    expect(clause(without(CITIZEN, "hours"), "WORKING HOURS")).toMatch(/^Normal working hours are \[hours and days\]\. Where Part IV of the Employment Act 1968 applies/);
  });
  it("pay clause: no social security or statutory minimum wage; CPF and permitted deductions with a lawyer-review placeholder", () => {
    for (const a of [CITIZEN, PR, { ...CITIZEN, pay: "about three thousand" }, without(CITIZEN, "pay")]) {
      const p = clause(a, "COMPENSATION");
      expect(p).not.toMatch(/social security|statutory minimum wage|minimum wage/i);
      expect(p).toContain("Salary is paid at least once a month and within 7 days after the end of each salary period");
      expect(p).toContain("the Employer deducts the Employee's share of CPF contributions from the salary for the month concerned");
      expect(p).toContain("[list any agreed deductions, such as those the Employee consents to in writing; deduction terms to be confirmed by a Singapore lawyer]");
    }
    expect(clause(CITIZEN, "COMPENSATION")).toMatch(/^The Employee is paid a basic salary of SGD 3,800 \[per month – confirm the pay period\], by bank transfer\./);
    expect(clause(without(CITIZEN, "pay"), "COMPENSATION")).toMatch(/^The Employee is paid \[amount, currency and frequency\], by bank transfer\./);
  });
  it("other countries keep their contract clauses", () => {
    const my = sampleContract("Malaysia", { worker_type: "Employee", pay: "RM 3,000", probation: "No probation", hours: "Flexible hours" }).text;
    expect(my).toContain("subject to the tax and social security deductions required by law. The salary is not lower than the statutory minimum wage applicable to the Employee.");
    expect(my).toContain("Agreed pattern: Flexible hours.");
    const ph = sampleContract("Philippines", { worker_type: "Employee", contract_term: "Fixed-term" }).text;
    expect(ph).toContain("as knowingly and voluntarily agreed by both parties");
  });
});
