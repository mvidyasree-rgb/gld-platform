// Step 11: Singapore High-priority fixes from the Step 10 audit (H1–H4). Singapore only.
// H1 and H2 rest on Employment Act 1968 text read on Singapore Statutes Online (version in force from 5/12/2025):
// s. 38(1)(b) (8 hours a day or 44 a week), s. 38(8) (12 hours a day), s. 35 (Part IV thresholds), s. 95A(2) and (5).
// H3 and H4: the PDPA, Patents Act and Copyright Act text could not be read, so those clauses stay marked for lawyer review.
import { describe, expect, it } from "vitest";
import { hiringChecklist, sampleContract, sgPartIvStatus, sgWeeklyHours } from "../src/gld/services/hiring.js";

const BASE: Record<string, string> = {
  worker_type: "Employee", sg_residency: "Singapore Citizen", engaging_entity: "Yes, our company is registered in Singapore",
  role: "Operations executive", work_location: "At our office in Singapore", pay: "SGD 3,800", manual_work: "No", sg_age_band: "55 or below",
  contract_term: "Regular (permanent)", probation: "3 months", hours: "8 hours a day, Monday to Friday", personal_data: "Yes", ip: "Yes",
};
const PART_IV: Record<string, string> = { ...BASE, role: "Warehouse Assistant", pay: "SGD 2,200", manual_work: "Yes", hours: "8 hours a day, six days a week" };
const PME: Record<string, string> = { ...BASE, role: "Finance Manager", pay: "SGD 7,500", work_location: "Hybrid" };
const PR_FIXED: Record<string, string> = { ...BASE, sg_residency: "Singapore Permanent Resident (PR)", pr_start_month: "March 2025", contract_term: "Fixed-term", pay: "SGD 4,200" };

const contract = (a: Record<string, string>, country = "Singapore") => sampleContract(country, a);
const clause = (a: Record<string, string>, heading: string, country = "Singapore") =>
  contract(a, country).text.match(new RegExp(`\\d+\\. ${heading}\\n([^\\n]*)`))?.[1] ?? "";
const find = (a: Record<string, string>, topic: string, country = "Singapore") => hiringChecklist(country, a).find((c) => c.topic === topic);

/** The Singapore hours clause as generated at a036e17 (Steps 7 and 9) for an employee outside Part IV. */
const OLD_NOT_PART_IV = (pattern: string) => `Normal working hours are as agreed: ${pattern} [state the daily start and end times, working days and rest day]. Where Part IV of the Employment Act 1968 applies, normal hours stay within the limits Part IV sets (generally up to 44 a week, or another arrangement Part IV permits), the Employee has 1 rest day a week, and overtime is paid at not less than 1.5 times the hourly basic rate. [Overtime: state the overtime rate of pay and, if different from the salary period, the overtime payment period. MOM's guidance allows these to be left out of the Key Employment Terms only for a professional, manager or executive (PME) to whom overtime pay does not apply.]`;

