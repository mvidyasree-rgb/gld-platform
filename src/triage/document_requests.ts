/**
 * Document-first intake: from the customer's description, work out which documents the
 * analysis needs and whether the uploads already cover them. Pure and deterministic.
 *
 * The documents usually answer what a questionnaire would ask (parties, dates, notice,
 * governing law), so intake asks for them first and only asks questions they leave open.
 */

export interface RequestedDocument {
  id: string;
  label: string;
  why: string;
  required: boolean;
  received: boolean;
  /** Title of the uploaded document that covers this request. */
  received_from: string | null;
}

export interface DocumentRequest {
  issue: string;
  issue_label: string;
  /** What the assistant asks for, e.g. "Please upload your vendor agreement and …". */
  message: string;
  documents: RequestedDocument[];
}

interface Need { id: string; label: string; why: string; required: boolean; match: RegExp }
interface Issue { id: string; label: string; signal: RegExp; areas: string[]; needs: Need[] }

const CORRESPONDENCE: Need = { id: "correspondence", label: "any relevant correspondence (emails, letters or notices)", why: "Shows what each side has said and when, which often decides the dispute.", required: false, match: /\b(dear|subject:|from:|sent:|re:|regards|sincerely)\b|letter|e-?mail|notice/i };

const ISSUES: Issue[] = [
  {
    id: "investor", label: "an investor-related issue", areas: ["corporate"],
    signal: /\b(investor|investment|shareholder|term sheet|equity|funding round|series [a-c]|share subscription|safe note|convertible|cap table|dilution|board seat)\b/i,
    needs: [
      { id: "investment_agreement", label: "your investment agreement", why: "The shareholders' or subscription agreement or term sheet sets out investor rights, vetoes, exits and warranties.", required: true, match: /shareholder|subscription|investment|term sheet|investor|safe/i },
      { id: "constitution", label: "any relevant supporting documents, such as board resolutions or the articles", why: "They decide which approvals the company needs.", required: false, match: /articles|resolution|memorandum|minutes/i },
      CORRESPONDENCE,
    ],
  },
  {
    id: "vendor", label: "a vendor dispute", areas: ["contracts", "disputes"],
    signal: /\b(vendor|supplier|supply|procure|procurement|purchase order|outsourc|subcontract)/i,
    needs: [
      { id: "vendor_agreement", label: "your vendor agreement", why: "The obligations, service levels, liability caps and termination rights are in the agreement.", required: true, match: /agreement|contract|terms|master services|msa|purchase order|vendor|supplier/i },
      { ...CORRESPONDENCE, label: "any relevant communications with the vendor" },
      { id: "invoices", label: "related invoices or purchase orders", why: "They show what was ordered, delivered and paid.", required: false, match: /invoice|purchase order|\bp\.?o\.?\b|receipt|statement of account/i },
    ],
  },
  {
    id: "client_contract", label: "a client contract issue", areas: ["contracts"],
    signal: /\b(client (contract|agreement)|statement of work|\bsow\b|services agreement|engagement letter|master services|consulting agreement|scope of work)/i,
    needs: [
      { id: "client_agreement", label: "the client agreement", why: "Scope, payment terms, liability and termination are defined there.", required: true, match: /agreement|contract|engagement|master services|msa|terms/i },
      { id: "sow", label: "the related documents, such as the statement of work or change orders", why: "They show what was actually agreed to be delivered.", required: false, match: /statement of work|\bsow\b|change (order|request)|scope/i },
      CORRESPONDENCE,
    ],
  },
  {
    id: "customer", label: "a customer dispute", areas: ["contracts", "disputes"],
    signal: /\b(customer|client)s?\b.*\b(dispute|refus|complain|not paid|unpaid|refund|chargeback|cancel|breach|owe)|\b(dispute|refund|complaint)\b.*\bcustomer/i,
    needs: [
      { id: "customer_agreement", label: "your customer agreement or terms of sale", why: "Your rights to payment, refunds and remedies come from these terms.", required: true, match: /agreement|contract|terms|order form|conditions/i },
      CORRESPONDENCE,
      { id: "invoices", label: "the invoices or order records involved", why: "They show what was supplied and what is owed.", required: false, match: /invoice|order|receipt|statement/i },
    ],
  },
  {
    id: "employment", label: "an employment issue", areas: ["employment"],
    signal: /\b(employ|employee|employer|staff|dismiss|terminat|fired|let go|redundan|retrench|resign|notice period|severance|salary|wages|appraisal|non-compete|hr\b|probation|gratuity|maternity|harass)/i,
    needs: [
      { id: "employment_contract", label: "your employment contract", why: "Notice, pay, restrictive covenants and termination terms are set there.", required: true, match: /employment|appointment|offer letter|contract of service|employee|employer/i },
      { id: "policies", label: "any relevant company policies", why: "For example the HR handbook or disciplinary policy: they often set the process that must be followed.", required: false, match: /policy|handbook|code of conduct|procedure|standing orders/i },
      { id: "letters", label: "any termination, warning or HR letters", why: "They record what was decided, when and why.", required: false, match: /terminat|warning|show cause|dismiss|relieving|letter|notice/i },
    ],
  },
  {
    id: "notice", label: "a legal notice you received", areas: ["disputes"],
    signal: /\b(legal notice|court|summons|tribunal|demand letter|lawsuit|sued|regulator|authority|show cause|penalty notice|claim form)/i,
    needs: [
      { id: "notice_doc", label: "the notice or letter you received", why: "It sets the deadline and the claim you have to answer.", required: true, match: /notice|summons|court|tribunal|claim|demand|authority|regulator/i },
      { id: "underlying", label: "the contract or documents the notice refers to", why: "The response depends on what was agreed.", required: false, match: /agreement|contract|terms|invoice/i },
      CORRESPONDENCE,
    ],
  },
  {
    id: "data_privacy", label: "a data-protection matter", areas: ["data_privacy"],
    signal: /\b(gdpr|dpdp|personal data|data protection|privacy|data breach|dsar|subject access)/i,
    needs: [
      { id: "privacy_docs", label: "your privacy policy or data processing agreement", why: "Your stated purposes and processor terms decide your obligations.", required: true, match: /privacy|data processing|\bdpa\b|data protection/i },
      CORRESPONDENCE,
    ],
  },
  {
    id: "ip", label: "an intellectual-property issue", areas: ["intellectual_property"],
    signal: /\b(trademark|trade mark|copyright|patent|infring|licen[cs]e agreement|brand|logo)/i,
    needs: [
      { id: "ip_records", label: "registration certificates or the licence agreement", why: "They show who owns the rights and on what terms.", required: true, match: /registration|certificate|licen[cs]e|assignment|trademark|patent|copyright/i },
      { id: "evidence", label: "evidence of the infringement or use", why: "Dates and examples decide the remedies available.", required: false, match: /screenshot|evidence|listing|website|product/i },
    ],
  },
];

