// The synthetic documents used by the model evaluation, the replay and the regression tests. Fictional parties only.
import { PR_HIRE_SCENARIO } from "../demo-pr-hire.mjs";

export const SAMPLE = PR_HIRE_SCENARIO.contract_text;
export const COMPLETE = SAMPLE
  .replace("Medical leave is granted in accordance with the Company's policy.", "Outpatient sick leave: 14 days a year after 3 months' service. Hospitalisation leave: up to 60 days a year, inclusive of outpatient sick leave.")
  .replace("with a one-hour lunch break.", "with a one-hour lunch break. Your rest day is Sunday.")
  .replace("13. Personal data", "You are covered by the Company's group insurance and medical benefits.\n\n13. Personal data");
export const NO_START = COMPLETE.replace("Your employment starts on 1 December 2026.", "");

export const DOCS = [
  { id: "sample", label: "Sample contract (deliberate defects)", text: SAMPLE, facts: { has_fixed_deductions: null } },
  { id: "complete", label: "Sample with all KET items added", text: COMPLETE, facts: { has_fixed_deductions: false } },
  { id: "no_start", label: "Complete variant with the start date removed", text: NO_START, facts: { has_fixed_deductions: false } },
];

/** The PR-hire scenario with another contract text and the document's stated facts. */
export function scenarioFor(doc) {
  const s = JSON.parse(JSON.stringify(PR_HIRE_SCENARIO));
  s.contract_text = doc.text;
  Object.assign(s.facts.employee, doc.facts);
  return s;
}
