// Step 14: the remaining findings of the final Singapore audit (E1–E4, L1, L2) and the document completion safeguard. Singapore only.
// Sources: Employment Act 1968 read on Singapore Statutes Online (version in force from 5/12/2025): s. 9(1) (a contract for a
// specified piece of work ends when the work is completed), s. 10(2), s. 11; CPF Board's PR-year rule (as used since Step 13).
// No new legal rule is added: early termination of project-based employment is left as a placeholder for a Singapore lawyer.
import { describe, expect, it } from "vitest";
import { countryLaw } from "../src/gld/services/country_law.js";
import {
  sampleContract, sgDocumentReadiness, sgNonSgdPay, sgNotReadyNotice, sgOfferPlaceOfWork, sgOfferProbation, sgParseMonth,
  sgPlaceOfWork, sgPrYear, sgProbationAnswer, singaporeCpf, SG_NOT_READY, SG_PROBATION_CONFIRM,
} from "../src/gld/services/hiring.js";
import { SCENARIOS } from "../src/gld/services/scenarios.js";

const CO = { worker_type: "Employee", engaging_entity: "Yes, our company is registered in Singapore", personal_data: "Yes", ip: "Yes" };
const CIT: Record<string, string> = { ...CO, sg_residency: "Singapore Citizen", role: "Analyst", work_location: "Hybrid", pay: "SGD 4,200", manual_work: "No", sg_age_band: "55 or below", hours: "8 hours a day, Monday to Friday" };
const PR = (pr_start_month?: string): Record<string, string> => ({ ...CIT, sg_residency: "Singapore Permanent Resident (PR)", ...(pr_start_month ? { pr_start_month } : {}) });
type Draft = { kind: string; text: string; placeholders: string[]; review_note: string };
const result = (a: Record<string, string>, country = "Singapore") =>
  SCENARIOS.hiring!.result(country, a, { description: "hire an employee and send an offer letter" }) as unknown as { drafts: Draft[]; next_steps: string[]; checklist: { topic: string; detail: string }[] };
const docs = (a: Record<string, string>, country = "Singapore") => {
  const d = result(a, country).drafts;
  return { contract: d.find((x) => x.kind !== "offer_letter")!, offer: d.find((x) => x.kind === "offer_letter")! };
};
const section = (text: string, heading: string) => text.match(new RegExp(`\\d+\\. ${heading}\\n([^\\n]*)`))?.[1] ?? "";
const ON = new Date("2026-12-17T12:00:00");
const CPF_BASE = countryLaw("Singapore")!.employee.find((p) => p.topic === "CPF contributions")!.detail;