describe("H1: Part IV working hours", () => {
  it("works out Part IV status from the salary and manual-work answers (s. 35 thresholds)", () => {
    expect(sgPartIvStatus(PART_IV)).toBe("applies");
    expect(sgPartIvStatus({ ...BASE, pay: "SGD 2,600" })).toBe("applies");
    expect(sgPartIvStatus({ ...BASE, pay: "SGD 4,500", manual_work: "Yes" })).toBe("applies");
    expect(sgPartIvStatus({ ...BASE, pay: "SGD 4,500", manual_work: "No" })).toBe("not");
    expect(sgPartIvStatus({ ...BASE, pay: "SGD 4,500", manual_work: "Not sure" })).toBe("unknown");
    expect(sgPartIvStatus({ ...BASE, pay: "SGD 4,501", manual_work: "Yes" })).toBe("not");
    expect(sgPartIvStatus({ ...BASE, pay: "" })).toBe("unknown");
    expect(sgPartIvStatus({ ...BASE, pay: "USD 3,000 per month" })).toBe("unknown");
  });
  it("works out weekly hours only from a clear pattern", () => {
    expect(sgWeeklyHours("8 hours a day, six days a week")).toBe(48);
    expect(sgWeeklyHours("8 hours a day, Monday to Friday")).toBe(40);
    expect(sgWeeklyHours("Flexible hours")).toBeNull();
    expect(sgWeeklyHours("Shift work, including nights")).toBeNull();
  });
  it("a Part IV employee does not get a 48-hour normal-hours clause", () => {
    const h = clause(PART_IV, "WORKING HOURS");
    expect(h).not.toMatch(/Normal working hours are as agreed: 8 hours a day, six days a week/);
    // Step 13 (M9): the placeholder also refers to the daily limits now stated in the clause.
    expect(h).toMatch(/^Normal working hours are \[state the daily start and end times, working days and rest day, totalling no more than 44 hours a week and within the daily limits below\]\./);
    expect(h).toContain("[The pattern given, 8 hours a day, six days a week, comes to 48 hours a week, above the 44-hour weekly limit on normal hours under Part IV of the Employment Act 1968: set normal hours within the limits, and treat any time worked beyond the normal-hours limits as overtime.]");
    expect(contract(PART_IV).placeholders).toContain("[state the daily start and end times, working days and rest day, totalling no more than 44 hours a week and within the daily limits below]");
  });
  it("states the 44-hour weekly and 12-hour daily limits and overtime, not conditionally, when Part IV applies", () => {
    for (const a of [PART_IV, { ...PART_IV, hours: "8 hours a day, Monday to Friday" }, { ...BASE, pay: "SGD 2,000" }]) {
      const h = clause(a, "WORKING HOURS");
      // Step 13 (M9): daily normal-hours limits, breaks and rest-day pay (s. 37) are added; the 44-hour, 12-hour, 1.5x and 72-hour rules stay.
      expect(h).toContain("Part IV of the Employment Act 1968 applies to the Employee [confirm that the role is not a managerial or executive position, which MOM's guidance treats as outside Part IV]: normal hours of work do not exceed 8 hours a day or 44 hours a week (the Employment Act 1968 allows up to 9 hours a day where the Employee works 5 days or fewer a week, or fewer than 8 hours on one or more days, and up to 48 hours in one week where the hours in every alternate week are less than 44, within 88 hours in any 2 weeks)");
      for (const x of ["the Employee does not work more than 12 hours in any one day except in the circumstances the Employment Act 1968 allows", "paid at not less than 1.5 times the hourly basic rate and limited to 72 hours a month", "the Employee has 1 rest day a week [state the rest day]", "work on a rest day is paid as section 37 of the Employment Act 1968 requires"]) expect(h).toContain(x);
      expect(h).not.toContain("Where Part IV of the Employment Act 1968 applies");
      expect(h).not.toContain("PME");
      expect(h).toMatch(/\[Overtime: state the overtime rate of pay and, if different from the salary period, the overtime payment period\.\]$/);
    }
    expect(clause({ ...PART_IV, hours: "8 hours a day, Monday to Friday" }, "WORKING HOURS")).toMatch(/^Normal working hours are as agreed: 8 hours a day, Monday to Friday \[state the daily start and end times, working days and rest day\]\./);
  });
  it("keeps the wording conditional, with a legal-review warning, only when Part IV status is unknown", () => {
    for (const a of [{ ...BASE, manual_work: "Not sure" }, { ...BASE, pay: "" }]) {
      const h = clause(a, "WORKING HOURS");
      expect(h).toContain("Where Part IV of the Employment Act 1968 applies, normal hours of work do not exceed 8 hours a day or 44 hours a week (the Employment Act 1968 allows up to 9 hours a day where the Employee works 5 days or fewer a week, or fewer than 8 hours on one or more days, and up to 48 hours in one week where the hours in every alternate week are less than 44, within 88 hours in any 2 weeks)");
      expect(h).toContain("more than 12 hours in any one day");
      // Step 13 (M6): the review note follows the Employment Act's workman definition.
      expect(h).toContain("[Confirm whether Part IV applies to the Employee: it depends on the basic monthly salary and on whether the Employee is a workman under the Employment Act 1968 (for example, where manual work takes up half or more of the working time in a salary period); for a role with mixed duties, a driver, or a role that supervises manual workers, have a Singapore lawyer confirm.]");
    }
    const over = clause({ ...BASE, manual_work: "Not sure", hours: "8 hours a day, six days a week" }, "WORKING HOURS");
    expect(over).toContain("above the 44-hour weekly limit on normal hours under Part IV of the Employment Act 1968 if Part IV applies");
  });
  it("output for an employee outside Part IV is unchanged from a036e17", () => {
    expect(clause(PME, "WORKING HOURS")).toBe(OLD_NOT_PART_IV("8 hours a day, Monday to Friday"));
    expect(clause(PR_FIXED, "WORKING HOURS")).toBe(OLD_NOT_PART_IV("8 hours a day, Monday to Friday"));
    expect(clause({ ...PME, hours: "8 hours a day, six days a week" }, "WORKING HOURS")).toBe(OLD_NOT_PART_IV("8 hours a day, six days a week"));
    expect(find(PME, "Hours and overtime")!.detail).toMatch(/is above both thresholds, so Part IV does not apply; set the hours and any overtime terms in the contract\.$/);
  });
  it("the checklist flags hours above 44 a week where Part IV applies, and not otherwise", () => {
    expect(find(PART_IV, "Hours and overtime")!.detail).toMatch(/so Part IV applies unless the role is a manager or executive role outside it\. The hours you gave \(8 hours a day, six days a week\) come to 48 hours a week: where Part IV applies, normal hours may not exceed 44 a week/);
    expect(find({ ...PART_IV, hours: "8 hours a day, Monday to Friday" }, "Hours and overtime")!.detail).not.toContain("come to");
    expect(find({ ...PME, hours: "8 hours a day, six days a week" }, "Hours and overtime")!.detail).not.toContain("come to");
  });
});

