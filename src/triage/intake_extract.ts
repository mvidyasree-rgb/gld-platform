// Auto-fill for the intake form from an uploaded document or dictated text.
//
// Plain heuristics, no model call: it suggests a country, document type, deadline,
// entity, counterparty, title and a question, and says what it found so the customer
// can check each field before running the analysis. Triage itself is unchanged and still
// makes its own decisions from whatever the customer submits.

export type IntakeDocumentType = "none" | "contract" | "policy" | "court_notice" | "regulator_notice" | "demand_letter" | "other";

export interface IntakeSuggestion {
  question: string | null;
  country: string | null;
  document_type: IntakeDocumentType;
  deadline: string | null;
  entity: string | null;
  counterparty: string | null;
  title: string | null;
  /** True when the text reads like a document rather than a spoken question. */
  is_document: boolean;
  /** What was found, for the "auto-filled" chips in the form. */
  found: Array<{ field: "country" | "document_type" | "deadline" | "entity" | "counterparty" | "title" | "question"; value: string; reason: string }>;
}

// First match wins, so more specific names come before the ones they contain
// (British Columbia before British, Northern Ireland before Ireland).
const COUNTRIES: Array<[RegExp, string]> = [
  [/\b(?:canada|canadian|ontario|quebec|british columbia|alberta|toronto|vancouver|montreal)\b/i, "Canada"],
  [/\b(?:united kingdom|uk|u\.k\.|england(?: and wales)?|scotland|wales|northern ireland|great britain|britain|british|london|manchester|birmingham|edinburgh|glasgow|cardiff|belfast|employment tribunal|acas|information commissioner|ico|gbp)\b|\bu\.k\.|£/i, "United Kingdom"],
  [/\b(germany|german|deutschland|gmbh|bgb|kschg|arbeitsgericht|betriebsrat|works council)\b/i, "Germany"],
  [/\b(france|french|sas\b|sarl\b|cnil|code du travail|conseil de prud'?hommes)/i, "France"],
  [/\b(ireland|irish|dublin|workplace relations commission|\bwrc\b|\bdac\b)/i, "Ireland"],
  [/\b(netherlands|dutch|\bb\.v\.|amsterdam)\b/i, "Netherlands"],
  [/\b(spain|spanish|madrid|\bs\.l\.)\b/i, "Spain"],
  [/\b(italy|italian|\bs\.r\.l\.|milan|rome)\b/i, "Italy"],
  [/\b(?:india|indian|bengaluru|bangalore|mumbai|new delhi|delhi|hyderabad|chennai|pune|karnataka|maharashtra|private limited|pvt\.? ltd|industrial disputes act|gratuity)\b|₹|\brs\.? ?\d/i, "India"],
  [/\b(singapore|singaporean|pte\.? ltd)\b|\bs\$|\bsgd\b/i, "Singapore"],
  [/\b(?:malaysia|malaysian|kuala lumpur|selangor|penang|johor|sabah|sarawak|sdn\.? bhd|ringgit|myr)\b|\brm ?\d/i, "Malaysia"],
  [/\b(?:thailand|bangkok|phuket|chiang mai|pattaya|chonburi|baht|thb)\b|฿/i, "Thailand"],
  [/\b(?:vietnam|viet nam|vietnamese|hanoi|ha noi|ho chi minh|saigon|da nang|vnd)\b|₫/i, "Vietnam"],
  [/\b(?:japan|japanese|tokyo|osaka|kyoto|yokohama|fukuoka|nagoya|kabushiki kaisha|godo kaisha|jpy)\b|円/i, "Japan"],
  [/\b(?:united states|usa|u\.s\.a?\.?|america|american|delaware|new york|california|texas|florida)(?=\W|$)/i, "United States"],
  // A bare "US" only in capitals, so the word "us" ("help us") is not read as a country.
  [/\bUS\b/, "United States"],
  [/\b(?:phil+ip+ines?|phil+ip+ine|filipino|filipina|manila|metro manila|makati|taguig|quezon city|pasig|cebu|davao|iloilo|sss|philhealth|pag-?ibig|hdmf|bir)\b|₱|\bphp ?\d/i, "Philippines"],
  [/\b(?:australia|australian|sydney|melbourne|brisbane|perth|pty\.? ltd|fair work)\b/i, "Australia"],
  [/\b(?:united arab emirates|uae|u\.a\.e\.?|emirati|dubai|abu dhabi|sharjah|difc|adgm)(?=\W|$)/i, "United Arab Emirates"],
];

/**
 * A letter ending someone's employment ("your employment … is terminated", "termination letter").
 * It mentions "your contract" but is not itself a contract to review. Only an actual termination
 * counts: a contract's "the Company may terminate your employment" does not.
 */
export const TERMINATION_LETTER =
  /\b(?:termination|dismissal) letter\b|\bletter of (?:termination|dismissal)\b|\byour employment\b[^.]{0,120}\b(?:is (?:hereby )?terminated|has been terminated|will be terminated with effect|will end on|ends on)\b/i;

const DOC_TYPES: Array<[RegExp, IntakeDocumentType, string]> = [
  [/\b(tribunal|court|claim form|claimant|respondent|summons|proceedings issued|case number|et1|et3)\b/i, "court_notice", "mentions a court or tribunal claim"],
  [/\b(regulator|supervisory authority|data protection authority|commissioner|cnil|request for information|inspection|investigation|complaint \d)/i, "regulator_notice", "comes from a regulator or authority"],
  [/\b(demand(?:s)? (?:for )?payment|letter before action|failing which|outstanding invoices?|we demand|pay within)\b/i, "demand_letter", "demands payment or action"],
  // Before "contract": a termination letter refers to "your contract" but is a letter, not a contract.
  [TERMINATION_LETTER, "other", "reads like a termination letter"],
  [/\b(agreement|contract|terms and conditions|hereinafter|governing law|indemnif|the parties)\b/i, "contract", "reads like a contract"],
  [/\b(policy|handbook|procedure|code of conduct)\b/i, "policy", "reads like a policy"],
];

const QUESTIONS: Record<IntakeDocumentType, (ctx: { counterparty: string | null; title: string | null }) => string> = {
  court_notice: () => "We have received the attached court or tribunal claim. What are our options, and what must we do before the response deadline?",
  regulator_notice: () => "We have received the attached letter from a regulator. How should we respond, and by when?",
  demand_letter: (c) => `We have received the attached demand${c.counterparty ? ` from ${c.counterparty}` : ""}. Do we have to pay, and how should we respond?`,
  contract: (c) => `Can we sign the attached ${c.title ? `"${c.title}"` : "contract"}${c.counterparty ? ` with ${c.counterparty}` : ""} as it stands? Which clauses should we negotiate?`,
  policy: () => "Please review the attached policy. Is it compliant, and what should we change?",
  other: () => "Please review the attached document and tell us what we need to do.",
  none: () => "",
};

const ENTITY = /\b([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,3}\s+(?:GmbH|Ltd|Limited|plc|SAS|SARL|SA|DAC|B\.V\.|BV|Inc\.?|LLC|S\.L\.|S\.r\.l\.))(?=\W|$)/g;

function firstLine(text: string): string | null {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length >= 4);
  if (!line) return null;
  return line.length > 120 ? `${line.slice(0, 117)}…` : line;
}

/** A duration that is a notice period ("notice period: 60 days", "60 days' notice"), not a deadline. */
function isNoticePeriod(before: string, after: string): boolean {
  return /\bnotice\b[^.\n]{0,40}$/i.test(before) || /^['’]?s?\s+(?:prior\s+|advance\s+)?(?:written\s+)?notice\b/i.test(after);
}

/** Words that make "N days" a time limit to act ("reply within 14 days", "pay in 30 days"). */
const ACT_BY = /\b(?:respond|response|reply|answer|pay|payment|settle|remit|deadline|comply|submit|file|object|appeal|cure|remedy|rectify|failing which)\b/i;

/** Ends the sentence context at the previous full stop or line break. */
const sentenceBefore = (text: string, index: number, max = 120) => {
  const s = text.slice(Math.max(0, index - max), index);
  return s.slice(Math.max(s.lastIndexOf(". ") + 1, s.lastIndexOf("\n") + 1));
};
const sentenceAfter = (text: string, index: number, max = 120) => text.slice(index, index + max).split(/\.(?:\s|$)|\n/)[0]!;

/**
 * A deadline to act: "within N days", "by 15 January 2027", "deadline: …", or "N days" in a
 * sentence about responding or paying. A notice period ("notice period: 60 days", "60 days'
 * notice") is a duration, not a deadline, and is never returned.
 */
export function findDeadline(text: string): { value: string; reason: string } | null {
  for (const m of text.matchAll(/\b(?:within|in the next|no later than)\s+(\d{1,3})\s+(day|week|month)s?\b/gi)) {
    if (isNoticePeriod(sentenceBefore(text, m.index!), text.slice(m.index! + m[0].length))) continue;
    return { value: `${m[1]} ${m[2]!.toLowerCase()}s`, reason: `"${m[0]}"` };
  }
  const by = text.match(/\b(?:by|before|deadline(?: is)?:?)\s+(\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{4}|\d{4}-\d{2}-\d{2})\b/i);
  if (by) return { value: by[1]!, reason: `"${by[0]}"` };
  for (const m of text.matchAll(/\b(\d{1,3})\s+days?\b/gi)) {
    const before = sentenceBefore(text, m.index!);
    const after = sentenceAfter(text, m.index! + m[0].length);
    if (isNoticePeriod(before, after)) continue;
    if (!ACT_BY.test(before) && !ACT_BY.test(after)) continue;
    return { value: `${m[1]} days`, reason: `"${m[0]}"` };
  }
  return null;
}

/**
 * Suggests intake fields from text. `ourEntities` are the customer's own entities, so the
 * other party is not mistaken for the customer.
 */
export function extractIntake(input: { text: string; filename?: string; ourEntities?: string[] }): IntakeSuggestion {
  const text = input.text.replace(/\u0000/g, "").trim();
  const found: IntakeSuggestion["found"] = [];
  const words = text.split(/\s+/).filter(Boolean).length;
  const isDocument = words > 60 || /\n.*\n/.test(text) || !!input.filename;

  let country: string | null = null;
  for (const [re, name] of COUNTRIES) {
    const m = text.match(re);
    if (m) {
      country = name;
      found.push({ field: "country", value: name, reason: `mentions "${m[0].trim()}"` });
      break;
    }
  }

  let document_type: IntakeDocumentType = isDocument ? "other" : "none";
  for (const [re, type, reason] of DOC_TYPES) {
    if (re.test(text)) {
      document_type = isDocument || type === "court_notice" || type === "regulator_notice" ? type : document_type;
      if (document_type === type) found.push({ field: "document_type", value: type, reason });
      break;
    }
  }

  const deadline = findDeadline(text);
  if (deadline) found.push({ field: "deadline", value: deadline.value, reason: deadline.reason });

  const ours = new Set((input.ourEntities ?? []).map((e) => e.toLowerCase()));
  const entities = [...new Set([...text.matchAll(ENTITY)].map((m) => m[1]!.replace(/^(?:between|and|from|to|dear|respondent:?|claimant:?)\s+/i, "").trim()))];
  const entity = entities.find((e) => ours.has(e.toLowerCase())) ?? entities.find((e) => /^acme\b/i.test(e)) ?? null;
  const counterparty = entities.find((e) => e !== entity) ?? null;
  if (entity) found.push({ field: "entity", value: entity, reason: "named as a party" });
  if (counterparty) found.push({ field: "counterparty", value: counterparty, reason: "the other named party" });

  const title = isDocument ? (input.filename?.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim() || firstLine(text)) : null;
  if (title) found.push({ field: "title", value: title, reason: input.filename ? "from the file name" : "from the first line" });

  let question: string | null;
  if (isDocument) {
    question = QUESTIONS[document_type]({ counterparty, title }) || null;
  } else {
    // Dictated or typed question: tidy it into a sentence.
    const q = text.replace(/\s+/g, " ").trim();
    question = q ? `${q[0]!.toUpperCase()}${q.slice(1)}${/[.?!]$/.test(q) ? "" : "?"}` : null;
  }
  if (question) found.push({ field: "question", value: question, reason: isDocument ? "suggested from the document type" : "from what you said" });

  return { question, country, document_type, deadline: deadline?.value ?? null, entity, counterparty, title, is_document: isDocument, found };
}

// ---------------------------------------------------------------- follow-up questions
//
// After each analysis Pynk AI asks the customer, one at a time, for the facts that would
// change the outcome: the ones triage reported missing (such as the country), and the facts
// a lawyer asks first for this kind of matter. Answers are added to the request as stated
// facts and the analysis runs again; triage decides on its own from the new text.

export interface FollowUp {
  id: string;
  question: string;
  /** Why the answer matters, shown under the question. */
  why: string;
  /** Which intake field the answer fills; "fact" answers are added to the question text. */
  field: "country" | "deadline" | "entity" | "document" | "fact";
  /** Label for the fact line added to the question, e.g. "Length of service". */
  label?: string;
  options?: string[];
  placeholder?: string;
  /** Required answers block a reliable assessment; others can be skipped. */
  required: boolean;
}

export interface FollowUpInput {
  question: string;
  country?: string | null;
  document_type?: string | null;
  deadline?: string | null;
  entity?: string | null;
  has_document?: boolean;
  /** The attached document's text, read for the kind of matter. */
  document_text?: string | null;
  /** From the triage view. */
  legal_area?: string | null;
  missing_info_questions?: string[];
  /** Follow-ups already answered or skipped. */
  answered?: string[];
}

const COUNTRY_OPTIONS = ["India", "United Kingdom", "Germany", "France", "Ireland"];
const NOTICE_TYPES = new Set(["court_notice", "regulator_notice", "demand_letter"]);

export function followUps(input: FollowUpInput): FollowUp[] {
  const q = `${input.question}\n${input.document_text ?? ""}`.toLowerCase();
  const done = new Set(input.answered ?? []);
  const doc = input.document_type ?? "none";
  const out: FollowUp[] = [];
  const add = (f: FollowUp) => {
    if (!done.has(f.id) && !out.some((x) => x.id === f.id)) out.push(f);
  };

  const triageAsksCountry = (input.missing_info_questions ?? []).some((m) => /country|jurisdiction/i.test(m));
  if (!input.country?.trim() || triageAsksCountry) {
    add({ id: "country", field: "country", required: true, question: "Which country is this about?", why: "The law differs by country, so the findings and the counsel I match depend on it.", options: COUNTRY_OPTIONS, placeholder: "e.g. Germany" });
  }
  if (NOTICE_TYPES.has(doc) && !input.deadline?.trim()) {
    add({ id: "deadline", field: "deadline", required: true, question: "By when do you have to respond?", why: "Notices from courts, regulators and creditors usually set a deadline; missing it can lose you the case by default.", options: ["7 days", "14 days", "28 days", "Not stated"], placeholder: "e.g. 14 days" });
  }
  if ((NOTICE_TYPES.has(doc) || doc === "contract") && !input.has_document) {
    add({ id: "document", field: "document", required: false, question: doc === "contract" ? "Can you upload the contract?" : "Can you upload the notice you received?", why: "I can read it for deadlines and parties, and counsel will need it.", placeholder: "Upload or paste the text" });
  }
  if (!input.entity?.trim()) {
    add({ id: "entity", field: "entity", required: false, question: "Which of your companies is this for?", why: "I check the vault for that entity's documents, past advice and deadlines.", placeholder: "e.g. Acme GmbH" });
  }

  // Facts a lawyer asks first, by kind of matter.
  if (/dismiss|terminat|fired|let go|unfair/.test(q)) {
    add({ id: "service_length", field: "fact", label: "Length of service", required: false, question: "How long did the employee work for you?", why: "Protection against unfair dismissal usually depends on length of service.", options: ["Under 1 year", "1 to 2 years", "Over 2 years", "Not sure"] });
    add({ id: "process", field: "fact", label: "Dismissal process", required: false, question: "Was a disciplinary or performance process followed before the dismissal?", why: "A fair procedure is often decisive in a dismissal claim.", options: ["Yes, documented", "Partly", "No", "Not sure"] });
  }
  if (doc === "regulator_notice" || /regulator|authority|inspection|supervisory/.test(q)) {
    add({ id: "prior_contact", field: "fact", label: "Prior contact with the authority", required: false, question: "Have you already replied to or spoken with the authority?", why: "Anything already said to a regulator shapes the response.", options: ["No", "Yes, informally", "Yes, in writing"] });
  }
  if (doc === "demand_letter" || /demand|invoice|owe|payment/.test(q)) {
    add({ id: "dispute", field: "fact", label: "Position on the amount claimed", required: false, question: "Do you accept that the amount is owed?", why: "Whether the debt is disputed decides between paying, negotiating and defending.", options: ["Yes", "Partly", "No, we dispute it"] });
  }
  if (doc === "contract" || input.legal_area === "contracts") {
    add({ id: "paper", field: "fact", label: "Whose contract template", required: false, question: "Is this the other party's template or ours?", why: "Counterparty paper usually needs more negotiation.", options: ["Theirs", "Ours", "Jointly drafted"] });
  }
  return out;
}