/**
 * Taking someone on: an employee, contractor or freelancer. Nothing exists yet to upload, so
 * intake gathers the facts by questions and the analysis drafts a sample contract instead.
 */
const HIRING: Issue = {
  id: "hiring", label: "engaging a new employee or contractor", areas: ["employment"], signal: /$^/,
  needs: [
    { id: "existing_template", label: "any offer letter, job description or contract template you already use", why: "Optional: I can align the sample contract with terms you already use.", required: false, match: /offer|job description|template|agreement|contract|appointment/i },
  ],
};
const HIRE_SIGNAL = /\b(?:hire|hiring|offer letter|offer (?:a|an|the|our|my)?\s*(?:\w+\s){0,2}(?:freelancer|contractor|consultant|employee|developer|engineer|designer|candidate|job|role|position|engagement)|recruit\w*|onboard\w*|take on|bring on|new (?:employee|hire|starter|joiner|team member)s?|first (?:employee|hire)|(?:engage|engaging|employ|employing|appoint|appointing|retain|retaining|contract with)\s+(?:a|an|some|our|my|two|three|several|local|new|someone|people|staff|freelancers?|contractors?|consultants?|employees?)\b(?!.*\b(?:agreement|contract) with (?:our|a) (?:supplier|vendor|customer|client)))/i;
// "Review this employment contract for our new hire" asks for a contract review, not a guided hiring.
const NOT_HIRING = /\b(terminat|dismiss|fired|fire (?:him|her|them)|let go|redundan|retrench|dispute|claim|sue|sued|lawsuit|unpaid|owe|breach|resign|harass|complain|grievance|tribunal|court)|\b(?:review|check|look over|go through)\w*\s+(?:this|the|our|my|an?|attached)\s+(?:\w+\s+){0,2}(?:contract|agreement|offer letter)\b/i;
/**
 * Guided scenarios: requests GLD handles end to end by asking questions, then giving a short
 * answer, a checklist and a draft document. Documents are optional for these.
 */
