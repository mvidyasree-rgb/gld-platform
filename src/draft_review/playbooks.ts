// Example customer playbook for buying from vendors. Customers supply their own
// playbooks in the same shape; this one is a sensible starting point and test fixture.
// Every rule applies only to vendor contracts: an employment contract or NDA has no
// limitation-of-liability, termination-for-convenience or vendor payment clauses to check.

import { PlaybookSchema, type Playbook, type PlaybookInput } from "./schemas.js";

const VENDOR_PLAYBOOK: PlaybookInput = {
  id: "vendor-standard",
  name: "Standard vendor contract playbook (customer side)",
  rules: [
    {
      id: "vendor.liability_cap_required",
      title: "Limitation of liability missing",
      category: "liability",
      severity: "high",
      applies_to: ["vendor"],
      check: {
        kind: "required",
        patterns: ["limitation\\s+of\\s+liability", "liability[^.]{0,120}(?:shall\\s+not\\s+exceed|limited\\s+to|capped)"],
      },
      guidance: "Every vendor contract needs a mutual limitation of liability with carve-outs for fraud, wilful misconduct and data breaches.",
      redline: {
        action: "insert",
        text:
          "Limitation of Liability. Each party's total liability under this Agreement shall not exceed the fees paid or payable " +
          "in the 12 months before the claim arose, except for liability for fraud, wilful misconduct, breach of confidentiality " +
          "or data protection obligations, which shall not be limited.",
        rationale: "Caps both parties' exposure while keeping the customer's key protections uncapped.",
      },
    },
    {
      id: "vendor.no_unlimited_customer_liability",
      title: "Unlimited liability for the customer",
      category: "liability",
      severity: "critical",
      applies_to: ["vendor"],
      check: {
        kind: "prohibited",
        patterns: ["customer[^.]{0,80}unlimited\\s+liability", "liability\\s+of\\s+the\\s+customer\\s+shall\\s+not\\s+be\\s+limited"],
      },
      guidance: "The customer must never accept unlimited liability. Liability should be mutual and capped.",
      redline: {
        action: "replace",
        text: "Each party's liability is subject to the Limitation of Liability clause.",
        rationale: "Removes one-sided unlimited exposure for the customer.",
      },
    },
    {
      id: "vendor.one_sided_indemnity",
      title: "One-sided customer indemnity",
      category: "indemnity",
      severity: "high",
      applies_to: ["vendor"],
      check: {
        kind: "prohibited",
        patterns: ["customer\\s+shall\\s+(?:defend,?\\s+)?indemnify"],
        unless: ["supplier\\s+shall\\s+(?:defend,?\\s+)?indemnify", "each\\s+party\\s+shall\\s+indemnify", "mutual"],
      },
      guidance: "Customer indemnities must be mutual or limited to third-party claims caused by the customer's breach.",
      redline: {
        action: "replace",
        text:
          "Each party shall indemnify the other against third-party claims to the extent caused by its breach of this Agreement " +
          "or its negligence, subject to the Limitation of Liability clause.",
        rationale: "Makes the indemnity mutual and fault-based.",
      },
    },
    {
      id: "vendor.auto_renewal",
      title: "Automatic renewal",
      category: "renewal",
      severity: "medium",
      applies_to: ["vendor"],
      check: {
        kind: "prohibited",
        patterns: ["automatic(?:ally)?\\s+renew", "auto-?renew", "renew\\s+automatically"],
        unless: ["at\\s+least\\s+(?:60|90)\\s+days"],
      },
      guidance: "Avoid automatic renewal, or require at least 60 days' notice to stop it so renewals can be tracked.",
      redline: {
        action: "replace",
        text:
          "This Agreement shall renew for successive 12-month terms only if both parties agree in writing at least 60 days " +
          "before the end of the then-current term.",
        rationale: "Prevents unplanned renewals and price increases.",
      },
    },
    {
      id: "vendor.payment_terms",
      title: "Payment term shorter than 30 days",
      category: "payment",
      severity: "medium",
      applies_to: ["vendor"],
      check: {
        kind: "numeric_limit",
        clause_patterns: ["payment", "invoice", "payable"],
        value_pattern: "(\\d+)\\s*(?:calendar\\s+|business\\s+)?days",
        min: 30,
        unit: "days",
      },
      guidance: "Our standard payment term is at least 30 days from receipt of a correct invoice.",
      redline: {
        action: "replace",
        text: "The Customer shall pay each correct and undisputed invoice within 30 days of receipt.",
        rationale: "Aligns with the standard 30-day payment cycle.",
      },
    },
    {
      id: "vendor.unilateral_changes",
      title: "Supplier can change terms unilaterally",
      category: "amendment",
      severity: "high",
      applies_to: ["vendor"],
      check: {
        kind: "prohibited",
        patterns: [
          "(?:supplier|vendor|provider)\\s+may\\s+(?:amend|modify|change|update)\\s+(?:these\\s+terms|this\\s+agreement|the\\s+terms)",
          "at\\s+its\\s+sole\\s+discretion[^.]{0,60}(?:amend|modify|change)",
        ],
      },
      guidance: "Changes to the agreement must be agreed in writing by both parties.",
      redline: {
        action: "replace",
        text: "No amendment to this Agreement is effective unless it is in writing and signed by both parties.",
        rationale: "Stops the supplier changing price or scope without consent.",
      },
    },
    {
      id: "vendor.termination_for_convenience",
      title: "No termination for convenience",
      category: "termination",
      severity: "medium",
      applies_to: ["vendor"],
      check: {
        kind: "required",
        patterns: ["terminat\\w*[^.]{0,80}for\\s+(?:its\\s+)?convenience", "terminat\\w*[^.]{0,60}(?:at\\s+any\\s+time|without\\s+cause)"],
      },
      guidance: "The customer should be able to terminate for convenience on reasonable notice.",
      redline: {
        action: "insert",
        text: "Termination for Convenience. The Customer may terminate this Agreement for convenience on 30 days' written notice.",
        rationale: "Gives the customer an exit if the service no longer meets its needs.",
      },
    },
    {
      id: "vendor.governing_law",
      title: "Governing law not stated",
      category: "governing_law",
      severity: "low",
      applies_to: ["vendor"],
      check: { kind: "required", patterns: ["governed\\s+by\\s+(?:and\\s+construed\\s+in\\s+accordance\\s+with\\s+)?the\\s+laws?\\s+of"] },
      guidance: "State the governing law (ideally the customer's home jurisdiction) and the courts with jurisdiction.",
      redline: {
        action: "insert",
        text: "Governing Law. This Agreement is governed by the laws of [Customer's country], and the courts of [city] have exclusive jurisdiction.",
        rationale: "Avoids uncertainty about which law and courts apply.",
      },
    },
  ],
};

