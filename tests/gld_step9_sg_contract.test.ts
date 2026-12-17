// Step 9: Singapore contract corrections from the Step 8 audit.
// Synthetic answers only (fictional company and employee). IRAS and MOM guidance pages read on 2026-12-17;
// Singapore Statutes Online was not accessible (HTTP 403), so nothing here is statute-verified or lawyer-reviewed.
import { describe, expect, it } from "vitest";
import { hiringChecklist, hiringQuestions, hiringShortAnswer, sampleContract, SG_AIS_URL, SG_BENEFIT_OPTIONS, sgPlaceOfWork } from "../src/gld/services/hiring.js";
import { attachSources, countryLaw } from "../src/gld/services/country_law.js";
import { SCENARIOS } from "../src/gld/services/scenarios.js";

const CITIZEN: Record<string, string> = {
  worker_type: "Employee", sg_residency: "Singapore Citizen", engaging_entity: "Yes, our company is registered in Singapore",
  role: "Operations executive", work_location: "Hybrid", pay: "SGD 3,800", manual_work: "No", sg_age_band: "55 or below",
  contract_term: "Regular (permanent)", probation: "3 months", hours: "8 hours a day, Monday to Friday",
};
const PR = { ...CITIZEN, sg_residency: "Singapore Permanent Resident (PR)" };
const find = (a: Record<string, string>, topic: string) => attachSources("Singapore", hiringChecklist("Singapore", a)).find((c) => c.topic === topic);
const contract = (a: Record<string, string>) => sampleContract("Singapore", a);
const clause = (a: Record<string, string>, heading: string) => contract(a).text.match(new RegExp(`\\d+\\. ${heading}\\n([^\\n]*)`))?.[1] ?? "";

describe("IR21: conditional for a PR, with IRAS's exemptions, timing and withholding", () => {
  const ir21 = (a: Record<string, string>) => find(a, "Tax clearance (Form IR21)");
  it("is not shown for a Citizen, and is a 'check' reminder (not required at hiring) for a PR, whatever the PR start month", () => {
    expect(ir21(CITIZEN)).toBeUndefined();
    for (const month of [undefined, "March 2026", "January 2024"]) {
      const item = ir21(month ? { ...PR, pr_start_month: month } : PR)!;
      expect(item.status).toBe("check");
      expect(item.detail).toMatch(/^Not needed at hiring\. Tax clearance may be needed later/);
    }
  });
  it("explains the PR Letter of Undertaking exemption and that it does not cover an overseas posting", () => {
    const d = ir21(PR)!.detail;
    expect(d).toContain("For a PR who is not leaving Singapore permanently after leaving your employment, tax clearance is not required: obtain a Letter of Undertaking from the employee and keep it in your records (this concession does not cover an overseas posting).");
  });
  it("includes the overseas-posting exemptions", () => {
    const d = ir21(PR)!.detail;
    expect(d).toContain("An overseas posting does not need tax clearance if the employee is away for no more than six months, returns to work for you in Singapore, and you continue to pay them during that time");
    expect(d).toContain("absences of three to six months for training, business purposes or an overseas posting");
  });
  it("states the one-month filing requirement and the withholding obligation", () => {
    const d = ir21(PR)!.detail;
    expect(d).toContain("file Form IR21 at least one month before the employee stops working for you, starts the overseas posting or leaves Singapore");
    expect(d).toContain("withhold all monies due to them from the date you become aware of it");
    expect(ir21(PR)!.source!.url).toBe("https://www.iras.gov.sg/taxes/individual-income-tax/employers/tax-clearance-for-foreign-spr-employees-(ir21)/tax-clearance-for-employees");
  });
  it("the short answer is conditional for a PR and silent for a Citizen; no new hiring-time question is asked", () => {
    const s = hiringShortAnswer("Singapore", PR);
    expect(s).toContain("As the employee is a Singapore Permanent Resident, tax clearance (Form IR21) may be needed later, for example if they leave Singapore permanently after leaving your employment or go on an overseas posting that IRAS does not exempt: see the checklist.");
    expect(s).not.toMatch(/must also seek tax clearance/);
    expect(hiringShortAnswer("Singapore", CITIZEN)).not.toMatch(/IR21|tax clearance/);
    const ids = hiringQuestions("Singapore", { worker_type: "Employee", sg_residency: "Singapore Permanent Resident (PR)", engaging_entity: "Yes, our company is registered in Singapore" }).map((q) => q.id);
    expect(ids).toEqual(["pr_start_month", "role", "work_location", "pay", "sg_age_band", "contract_term", "probation", "hours", "benefits", "personal_data", "ip"]);
  });
});