const SCENARIO_ISSUES: Record<string, Issue & { intro: string }> = {
  hiring: { ...HIRING, intro: "You don't need any documents to start: I'll ask a few questions about the role and how you'll engage the person, check the compliance points for the country, and prepare a sample contract for you." },
  contractor_exit: {
    id: "contractor_exit", label: "ending a freelancer or contractor engagement", areas: ["employment", "contracts"], signal: /$^/,
    intro: "I'll ask a few questions about the engagement and why it's ending, check the risks for the country, and prepare a termination notice for you. If you have the contract, upload it too.",
    needs: [{ id: "contractor_agreement", label: "the freelancer or contractor agreement, if there is one", why: "Optional: its termination clause decides the notice you must give.", required: false, match: /agreement|contract|engagement|terms|statement of work|sow/i }],
  },
  unpaid_invoice: {
    id: "unpaid_invoice", label: "a customer not paying an invoice", areas: ["contracts", "disputes"], signal: /$^/,
    intro: "I'll ask a few questions about the debt, then set out how to recover it in your country and prepare a payment demand letter. If you have the invoice or contract, upload them too.",
    needs: [
      { id: "invoice", label: "the unpaid invoice(s)", why: "Optional: the amounts and due dates go into the demand.", required: false, match: /invoice|bill|statement of account/i },
      { id: "customer_contract", label: "the contract, order or accepted quote", why: "Optional: it shows what the customer agreed to pay, and any interest or dispute terms.", required: false, match: /agreement|contract|purchase order|\bpo\b|quote|quotation|terms/i },
    ],
  },
  send_notice: {
    id: "send_notice", label: "sending a legal notice for non-payment", areas: ["disputes", "contracts"], signal: /$^/,
    intro: "I'll ask a few questions about the debt and what you want to happen, then prepare a legal notice (payment demand) for the country. If you have the invoice or contract, upload them too.",
    needs: [
      { id: "invoice", label: "the unpaid invoice(s)", why: "Optional: the amounts and due dates go into the notice.", required: false, match: /invoice|bill|statement of account/i },
      { id: "customer_contract", label: "the contract, order or accepted quote", why: "Optional: the notice should cite what the customer agreed to.", required: false, match: /agreement|contract|purchase order|\bpo\b|quote|quotation|terms/i },
    ],
  },
  notice_received: {
    id: "notice_received", label: "a legal notice received from a customer", areas: ["disputes", "contracts"], signal: /$^/,
    intro: "This needs prompt attention. Please upload the notice if you can: I'll read its deadline and claims. I'll also ask a few questions, then set out your options and prepare a draft reply.",
    needs: [
      { id: "notice_doc", label: "the legal notice you received", why: "It sets the deadline and the claims you have to answer.", required: false, match: /notice|demand|letter|claim/i },
      { id: "customer_contract", label: "the contract the notice refers to", why: "Your obligations, and how disputes are resolved, come from it.", required: false, match: /agreement|contract|purchase order|terms/i },
    ],
  },
};
export const SCENARIO_IDS = Object.keys(SCENARIO_ISSUES);