describe("E1: probation is the same in the offer letter and the contract", () => {
  it("when probation is not answered, neither document assumes there is or isn't probation", () => {
    for (const a of [CIT, { ...CIT, probation: "Not sure" }, { ...CIT, probation: "Not provided" }]) {
      const { contract, offer } = docs(a);
      const o = section(offer.text, "START DATE AND PROBATION");
      expect(o).toBe(`Start date: [start date]. ${SG_PROBATION_CONFIRM}`);
      expect(offer.text).not.toMatch(/There is no probation(ary)? period|You will be on probation/);
      expect(section(contract.text, "START DATE AND EMPLOYMENT STATUS")).toContain(SG_PROBATION_CONFIRM);
      expect(contract.text).not.toContain("There is no probation period.");
      expect(section(contract.text, "TERMINATION")).toMatch(/^After any probation period, /);
    }
  });
  it("when there is no probation, both documents say so in the same words", () => {
    const { contract, offer } = docs({ ...CIT, probation: "No probation" });
    expect(section(offer.text, "START DATE AND PROBATION")).toBe("Start date: [start date]. There is no probation period.");
    expect(section(contract.text, "START DATE AND EMPLOYMENT STATUS")).toBe("Employment starts on [start date]. There is no probation period.");
    expect(offer.text + contract.text).not.toContain(SG_PROBATION_CONFIRM);
    expect(section(contract.text, "TERMINATION")).toMatch(/^Either party may end employment/);
  });
  it("when a probation period is given, both documents use the same period", () => {
    for (const [answer, period] of [["3 months", "3 months"], ["6 months", "6 months"], ["1 month", "1 month"]]) {
      const { contract, offer } = docs({ ...CIT, probation: answer! });
      expect(section(offer.text, "START DATE AND PROBATION")).toBe(`Start date: [start date]. You will be on probation for ${period}, as set out in the employment contract.`);
      expect(section(contract.text, "START DATE AND EMPLOYMENT STATUS")).toContain(`The Employee is on probation for ${period}, during which`);
      expect(offer.text + contract.text).not.toContain("[probation period]");
      expect(section(contract.text, "TERMINATION")).toMatch(/^After probation, /);
    }
  });
  it("reads the answer once for both documents", () => {
    expect(sgProbationAnswer(undefined).state).toBe("unknown");
    expect(sgProbationAnswer("Not sure").state).toBe("unknown");
    expect(sgProbationAnswer("No probation")).toEqual({ state: "no", period: "" });
    expect(sgProbationAnswer("None").state).toBe("no");
    expect(sgProbationAnswer("3 months")).toEqual({ state: "yes", period: "3 months" });
    expect(sgProbationAnswer("Yes")).toEqual({ state: "yes", period: "[probation period]" });
    expect(sgOfferProbation("Yes")).toBe("You will be on probation for [probation period], as set out in the employment contract.");
  });
  it("other countries keep their offer-letter probation wording", () => {
    expect(docs({ worker_type: "Employee", role: "Analyst", pay: "MYR 5,000 per month" }, "Malaysia").offer.text).toContain("There is no probationary period.");
    expect(docs({ worker_type: "Employee", role: "Analyst", pay: "PHP 40,000 per month", probation: "6 months" }, "Philippines").offer.text).toContain("You will be on probation for 6 months (not more than six months).");
  });
});

describe("E2: a salary not in SGD is flagged, never converted", () => {
  it("USD: the offer letter, the contract and the CPF item all flag it", () => {
    const a = { ...CIT, pay: "USD 3,000 per month" };
    const { contract, offer } = docs(a);
    const note = "The salary you entered (USD 3,000 per month) is not clearly stated in Singapore dollars (SGD)";
    expect(section(offer.text, "SALARY")).toBe(`USD 3,000 per month, with CPF contributions and the statutory benefits required by law. [${note}. Confirm the salary currency, and how CPF contributions apply to it, before issuing this letter. GLD has not converted it to SGD.]`);
    expect(section(contract.text, "COMPENSATION")).toContain(`The Employee is paid USD 3,000 per month [${note}. Confirm the salary currency, and how CPF contributions apply to it, before using this contract. GLD has not converted it to SGD.], by bank transfer.`);
    expect(result(a).checklist.find((c) => c.topic === "CPF contributions")!.detail).toContain(`${note}: confirm the salary currency and how CPF contributions apply to it. GLD has not converted it to SGD.`);
    // no exchange rate and no converted amount anywhere
    expect(offer.text + contract.text).not.toMatch(/exchange rate|S\$\s?[\d,]{4,}/i);
    expect(offer.text).not.toContain("Basic monthly salary");
  });
  it("a bare dollar sign is not assumed to be SGD", () => {
    expect(sgNonSgdPay({ pay: "$4,200" })).toBe("$4,200");
    expect(section(docs({ ...CIT, pay: "$4,200" }).offer.text, "SALARY")).toContain("[The salary you entered ($4,200) is not clearly stated in Singapore dollars (SGD).");
  });
  it("SGD: nothing is flagged", () => {
    for (const pay of ["SGD 4,200", "S$4,200 per month", "4200 Singapore dollars"]) {
      const a = { ...CIT, pay };
      expect(sgNonSgdPay(a)).toBeNull();
      const { contract, offer } = docs(a);
      expect(offer.text + contract.text).not.toContain("not clearly stated in Singapore dollars");
      expect(result(a).checklist.find((c) => c.topic === "CPF contributions")!.detail).not.toContain("not clearly stated in Singapore dollars");
    }
    expect(section(docs(CIT).offer.text, "SALARY")).toBe("Basic monthly salary: SGD 4,200, with CPF contributions and the statutory benefits required by law.");
  });
});