export const DEFAULT_VENDOR_PLAYBOOK: Playbook = PlaybookSchema.parse(VENDOR_PLAYBOOK);

// ---------------------------------------------------------------- baseline checks
// Built-in checks for clauses that are plainly one-sided whatever the contract type or country.
// They run alongside any playbook (see reviewContract's `use_baseline_checks`) so a contract that
// no playbook covers, such as an employment contract, is still read for the obvious red flags.
// They state no country's law: the guidance says why the clause is risky and what to check.

/** A post-termination restraint: non-compete wording, or "shall not work for / engage in …". */
const RESTRAINT = String.raw`non-?compet|not\s+(?:to\s+)?compete|restrictive\s+covenant|shall\s+not[^.]{0,80}\b(?:work\s+(?:for|with)|be\s+(?:employed|engaged)\s+by|engage\s+in|join|provide\s+services\s+to|carry\s+on|be\s+(?:involved|interested)\s+in)`;
const AFTER_END = String.raw`\b(?:after|following|from)\s+(?:the\s+)?(?:termination|end|expiry|cessation)|post-?(?:termination|employment)|after\s+(?:the\s+)?(?:employee|consultant|contractor|worker)\s+(?:leaves|ceases)`;
/** Longer than two years: 3+ years, 25+ months, or no end at all. */
const OVER_TWO_YEARS = String.raw`\b(?:[3-9]|[1-9]\d)\s*(?:\(\s*\d+\s*\)\s*)?(?:years?|yrs?)\b|\b(?:three|four|five|six|seven|eight|nine|ten|fifteen|twenty)\s*(?:\(\s*\d+\s*\)\s*)?years?\b|\b(?:2[5-9]|[3-9]\d|\d{3})\s*(?:\(\s*\d+\s*\)\s*)?months?\b|\bindefinite(?:ly)?\b|in\s+perpetuity|\bperpetual\b|without\s+(?:any\s+)?time\s+limit`;
const UNLIMITED_SCOPE = String.raw`anywhere\s+in\s+the\s+world|world-?wide|throughout\s+the\s+world|\bany\s+(?:country|territory|jurisdiction)\b|without\s+(?:any\s+)?(?:geographic(?:al)?|territorial)\s+(?:limit|restriction)|\bfor\s+any\s+(?:business|company|employer|person|entity|organi[sz]ation)\b|\bany\s+(?:business|company|employer|person|entity|organi[sz]ation)\s+(?:whatsoever|anywhere|of\s+any\s+kind)|in\s+any\s+(?:capacity|business|industry|field)\s+whatsoever`;
const ANY_REASON = String.raw`(?:for\s+any\s+(?:or\s+no\s+)?reason|for\s+no\s+reason|without\s+(?:any\s+)?(?:cause|reason)|at\s+(?:its|their)\s+(?:sole\s+|absolute\s+)?discretion)`;
const WITHOUT_NOTICE = String.raw`without\s+(?:any\s+)?(?:prior\s+)?notice`;

