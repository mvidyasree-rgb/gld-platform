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