describe("E3: the date someone became a PR", () => {
  it("reads month and year, and full dates, to the same month", () => {
    expect(sgParseMonth("March 2025")).toEqual({ y: 2025, m: 2 });
    expect(sgParseMonth("15 March 2025")).toEqual({ y: 2025, m: 2, d: 15 });
    expect(sgParseMonth("15th Mar 2025")).toEqual({ y: 2025, m: 2, d: 15 });
    expect(sgParseMonth("March 15, 2025")).toEqual({ y: 2025, m: 2, d: 15 });
    expect(sgParseMonth("2025-03-15")).toEqual({ y: 2025, m: 2, d: 15 });
    expect(sgParseMonth("15/03/2025")).toEqual({ y: 2025, m: 2, d: 15 });
    expect(sgParseMonth("03/2025")).toEqual({ y: 2025, m: 2 });
    expect(sgParseMonth("2025-03")).toEqual({ y: 2025, m: 2 });
  });
  it("works out the same PR year from a full date as from its month (CPF Board's anniversary rule, unchanged)", () => {
    for (const s of ["15 March 2025", "2025-03-15", "March 2025"]) {
      const y = sgPrYear(s, ON)!;
      expect(y.year).toBe(2);
      expect(y.year2From).toEqual({ y: 2026, m: 3 });
      expect(y.year3From).toEqual({ y: 2027, m: 3 });
    }
    const cpf = singaporeCpf(CPF_BASE, PR("15 March 2025"), ON);
    expect(cpf).toContain("They became a PR on 15 March 2025, so on 17 December 2026 they are in year 2 of PR status (since 1 April 2026; year 3 starts on 1 April 2027)");
    expect(cpf).toContain("the year 2 rate is 9% from you and 15% from the employee");
    expect(singaporeCpf(CPF_BASE, PR("2025-03-15"), ON)).toContain("They became a PR on 15 March 2025,");
    expect(singaporeCpf(CPF_BASE, PR("March 2025"), ON)).toContain("They became a PR in March 2025,");
  });
  it("rejects invalid dates and asks for the date instead of guessing", () => {
    for (const s of ["31 February 2025", "29 February 2025", "2025-13-01", "2025-02-30", "15 Foo 2025", "0/03/2025", "sometime in 2025"]) expect(sgParseMonth(s)).toBeNull();
    expect(sgParseMonth("29 February 2024")).toEqual({ y: 2024, m: 1, d: 29 });
    const cpf = singaporeCpf(CPF_BASE, PR("31 February 2025"), ON);
    expect(cpf).toContain('The month they became a PR ("31 February 2025") could not be read, so GLD has not worked out which year of PR status, or which rate, applies.');
    expect(cpf).toContain("Confirm the date they became a PR.");
    expect(cpf).not.toMatch(/they are in year \d of PR status/);
  });
  it("does not guess between day/month and month/day", () => {
    expect(sgParseMonth("03/04/2025")).toBeNull();
    expect(sgParseMonth("04/04/2025")).toEqual({ y: 2025, m: 3, d: 4 });
    expect(singaporeCpf(CPF_BASE, PR("03/04/2025"), ON)).toContain('The date they became a PR ("03/04/2025") could be read as day/month or month/day, so GLD has not worked out which year of PR status');
  });
  it("does not accept a future date as a past PR date, even later in the current month", () => {
    expect(sgPrYear("20 December 2026", ON)).toBeNull();
    expect(sgPrYear("March 2027", ON)).toBeNull();
    expect(sgPrYear("2027-01-05", ON)).toBeNull();
    expect(sgPrYear("17 December 2026", ON)!.year).toBe(1);
    expect(sgPrYear("December 2026", ON)!.year).toBe(1);
    expect(singaporeCpf(CPF_BASE, PR("20 December 2026"), ON)).toContain("The date they became a PR (20 December 2026) is after 17 December 2026, so GLD has not worked out which year of PR status");
    expect(singaporeCpf(CPF_BASE, PR("March 2027"), ON)).toContain("The month they became a PR (March 2027) is after 17 December 2026");
  });
  it("a missing date asks for it", () => {
    const cpf = singaporeCpf(CPF_BASE, PR(), ON);
    expect(cpf).toContain("You did not give the month they became a PR, so GLD has not worked out which year of PR status, or which rate, applies.");
    expect(cpf).toContain("Confirm the date they became a PR.");
  });
});

