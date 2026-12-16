// Checklist vocabulary for the prototype. Not production code.
// severity (from the knowledge pack) says how important an item is; status (computed) says what we found.

export const SEVERITY = Object.freeze(["required", "recommended"]);
export const STATUS = Object.freeze({
  COMPLIANT: "compliant",           // evidence shows the requirement is met
  RISK: "risk",                     // evidence shows it is not met, or likely not met
  NEEDS_FACT: "needs_fact",         // a fact or document needed to decide is missing; a question is asked
  NOT_APPLICABLE: "not_applicable", // an applicability rule excludes it, based on a stated fact
  UNVERIFIED: "unverified",         // the rule needed to decide is not source-checked in the knowledge base
});
export const STATUSES = Object.freeze(Object.values(STATUS));

/** Worst-first order used to combine sub-results (e.g. KET items into one KET result). */
const RANK = { risk: 4, unverified: 3, needs_fact: 2, compliant: 1, not_applicable: 0 };
export const worst = (statuses) => statuses.reduce((a, s) => (RANK[s] > RANK[a] ? s : a), STATUS.NOT_APPLICABLE);

/** How each status maps onto the existing, approved UI labels (src/gld/public/customer.js CHECK_STATUS). No UI change. */
export const UI_MAPPING = Object.freeze({
  compliant: { ui_status: "ok", label: "Covered" },
  risk: { ui_status: "risk", label: "Needs attention" },
  needs_fact: { ui_status: "check", label: "Check", detail_prefix: "We need: " },
  unverified: { ui_status: "check", label: "Check", detail_prefix: "Not confirmed: " },
  not_applicable: { ui_status: "ok", label: "Covered", detail_prefix: "Not applicable: " },
});