describe("IR8A / AIS: AIS and non-AIS employers, year-neutral, consistent in the checklist and short answer", () => {
  const ir8a = () => find(CITIZEN, "Employment income reporting to IRAS")!;
  it("checklist: AIS employers submit electronically; non-AIS employers give the form to the employee and need not submit it", () => {
    const d = ir8a().detail;
    expect(d).toContain("If your company is in the Auto-Inclusion Scheme (AIS), submit the information to IRAS electronically by 1 March; AIS employers do not give employees hardcopy forms");
    expect(d).toContain("If your company is not in the AIS, give the employee the hardcopy Form IR8A (and any appendices) by 1 March; non-AIS employers need not submit the forms to IRAS.");
  });
  it("checklist: all AIS conditions, continuous participation, the IRAS link, and no hardcoded qualifying year", () => {
    const d = ir8a().detail;
    expect(d).toContain("AIS is compulsory for employers with 5 or more employees, employers that received IRAS's \"Notice to File Employment Income of Employees Electronically\", and employers registered for AIS");
    expect(d).toContain("once registered, participation is continuous even if the number of employees falls below 5");
    expect(d).toContain(SG_AIS_URL);
    expect(SG_AIS_URL).toMatch(/^https:\/\/www\.iras\.gov\.sg\/taxes\/individual-income-tax\/employers\/auto-inclusion-scheme-\(ais\)-for-employment-income\//);
    expect(d).not.toMatch(/\b20(26|27)\b/);
    expect(ir8a().status).toBe("required");
  });
  it("short answer says the same: electronic for AIS, given to the employee otherwise, no year", () => {
    for (const a of [CITIZEN, PR]) {
      const s = hiringShortAnswer("Singapore", a);
      expect(s).toContain("prepare Form IR8A for the employee each year by 1 March (submit it to IRAS electronically if your company is in the Auto-Inclusion Scheme, which is compulsory with 5 or more employees, after IRAS's Notice to File, or once registered; otherwise give it to the employee, as non-AIS employers need not submit it to IRAS)");
      expect(s).not.toMatch(/report the employee's employment income to IRAS/);
      expect(s).not.toMatch(/\b20(26|27)\b/);
    }
  });
});

describe("Annex B: removed for Singapore; the Philippines keeps it", () => {
  it("no Annex B in any Singapore contract", () => {
    for (const v of [{}, { contract_term: "Fixed-term" }, { probation: "6 months" }, { contract_term: "" }] as Record<string, string>[]) {
      const t = contract({ ...CITIZEN, ...v }).text;
      expect(t).not.toMatch(/ANNEX B|regular employment/i);
      expect(t).toContain("ANNEX A – Duties");
    }
  });
  it("the Philippines still gets Annex B and the Article 296 wording", () => {
    const ph = sampleContract("Philippines", { worker_type: "Employee", contract_term: "Regular (permanent)", probation: "6 months" }).text;
    expect(ph).toContain("ANNEX B – Standards for regular employment");
    expect(ph).toContain("Article 296 of the Labor Code");
  });
});

describe("Key Employment Terms placeholders (MOM's KET list)", () => {
  it("compensation adds fixed allowances and bonuses as placeholders, with no values invented", () => {
    const c = clause(CITIZEN, "COMPENSATION");
    expect(c).toContain("Fixed allowances: [list any fixed allowances and amounts, or state none].");
    expect(c).toContain("Bonuses and other salary-related components: [describe any bonus or incentive, or state none].");
  });
  it("leave names the leave types, with sick leave from 3 months' service", () => {
    expect(clause(CITIZEN, "HOLIDAYS AND LEAVE")).toBe(countryLaw("Singapore")!.contract!.leave);
    // Step 13 (M5): the medical consultation fee and the parental leave types are named.
    expect(clause(CITIZEN, "HOLIDAYS AND LEAVE")).toContain("paid outpatient sick leave and hospitalisation leave from 3 months' service, and paid public holidays.");
    expect(clause(CITIZEN, "HOLIDAYS AND LEAVE")).toContain("Where eligible, the Employee is also entitled to maternity, paternity, shared parental and childcare leave under the Employment Act 1968 and the government-paid leave schemes, as MOM describes them [state the leave types and days that apply].");
  });
  it("medical benefits are a placeholder, without duplication when medical benefits were chosen", () => {
    // Step 13 (M5): optional medical insurance does not replace the statutory consultation fees and leave.
    const MED = "Medical benefits: [state any medical benefits, such as medical insurance, or state none]. Any medical insurance is in addition to, and does not replace, the medical consultation fees and leave in the Holidays and leave clause.";
    expect(clause(CITIZEN, "BENEFITS")).toBe(`The Employee receives the benefits required by law. ${MED} [Add any other company benefits.]`);
    expect(clause({ ...CITIZEN, benefits: "No" }, "BENEFITS")).toBe(clause(CITIZEN, "BENEFITS"));
    expect(clause({ ...CITIZEN, benefits: "Extra paid leave" }, "BENEFITS")).toBe(`In addition to statutory benefits, the Employee receives: Extra paid leave [give details, amounts and eligibility]. ${MED}`);
    const med = clause({ ...CITIZEN, benefits: "Medical insurance or other medical benefits" }, "BENEFITS");
    expect(med).toBe("In addition to statutory benefits, the Employee receives: Medical insurance or other medical benefits [give details, amounts and eligibility]. Any medical insurance is in addition to, and does not replace, the medical consultation fees and leave in the Holidays and leave clause.");
  });
  it("overtime rate and payment period are asked for, with MOM's PME exception, while Part IV stays conditional", () => {
    // Step 11 (H1): at S$2,000 Part IV applies, so that case moved to tests/gld_step11_sg_high_fixes.test.ts.
    for (const a of [CITIZEN, { ...CITIZEN, hours: "" }, { ...CITIZEN, manual_work: "Not sure" }]) {
      const h = clause(a, "WORKING HOURS");
      expect(h).toContain("Where Part IV of the Employment Act 1968 applies");
      expect(h).toMatch(/\[Overtime: state the overtime rate of pay and, if different from the salary period, the overtime payment period\. MOM's guidance allows these to be left out of the Key Employment Terms only for a professional, manager or executive \(PME\) to whom overtime pay does not apply\.\]$/);
    }
  });
});

describe("Singapore benefits options", () => {
  const opts = (c: string) => hiringQuestions(c, { worker_type: "Employee", sg_residency: "Singapore Citizen", engaging_entity: "Yes, our company is registered in Singapore" }).find((q) => q.id === "benefits")!.options;
  it("Singapore has its own options with no Philippine terms; other countries are unchanged", () => {
    expect(opts("Singapore")).toEqual(SG_BENEFIT_OPTIONS);
    expect(opts("Singapore")!.join(" ")).not.toMatch(/HMO|rice/i);
    for (const c of ["Malaysia", "Philippines", "India"]) expect(opts(c)).toEqual(["Statutory only", "HMO / health cover", "Extra paid leave", "Allowances (rice, transport, internet)"]);
  });
});

describe("Low-priority wording", () => {
  it("place of work is phrased from the answer, with the address as a placeholder, in the contract and offer letter", () => {
    expect(sgPlaceOfWork("At our office in Singapore")).toBe("the Employer's office at [office address in Singapore]");
    expect(sgPlaceOfWork("Remote, from home")).toBe("the Employee's home in Singapore [confirm the address and any days at the Employer's office]");
    expect(sgPlaceOfWork("Hybrid")).toBe("the Employer's office at [office address in Singapore] and the Employee's home, under a hybrid arrangement [state the office and home days]");
    expect(sgPlaceOfWork(undefined)).toBe("[place of work]");
    expect(clause(CITIZEN, "POSITION AND DUTIES")).toContain("Place of work: the Employer's office at [office address in Singapore] and the Employee's home, under a hybrid arrangement [state the office and home days].");
    const offer = SCENARIOS.hiring!.result("Singapore", CITIZEN, { description: "hire and send an offer letter" }).drafts[1]!.text;
    // Step 14 (L2): the offer letter is written to "you", so it says "our office" and "your home"; the contract keeps its defined terms.
    expect(offer).toContain("at our office at [office address in Singapore] and your home, under a hybrid arrangement");
    expect(offer).not.toMatch(/at Hybrid\./);
    // other countries keep the answer as given
    expect(sampleContract("Malaysia", { worker_type: "Employee", work_location: "Hybrid" }).text).toContain("Place of work: Hybrid.");
  });
  it("governing law names the Employment Contract; the dispute clause names the tribunal's jurisdiction", () => {
    expect(clause(CITIZEN, "GOVERNING LAW")).toBe("This Employment Contract is governed by the laws of Singapore.");
    expect(clause(CITIZEN, "DISPUTES")).toBe("The parties will first try to resolve any employment dispute through the Tripartite Alliance for Dispute Management. Claims within the jurisdiction of the Employment Claims Tribunals are heard by the Employment Claims Tribunals.");
    expect(sampleContract("Malaysia", { worker_type: "Employee" }).text).toContain("This Agreement is governed by the laws of Malaysia.");
  });
  it("the placeholder list leaves out the disclaimer's [bracketed] and the signature boxes for Singapore only", () => {
    const p = contract(CITIZEN).placeholders;
    expect(p).not.toContain("[bracketed]");
    expect(p).not.toContain("[ ]");
    expect(p).toContain("[office address in Singapore]");
    expect(p).toContain("[list any fixed allowances and amounts, or state none]");
    expect(sampleContract("Malaysia", { worker_type: "Employee" }).placeholders).toContain("[bracketed]");
  });
});

describe("Contract consistency for permanent and fixed-term roles", () => {
  it("permanent and fixed-term Singapore contracts keep the Step 7 clauses and contain no Philippine terms", () => {
    for (const a of [CITIZEN, PR, { ...CITIZEN, contract_term: "Fixed-term" }, { ...PR, contract_term: "Fixed-term", probation: "No probation" }]) {
      const t = contract(a).text;
      expect(t).not.toMatch(/regular employment|Labor Code|HMO|rice|13th month|social security|statutory minimum wage/i);
      expect(t).toMatch(/12\. GOVERNING LAW\nThis Employment Contract is governed by the laws of Singapore\./);
    }
    expect(clause({ ...CITIZEN, contract_term: "Fixed-term" }, "TERMINATION")).toMatch(/^After probation, before the fixed term ends/);
  });
});
