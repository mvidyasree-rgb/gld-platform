// Built-in local-law checks. Deliberately few and conservative: each states a
// well-established rule, and the guidance says what to verify. They supplement a
// customer's playbook; they are not a complete statement of any country's law.

import { GDPR_COUNTRIES } from "./countries.js";
import { PlaybookRuleSchema, type PlaybookRule, type PlaybookRuleInput } from "./schemas.js";

const RULES: PlaybookRuleInput[] = [
  {
    id: "local.non_compete_compensation",
    title: "Post-employment non-compete without compensation",
    category: "non_compete",
    severity: "high",
    applies_to: ["employment"],
    countries: ["Germany", "France"],
    check: {
      kind: "prohibited",
      patterns: ["non-?compet", "not\\s+(?:to\\s+)?compete", "wettbewerbsverbot", "non-?concurrence"],
      unless: ["compensat", "karenzentsch", "indemnit[eé]", "contrepartie financi"],
    },
    guidance:
      "In Germany (§ 74 HGB) an employee's post-employment non-compete binds the employee only if the employer pays " +
      "compensation of at least half the most recent contractual remuneration for each year of the restriction. " +
      "In France, case law requires financial compensation for an employee non-compete to be valid. " +
      "Add compensation or remove the restriction, and have counsel confirm duration and scope.",
    redline: {
      action: "replace",
      text:
        "For [duration, max. 24 months] after the end of employment, the Employee shall not [scope of restricted activity] " +
        "in [territory]. For the duration of this restriction the Employer shall pay the Employee compensation of at least " +
        "50% of the Employee's most recent contractual remuneration, payable monthly.",
      rationale: "Without compensation the non-compete is likely unenforceable against the employee.",
    },
  },
  {
    id: "local.gdpr_processor_terms",
    title: "Personal data processing without processor terms",
    category: "data_protection",
    severity: "high",
    applies_to: ["vendor", "customer"],
    countries: GDPR_COUNTRIES,
    check: {
      kind: "required_if",
      when: ["personal\\s+data", "personenbezogene\\s+daten", "donn[ée]es\\s+personnelles"],
      patterns: [
        "article\\s*28",
        "art\\.?\\s*28",
        "data\\s+processing\\s+(?:agreement|addendum|terms)",
        "\\bDPA\\b",
        "auftragsverarbeitung",
      ],
    },
    guidance:
      "Under the GDPR (and UK GDPR), where a supplier processes personal data on the customer's behalf, Article 28 requires " +
      "a binding contract with specific processor terms (instructions, confidentiality, security, sub-processors, deletion, audits). " +
      "Attach a data processing agreement or add Article 28 terms.",
    redline: {
      action: "insert",
      text:
        "Data Protection. To the extent the Supplier processes personal data on behalf of the Customer, the parties shall " +
        "comply with the data processing agreement in Schedule [X], which sets out the terms required by Article 28 GDPR.",
      rationale: "Article 28 GDPR processor terms are mandatory when the supplier processes personal data for the customer.",
    },
  },
];

export const BUILTIN_LOCAL_LAW_RULES: readonly PlaybookRule[] = Object.freeze(RULES.map((r) => PlaybookRuleSchema.parse(r)));