describe("E4: project-based employment does not get the permanent notice clause", () => {
  it("project-based: ends on completion; early termination is a placeholder for a Singapore lawyer", () => {
    const { contract, offer } = docs({ ...CIT, contract_term: "Project-based", probation: "No probation" });
    expect(section(contract.text, "START DATE AND EMPLOYMENT STATUS")).toContain("Employment ends on completion of the project or of the phase for which the Employee was engaged.");
    const t = section(contract.text, "TERMINATION");
    expect(t).toBe("Before the project is completed, either party may end employment early only as this contract allows: [state whether early termination before the project is completed is allowed and, if so, the written notice (the same for both parties) or salary in lieu required; to be confirmed by a Singapore lawyer]. The Employer may dismiss for misconduct after due inquiry.");
    expect(t).not.toMatch(/fixed term|s\. 10\(3\)/);
    expect(section(offer.text, "START DATE, TERM AND PROBATION")).toContain("This employment is for the project [project name and scope]");
  });
  it("permanent and fixed-term keep their own wording", () => {
    const perm = section(docs({ ...CIT, contract_term: "Regular (permanent)", probation: "No probation" }).contract.text, "TERMINATION");
    expect(perm).toMatch(/^Either party may end employment by giving \[notice period – the same for both parties\] written notice, or by paying salary in lieu of notice \(Employment Act 1968, s\. 11\)\./);
    expect(perm).not.toContain("project");
    const fixed = section(docs({ ...CIT, contract_term: "Fixed-term", probation: "No probation" }).contract.text, "TERMINATION");
    expect(fixed).toMatch(/^Before the fixed term ends, either party may end employment early only as this contract allows:/);
    expect(fixed).not.toContain("project");
  });
});

describe("L1 and L2: offer letter wording", () => {
  it("no literal [bracketed] placeholder, and the real placeholders are kept", () => {
    for (const a of [CIT, { ...CIT, contract_term: "Fixed-term" }]) {
      const { contract, offer } = docs(a);
      for (const d of [contract, offer]) {
        expect(d.text).not.toContain("[bracketed]");
        expect(d.placeholders).not.toContain("[bracketed]");
        expect(d.placeholders).not.toContain("[ ]");
        expect(d.text).toContain("replace every placeholder in square brackets");
        expect(d.review_note).not.toContain("[bracketed]");
      }
      for (const p of ["[Your company name]", "[Recipient name]", "[manager's title]", "[start date]", "[date]"]) expect(offer.placeholders).toContain(p);
    }
    // other countries are unchanged
    const my = docs({ worker_type: "Employee", role: "Analyst" }, "Malaysia").offer;
    expect(my.text).toContain("replace every [bracketed] placeholder");
  });
  it("the offer letter addresses the recipient as you, for every work location", () => {
    for (const work_location of ["At our office in Singapore", "Remote, from home", "Hybrid", undefined]) {
      const { work_location: _, ...rest } = CIT;
      const { offer } = docs(work_location ? { ...rest, work_location } : rest);
      expect(offer.text).not.toMatch(/\bthe Employe(e|r)\b/);
    }
    expect(sgOfferPlaceOfWork("At our office in Singapore")).toBe("our office at [office address in Singapore]");
    expect(sgOfferPlaceOfWork("Remote, from home")).toBe("your home in Singapore [confirm the address and any days at our office]");
    expect(sgOfferPlaceOfWork("Hybrid")).toBe("our office at [office address in Singapore] and your home, under a hybrid arrangement [state the office and home days]");
    expect(sgOfferPlaceOfWork(undefined)).toBe("[place of work]");
  });
  it("the contract keeps its defined terms", () => {
    expect(sgPlaceOfWork("Hybrid")).toBe("the Employer's office at [office address in Singapore] and the Employee's home, under a hybrid arrangement [state the office and home days]");
    expect(docs(CIT).contract.text).toContain("Place of work: the Employer's office at [office address in Singapore] and the Employee's home");
  });
});