const BASELINE_RULES: PlaybookInput["rules"] = [
  {
    id: "baseline.non_compete_long",
    title: "Very long post-termination non-compete",
    category: "non_compete",
    severity: "high",
    check: { kind: "all_of", groups: [[RESTRAINT], [AFTER_END], [OVER_TWO_YEARS]] },
    guidance:
      "This restriction on working elsewhere lasts more than two years after the contract ends. Restraints after the end of a " +
      "contract are enforced, if at all, only when they are no wider or longer than needed to protect a legitimate business " +
      "interest, and some countries do not enforce them against employees at all. Ask for a much shorter period, or a " +
      "narrower restriction such as not soliciting clients, and have a lawyer check what is enforceable in this country.",
  },
  {
    id: "baseline.non_compete_unlimited_scope",
    title: "Post-termination non-compete with unlimited scope",
    category: "non_compete",
    severity: "high",
    check: { kind: "all_of", groups: [[RESTRAINT], [AFTER_END], [UNLIMITED_SCOPE]] },
    guidance:
      "This restriction after the contract ends covers any business or the whole world, so it could stop the person working " +
      "in their field at all. Restraints this wide are rarely enforceable and are a strong sign the contract is one-sided. " +
      "Limit it to named competitors, the activities actually performed and the places actually served, or remove it, " +
      "and have a lawyer check what is enforceable in this country.",
  },
  {
    id: "baseline.termination_without_notice",
    title: "Termination without notice or pay",
    category: "termination",
    severity: "high",
    check: {
      kind: "prohibited",
      patterns: [
        // "without notice or pay", unless it is limited to misconduct, breach or cause
        String.raw`terminat\w*[^.]{0,100}${WITHOUT_NOTICE}\s+(?:or|and)\s+(?:without\s+)?(?:any\s+)?(?:pay|payment|compensation|salary)\b(?![^.]{0,60}(?:misconduct|for\s+cause|breach|fraud|dishonest))`,
        String.raw`terminat\w*[^.]{0,100}${WITHOUT_NOTICE}[^.]{0,80}${ANY_REASON}`,
        String.raw`terminat\w*[^.]{0,100}${ANY_REASON}[^.]{0,80}${WITHOUT_NOTICE}`,
      ],
    },
    guidance:
      "This clause lets the contract be ended at once, for any reason or without notice or payment. Most legal systems require " +
      "reasonable notice, or pay instead of notice, unless there is serious misconduct or breach, and a clause that removes it " +
      "may be unenforceable or leave the other side exposed. Ask for a notice period (or pay in lieu) and limit immediate " +
      "termination to serious misconduct or material breach; check the statutory minimum notice for this country.",
  },
  {
    id: "baseline.uncapped_indemnity",
    title: "Unlimited indemnity by the weaker party",
    category: "indemnity",
    severity: "critical",
    check: {
      kind: "all_of",
      groups: [
        [String.raw`\b(?:employee|customer|client|contractor|consultant|freelancer|worker|tenant|licensee|lessee|you)\s+(?:shall|will|must|agrees?\s+to|undertakes?\s+to)\s+(?:fully\s+)?(?:defend,?\s+(?:and\s+)?)?(?:indemnif\w*|hold\s+\w+\s+harmless|keep\s+\w+\s+indemnified)`],
        [String.raw`without\s+(?:any\s+)?(?:limit|limitation|cap)\b|\bunlimited\b|\buncapped\b|not\s+(?:be\s+)?(?:limited|capped)|regardless\s+of\s+(?:fault|cause|negligence)|howsoever\s+(?:arising|caused)`],
      ],
      unless: [String.raw`\b(?:each|either)\s+party\s+(?:shall|will)\s+indemnif`, String.raw`\bmutual(?:ly)?\b`, String.raw`shall\s+not\s+exceed`, String.raw`subject\s+to\s+(?:the\s+)?(?:limitation|cap)`],
    },
    guidance:
      "This makes the employee, customer or contractor responsible for the other side's losses without any limit, whoever " +
      "is at fault. That exposure can far exceed anything earned under the contract. Ask for the indemnity to be removed, " +
      "or limited to losses caused by their own breach or wilful misconduct and capped at a stated amount.",
  },
];

/** Built-in checks applied to every review unless `use_baseline_checks` is false. */
export const BASELINE_RISK_RULES: readonly Playbook["rules"][number][] = Object.freeze(
  PlaybookSchema.parse({ id: "baseline", name: "GLD baseline checks", rules: BASELINE_RULES }).rules,
);