describe("H2: Key Employment Terms deadline (s. 95A)", () => {
  const ket = find(BASE, "Written key employment terms")!;
  it("states the 14-day deadline from s. 95A(2)", () => {
    expect(ket.detail).toMatch(/^Give the employee a written record of the Key Employment Terms no later than 14 days after the employee starts work \(Employment Act 1968, s\. 95A\(2\)\)/);
    expect(ket.detail).not.toContain("The deadline for issuing them is pending lawyer review.");
    expect(ket.basis).toBe("Employment Act 1968, s. 95A; Employment (Employment Records and Pay Slips) Regulations");
  });
  it("warns that an incomplete or inaccurate record does not comply (s. 95A(5))", () => {
    expect(ket.detail).toContain("A written record that is incomplete or inaccurate is treated as not complying, whether or not the employer knew it was incomplete or inaccurate (s. 95A(5))");
  });
  it("warns that placeholders must be completed, and keeps the prescribed minimum period for counsel", () => {
    expect(ket.detail).toContain("complete every [bracketed] placeholder in the sample contract before using it as the employee's Key Employment Terms");
    expect(ket.detail).toContain("Section 95A applies to employees employed for at least a minimum period set by regulations; that period is pending lawyer review.");
  });
});

describe("H3: employee privacy clause", () => {
  const privacy = clause(BASE, "DATA PRIVACY");
  it("removes the data-processor wording and the data processing annex", () => {
    expect(privacy).not.toContain("processes personal data only on instructions");
    expect(contract(BASE).text).not.toContain("data processing annex");
    expect(contract(BASE).placeholders).not.toContain("[Attach a data processing annex.]");
  });
  it("gives a confidentiality and information-security duty", () => {
    expect(privacy).toMatch(/^The Employee uses personal data that the Employee accesses in the course of employment, including personal data of the Employer's customers and staff, only as needed to perform the job and in line with the Employer's data protection and information-security policies \[name or attach the policies\]; keeps it secure; does not disclose it except as authorised by the Employer; and reports any suspected data breach to the Employer immediately\./);
  });
  it("reminds the employer to give an employee privacy notice, without claiming PDPA compliance", () => {
    expect(privacy).toContain("[The Employer should also give the Employee a privacy notice explaining how the Employer collects, uses and discloses the Employee's own personal data. This clause alone does not make the Employer compliant with the Personal Data Protection Act 2012; have a Singapore lawyer review the clause and the notice.]");
    for (const pd of ["Yes", "No"]) {
      const item = find({ ...BASE, personal_data: pd }, "Data privacy")!;
      expect(item.detail).toContain("Give the employee a privacy notice explaining how your company collects, uses and discloses the employee's own personal data.");
      expect(item.detail).toContain("the clause and the notice are pending lawyer review");
      expect(item.detail).not.toMatch(/terms that meet the Personal Data Protection Act/);
    }
    expect(clause({ ...BASE, personal_data: "No" }, "DATA PRIVACY")).toBe("");
  });
  it("cites no PDPA section numbers", () => {
    expect(privacy).not.toMatch(/\bs\. ?\d|section \d/i);
  });
});

describe("H4: intellectual property clause", () => {
  const ip = clause(BASE, "INTELLECTUAL PROPERTY");
  it("no longer captures work merely because the employer's time or resources were used", () => {
    expect(ip).not.toContain("using the Employer's time or resources");
    expect(ip).toMatch(/^Intellectual property in work, inventions, software, designs and content that the Employee creates in performing the Employee's employment duties, or in work the Employer specifically assigns to the Employee, belongs to the Employer\./);
    expect(ip).toContain("This clause does not claim ownership of the Employee's personal inventions, works or projects created outside the Employee's employment duties and assigned work [list any existing personal projects the parties confirm are excluded].");
  });
  it("keeps a visible lawyer-review warning and cites no section numbers", () => {
    expect(ip).toContain("[Singapore lawyer review required before use: confirm this clause against the Patents Act 1994 and the Copyright Act 2021, including how inventions made by employees are treated.]");
    expect(ip).not.toMatch(/\bs\. ?\d|section \d/i);
    expect(find(BASE, "Ownership of work product")!.detail).toContain("not unrelated personal projects; the clause is pending lawyer review");
  });
});

describe("Other countries keep their clauses", () => {
  it("the Philippines and Malaysia privacy and IP clauses are unchanged", () => {
    const ph = { worker_type: "Employee", personal_data: "Yes", ip: "Yes", contract_term: "Regular (permanent)", probation: "6 months" };
    expect(clause(ph, "DATA PRIVACY", "Philippines")).toContain("Republic Act No. 10173 (Data Privacy Act of 2012)");
    expect(clause(ph, "INTELLECTUAL PROPERTY", "Philippines")).toContain("using the Employer's time or resources");
    expect(clause(ph, "INTELLECTUAL PROPERTY", "Philippines")).toContain("Section 178 of the Intellectual Property Code");
    expect(clause(ph, "DATA PRIVACY", "Malaysia")).toContain("[Attach a data processing annex.]");
    expect(clause(ph, "INTELLECTUAL PROPERTY", "Malaysia")).toContain("using the Employer's time or resources");
  });
});