describe("Document completion safeguard", () => {
  it("counts the placeholders and legal-review notes left in a draft", () => {
    const r = sgDocumentReadiness("Pay [amount]. Notice [to be confirmed by a Singapore lawyer]. Name: [ ] Tax [tax adviser to confirm] [amount]");
    expect(r).toEqual({ ready: false, placeholders: ["[amount]", "[to be confirmed by a Singapore lawyer]", "[tax adviser to confirm]"], legal_review_notes: ["[to be confirmed by a Singapore lawyer]", "[tax adviser to confirm]"] });
    expect(sgDocumentReadiness("All complete. Signed: [ ]")).toEqual({ ready: true, placeholders: [], legal_review_notes: [] });
    expect(sgNotReadyNotice("All complete.", "offer letter")).toBe("");
  });
  it("every Singapore draft starts with a NOT READY TO ISSUE notice that matches what is left in it", () => {
    for (const a of [CIT, { ...CIT, contract_term: "Project-based" }, PR("March 2025"), { ...CIT, pay: "USD 3,000 per month" }]) {
      for (const [d, name] of [[docs(a).contract, "employment contract"], [docs(a).offer, "offer letter"]] as const) {
        const [first, ...rest] = d.text.split("\n\n");
        const body = rest.join("\n\n");
        const left = sgDocumentReadiness(body);
        expect(first).toBe(sgNotReadyNotice(body, name));
        expect(first).toMatch(new RegExp(`^${SG_NOT_READY} – This ${name} still contains ${left.placeholders.length} placeholders in square brackets`));
        expect(first).not.toMatch(/\[|\]/);
        expect(d.placeholders.length).toBe(left.placeholders.length);
        expect(d.review_note).toContain("It is not ready to issue while any placeholder in square brackets or legal-review note remains.");
        if (name === "employment contract") expect(left.legal_review_notes.length).toBeGreaterThan(0);
        if (left.legal_review_notes.length) expect(first).toContain(`including ${left.legal_review_notes.length} that need`);
      }
    }
  });
  it("legal-review notes are counted, not removed or filled in", () => {
    const { contract } = docs(CIT);
    const notes = sgDocumentReadiness(contract.text).legal_review_notes;
    expect(notes).toContain("[to be confirmed by a Singapore lawyer]");
    for (const n of notes) expect(contract.text).toContain(n);
  });
  it("next steps tell the employer not to issue an unfinished draft", () => {
    const steps = result(CIT).next_steps;
    expect(steps).toContain("Do not issue the employment contract or offer letter while any placeholder in square brackets or legal-review note remains: each Singapore draft starts with a NOT READY TO ISSUE notice until then.");
    expect(steps).toContain("Fill in the placeholders in square brackets in the sample employment contract and the offer letter.");
  });
  it("other countries and out-of-scope Singapore matters get no notice", () => {
    for (const c of ["Malaysia", "Philippines", "India", "United Kingdom"]) {
      const r = result({ worker_type: "Employee", role: "Analyst" }, c);
      for (const d of r.drafts) expect(d.text).not.toContain(SG_NOT_READY);
      expect(r.next_steps.join(" ")).not.toContain(SG_NOT_READY);
      expect(r.next_steps.join(" ")).toContain("Fill in the [bracketed] placeholders");
    }
    expect(sampleContract("Malaysia", { worker_type: "Employee" }).text).not.toContain(SG_NOT_READY);
    const out = result({ ...CIT, sg_residency: "Employment Pass holder" });
    expect(out.drafts).toEqual([]);
  });
});