const WORKER = /\b(?:freelancers?|contractors?|consultants?|subcontractors?|independent contractors?)\b/i;
const END = /\b(?:terminat\w*|end(?:ing)?|stop(?:ping)? working with|let (?:him|her|them) go|fire|dismiss\w*|part ways|discontinue|cancel\w*)\b/i;
const CUSTOMER = /\b(?:customers?|clients?|buyers?|debtors?)\b/i;
const NON_PAYMENT = /\b(?:non[- ]?payment|not pa(?:y|id)|unpaid|refus\w* to pay|won'?t pay|hasn'?t paid|haven'?t paid|didn'?t pay|overdue|outstanding|owes?|owed|invoice\w* (?:is |are )?(?:due|overdue|pending)|due invoice|pending payment|recover\w*)\b/i;
const NOTICE = /\b(?:legal notice|notice|demand letter|letter (?:of demand|before (?:action|claim))|cease and desist)\b/i;
const SENDING = /\b(?:send|sending|issue|issuing|serve|serving|draft|drafting|write|prepare)\b(?:\s+\w+){0,3}\s+(?:a\s+)?(?:legal notice|notice|demand letter|letter (?:of demand|before (?:action|claim)))/i;
const RECEIVED = /\b(?:sent (?:me|us)|served (?:me|us|on (?:me|us))|received|got|have been (?:sent|served)|has (?:sent|served|issued)|issued (?:me|us)|threaten\w*)\b/i;

/** The guided scenario a request fits, if any. Order matters: the most specific first. */
export function detectScenario(text: string): string | null {
  if (SENDING.test(text) && (NON_PAYMENT.test(text) || CUSTOMER.test(text))) return "send_notice";
  if (NOTICE.test(text) && RECEIVED.test(text) && !SENDING.test(text)) return "notice_received";
  if (WORKER.test(text) && END.test(text)) return "contractor_exit";
  if (CUSTOMER.test(text) && NON_PAYMENT.test(text)) return "unpaid_invoice";
  if (isHiringRequest(text)) return "hiring";
  return null;
}

/** True when the customer is asking how to take someone on, not about a problem with an existing worker. */
export function isHiringRequest(text: string): boolean {
  return HIRE_SIGNAL.test(text) && !NOT_HIRING.test(text);
}

const GENERIC: Issue = {
  id: "general", label: "your legal issue", areas: [], signal: /$^/,
  needs: [
    { id: "main_document", label: "the main agreement or document this issue is about", why: "I can read the parties, dates and key terms directly instead of asking you.", required: true, match: /agreement|contract|terms|letter|notice|policy/i },
    CORRESPONDENCE,
  ],
};

const joinList = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The issue in the customer's words: specific signals first, then the legal area. */
export function detectIssue(description: string, legalArea: string): Issue {
  const scenario = detectScenario(description);
  if (scenario) return SCENARIO_ISSUES[scenario]!;
  const scored = ISSUES.map((i) => ({ i, n: (description.match(new RegExp(i.signal.source, "gi")) ?? []).length })).filter((x) => x.n > 0);
  scored.sort((a, b) => b.n - a.n);
  return scored[0]?.i ?? ISSUES.find((i) => i.id !== "notice" && i.areas[0] === legalArea) ?? GENERIC;
}

export function documentRequests(input: { description: string; legal_area: string; documents: { title: string; text: string }[] }): DocumentRequest {
  const issue = detectIssue(input.description || input.documents.map((d) => d.title).join(" "), input.legal_area);
  const unused = [...input.documents];
  const documents: RequestedDocument[] = issue.needs.map((n) => {
    const i = unused.findIndex((d) => n.match.test(`${d.title}\n${d.text.slice(0, 1_500)}`));
    const hit = i >= 0 ? unused.splice(i, 1)[0]! : null;
    return { id: n.id, label: n.label, why: n.why, required: n.required, received: !!hit, received_from: hit?.title ?? null };
  });
  // Anything uploaded that matched nothing still supports the matter: count it as correspondence.
  const corr = documents.find((d) => d.id === "correspondence" && !d.received);
  if (corr && unused.length) Object.assign(corr, { received: true, received_from: unused[0]!.title });

  const open = documents.filter((d) => !d.received);
  const scenario = SCENARIO_ISSUES[issue.id];
  const message = scenario
    ? (input.documents.length ? "Thanks, I'll use your documents along with your answers." : scenario.intro)
    : !input.documents.length
    ? `Please upload ${joinList(issue.needs.slice(0, 2).map((n) => n.label))}.`
    : open.length
      ? `If you have them, also upload ${joinList(open.map((d) => d.label))}.`
      : "Thanks, I have the documents I need.";
  return { issue: issue.id, issue_label: issue.label, message, documents };
}
