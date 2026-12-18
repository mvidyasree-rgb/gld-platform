// Guided scenarios: requests GLD handles end to end. Intake asks questions (AI-planned, with the
// rules questions here as fallback); the analysis gives a short answer, a checklist, next steps
// and a draft document. Deterministic content, hedged where figures change; every draft tells
// the customer to have it checked by a qualified lawyer before use. Not legal advice.

import type { ComplianceItem, EngagementOptions, FollowUpQuestion, GldLegalArea, SampleContract, TriageOutput } from "../model.js";
import { countryLaw } from "./country_law.js";
import { classify, engagementOptions, hiringChecklist, hiringQuestions, HIRING_LABELS, hiringShortAnswer, inCountry, sampleContract, sgBasicMonthly, sgNonSgdNote, sgNotReadyNotice, sgOfferHours, sgOfferPlaceOfWork, sgOfferProbation, SG_NOT_READY_NOTE, singaporeOutOfScope, singaporeScopeMessage, workerKind } from "./hiring.js";

export interface ScenarioResult {
  short_answer: string;
  checklist: ComplianceItem[];
  drafts: SampleContract[];
  next_steps: string[];
  attorney_message: string;
  engagement_options?: EngagementOptions | null;
  /** The matter is outside the service's scope: the short answer says so, and nothing else is prepared. */
  out_of_scope?: boolean;
}

export interface GuidedScenario {
  id: string;
  area: GldLegalArea;
  matter_type: TriageOutput["matter_type"];
  /** Chat line once the questions are done (a function when it depends on the answers). */
  ready: string | ((country: string | null, a: Record<string, string>) => string);
  labels: Record<string, string>;
  /** Labels that differ in one country, e.g. { Singapore: { pay: "Basic monthly salary" } }. */
  countryLabels?: Record<string, Record<string, string>>;
  questions(country: string | null, a: Record<string, string>): FollowUpQuestion[];
  /** For the AI question planner: what the scenario is about, and the answer keys the rules read. */
  ai: { brief: string; keys: Record<string, string>; first?: string };
  result(country: string | null, a: Record<string, string>, ctx: { description: string }): ScenarioResult;
}

/** The chat line once a scenario's questions are done (the generic line when there is no scenario). */
export function scenarioReady(sc: GuidedScenario | null | undefined, country: string | null, a: Record<string, string>): string {
  if (!sc) return "Thanks, that's everything I need. Check the details on the right, then confirm to run the analysis.";
  return typeof sc.ready === "function" ? sc.ready(country, a) : sc.ready;
}

// ---------------------------------------------------------------- helpers

type Item = ComplianceItem;
const item = (topic: string, detail: string, status: Item["status"], basis: string | null = null): Item => ({ topic, detail, status, basis });
const val = (a: Record<string, string>, k: string) => (a[k] && a[k] !== "Not provided" ? a[k] : null);
const yes = (v: string | null) => !!v && /^yes\b/i.test(v);
const where = (c: string | null) => (c ? inCountry(c) : "your country");
/** The lawyer a draft should be checked by, as the country calls them. */
const lawyerFor = (c: string | null) => countryLaw(c)?.lawyer ?? "lawyer";
/** The lawyer title with its article: "an advocate and solicitor", "a lawyer". */
const aLawyer = (c: string | null) => { const l = lawyerFor(c); return `${/^[aeiou]/i.test(l) ? "an" : "a"} ${l}`; };

function questionList(a: Record<string, string>) {
  const out: FollowUpQuestion[] = [];
  const q = (id: string, required: boolean, question: string, why: string, options?: string[]) => {
    if (a[id] === undefined) out.push({ id, field: "fact", required, question, why, ...(options ? { options } : {}) });
  };
  return { out, q };
}

/** Builds a draft letter or contract as plain text with numbered sections and a review note. */
function draft(kind: string, section: string, title: string, country: string | null, lawyer: string, head: string[], body: [string, string][], tail: string[]): SampleContract {
  const c = country ?? "[country]";
  const review = `This is a draft generated from your answers. It is not legal advice and has not been reviewed by a lawyer. Have it checked by a qualified ${lawyer} in ${country ? inCountry(country) : "your country"} before you use it, and replace every [bracketed] placeholder.`;
  const numbered = body.map(([h, b], i) => `${i + 1}. ${h.toUpperCase()}\n${b}`);
  const text = [`DRAFT – ${review}`, "", ...head, "", title.toUpperCase(), "", numbered.join("\n\n"), "", ...tail].join("\n");
  return { kind, section, title, country: c, text, placeholders: [...new Set(text.match(/\[[^\]\n]+\]/g) ?? [])], covers: body.map(([h]) => h), review_note: review };
}

const LETTER_HEAD = ["[Your company name]", "[Address]", "[Email] · [Phone]", "", "[Date]", "", "To: [Recipient name]", "[Recipient company, if any]", "[Address / email]"];

// ---------------------------------------------------------------- hiring (existing content)

const hiring: GuidedScenario = {
  id: "hiring",
  area: "employment",
  matter_type: "drafting",
  ready: (country, a) => {
    const out = singaporeOutOfScope(country, a);
    return out ? `Thanks. ${singaporeScopeMessage(out)} You can confirm to record this matter.` : "Thanks, that's everything I need. Check the details on the right, then confirm: I'll prepare your compliance checklist and a sample contract.";
  },
  labels: HIRING_LABELS,
  // Singapore asks for the basic monthly salary (Step 4), so the answer is labelled that way there only.
  countryLabels: { Singapore: { pay: "Basic monthly salary" } },
  questions: hiringQuestions,
  ai: {
    brief: "The customer wants to engage a new worker (an employee or an independent contractor). After the questions, the platform produces a compliance checklist, a comparison of engagement routes, a sample contract and, if they asked about an offer, an offer letter.",
    keys: {}, // filled in by hiring_ai (the hiring keys)
    first: "worker_type",
  },
  result(country, a, ctx) {
    // Singapore MVP: contractors and foreign nationals are out of scope. Nothing is prepared.
    const outOfScope = singaporeOutOfScope(country, a);
    if (outOfScope) {
      return {
        short_answer: singaporeScopeMessage(outOfScope),
        checklist: [],
        drafts: [],
        engagement_options: null,
        next_steps: ["Consult a qualified Singapore advocate and solicitor about this hire."],
        attorney_message: "This hire is outside GLD's Singapore hiring service (Singapore Citizen or PR employees, and independent contractors). Please consult a qualified Singapore advocate and solicitor.",
        out_of_scope: true,
      };
    }
    const contract: SampleContract = { ...sampleContract(country, a), section: "Sample contract" };
    const drafts = [contract];
    if (/\boffer/i.test(ctx.description)) drafts.push(offerLetter(country, a));
    const checklist = hiringChecklist(country, a);
    const risks = checklist.filter((c) => c.status === "risk");
    return {
      short_answer: hiringShortAnswer(country, a),
      checklist,
      drafts,
      // Singapore MVP: direct employment only, so the contractor / platform / EOR comparison is not shown.
      engagement_options: country === "Singapore" ? null : engagementOptions(country, a),
      next_steps: [
        ...risks.map((c) => /^(minimum wage|pay compared with the minimum wage)$/i.test(c.topic) ? `Resolve first: ${c.topic.toLowerCase()}. ${c.detail.split(/(?<=\.) /)[0]}` : `Resolve first: ${c.topic.toLowerCase()}. ${c.detail.split(". ").slice(-1)[0]}`),
        ...checklist.filter((c) => c.status === "check").map((c) => `Check: ${c.topic.toLowerCase()}.`),
        `Fill in the ${country === "Singapore" ? "placeholders in square brackets" : "[bracketed] placeholders"} in the sample ${contract.kind === "employment" ? "employment contract" : "contractor agreement"}${drafts.length > 1 ? " and the offer letter" : ""}.`,
        ...(country === "Singapore" && contract.kind === "employment" ? [`Do not issue the ${drafts.length > 1 ? "employment contract or offer letter" : "employment contract"} while any placeholder in square brackets or legal-review note remains: each Singapore draft starts with a NOT READY TO ISSUE notice until then.`] : []),
        `Have a qualified employment counsel in ${where(country)} review the documents before anyone signs them.`,
      ],
      attorney_message: `Before you use this sample ${contract.kind === "employment" ? "employment contract" : "contractor agreement"}, have it checked by a qualified employment counsel in ${where(country)}. They can confirm ${contract.kind === "employment" ? (country === "Singapore" ? "whether Progressive Wage Model wages or the Local Qualifying Salary apply, the statutory benefits, and the probation, notice and deduction terms" : "the current minimum wage, statutory benefits and probation terms") : "the classification, tax and IP points"} for your situation.`,
    };
  },
};

/** An offer letter that leads to the full contract. */
function offerLetter(country: string | null, a: Record<string, string>): SampleContract {
  const ph = country === "Philippines";
  const contractor = workerKind(a) === "contractor" || (workerKind(a) === "unsure" && classify(a)?.kind === "contractor");
  const role = val(a, "role") ?? "[role and main duties]";
  const pay = val(a, "pay") ?? "[amount, currency and frequency]";
  const start = val(a, "start_date") ?? "[start date]";
  if (contractor) {
    return draft("offer_letter", "Offer letter", `Offer of Engagement – Independent Contractor${ph ? " (Philippines)" : ""}`, country, "employment counsel", LETTER_HEAD, [
      ["Offer", `We are pleased to offer you an engagement as an independent contractor to provide the following services: ${role}.`],
      ["Fees", `${pay}, payable against your invoice${ph ? " or official receipt registered with the BIR" : ""} within [${country === "Japan" ? "60" : "15"}] days${country === "Japan" ? " of receiving the work (these terms are given in writing as the Freelance Act requires)" : ""}. You are responsible for your own taxes${ph ? " and SSS, PhilHealth and Pag-IBIG contributions" : " and social contributions"}.`],
      ["Start and term", `Start date: ${start}. ${/ongoing/i.test(val(a, "engagement_term") ?? "") ? "The engagement is ongoing until either party ends it on [15] days' written notice." : "The engagement runs until the deliverables are completed and accepted, expected by [end date]."}`],
      ["Independence", "You decide how, when and where you do the work and may work for other clients, provided there is no conflict of interest. This offer does not create an employment relationship."],
      ["Conditions", "This offer is subject to signing our Independent Contractor Agreement, which includes confidentiality, data protection and ownership of work product, and to providing your tax registration details."],
      ["Acceptance", "Please confirm by signing below and returning this letter by [date]."],
    ], ["Yours sincerely,", "", "[Name], [Title]", "[Company name]", "", "Accepted: ____________________  Name: [ ]  Date: [ ]"]);
  }
  // Step 13 (M4, M9): Singapore only. The term, salary label and working hours follow the Singapore employment contract.
  const sg = country === "Singapore";
  const term = val(a, "contract_term") ?? "";
  const sgTerm = !sg ? "" : /fixed/i.test(term) ? " This is fixed-term employment, from the start date until [end date], as set out in the employment contract; it ends on that date unless renewed in writing."
    : /project/i.test(term) ? " This employment is for the project [project name and scope], expected to be completed on or about [date], as set out in the employment contract." : "";
  // Step 14 (E1): Singapore reads the probation answer the same way as the contract, and never assumes there is none.
  const probationText = sg ? sgOfferProbation(val(a, "probation")) : val(a, "probation") && !/^no\b/i.test(val(a, "probation")!) ? `You will be on probation for ${val(a, "probation")}${ph ? " (not more than six months). The standards for regular employment will be given to you in writing on your first day" : ""}.` : "There is no probationary period.";
  const letter = draft("offer_letter", "Offer letter", `Job Offer Letter${ph ? " (Philippines)" : ""}`, country, "employment counsel", LETTER_HEAD, [
    ["Offer", `We are pleased to offer you employment as ${role}, reporting to [manager's title], at ${country === "Singapore" ? sgOfferPlaceOfWork(val(a, "work_location")) : val(a, "work_location") ?? "[place of work]"}.`],
    ["Salary", `${sg && sgBasicMonthly(a) !== null ? `Basic monthly salary: ${pay}` : pay}${ph ? ", paid [semi-monthly], with 13th month pay and the statutory benefits required by law" : countryLaw(country) ? `, with ${countryLaw(country)!.contributions} contributions and the statutory benefits required by law` : ", with the statutory benefits required by law"}.${sg ? sgNonSgdNote(a, "letter") : ""}`],
    [sgTerm ? "Start date, term and probation" : "Start date and probation", `Start date: ${start}.${sgTerm} ${probationText}`],
    ["Working hours", sg ? sgOfferHours(a) : `${val(a, "hours") ?? "[normal working hours and rest days]"}.`],
    ["Conditions", `This offer is subject to [satisfactory references / pre-employment medical / required documents${ph ? ", including your TIN, SSS, PhilHealth and Pag-IBIG numbers" : ""}] and to signing your employment contract.`],
    ["Acceptance", "Please confirm by signing below and returning this letter by [date]."],
  ], ["Yours sincerely,", "", "[Name], [Title]", "[Company name]", "", "Accepted: ____________________  Name: [ ]  Date: [ ]"]);
  if (!sg) return letter;
  // Step 14 (L1, safeguard): Singapore says "placeholder in square brackets", lists only real placeholders, and starts with a
  // NOT READY TO ISSUE notice while any remain. The signature blanks ("[ ]") are for signing, so they are not listed.
  const wording = (t: string) => t.replace("every [bracketed] placeholder", "every placeholder in square brackets");
  const text0 = wording(letter.text);
  const notReady = sgNotReadyNotice(text0, "offer letter");
  const text = notReady ? `${notReady}\n\n${text0}` : text0;
  const review = wording(letter.review_note);
  return { ...letter, text, placeholders: [...new Set(text.match(/\[[^\]\n]+\]/g) ?? [])].filter((p) => p !== "[ ]"), review_note: notReady ? `${review} ${SG_NOT_READY_NOTE}` : review };
}

// ---------------------------------------------------------------- ending a contractor engagement

const EXIT_LABELS: Record<string, string> = {
  written_contract: "Written contract", termination_terms: "Termination terms", engagement_length: "Engaged for",
  control: "Who controls the work", exclusivity: "Other clients", reason: "Reason for ending", end_timing: "When it ends",
  payments_due: "Payments", company_assets: "Holds company data or property", ip_assigned: "IP assigned in contract",
};

const contractorExit: GuidedScenario = {
  id: "contractor_exit",
  area: "employment",
  matter_type: "drafting",
  ready: "Thanks, that's everything I need. Check the details on the right, then confirm: I'll set out the risks and prepare a termination notice.",
  labels: EXIT_LABELS,
  questions(country, a) {
    const ph = country === "Philippines";
    const { out, q } = questionList(a);
    q("written_contract", true, "Do you have a written contract with the freelancer?", "Notice and termination terms usually come from the contract.", ["Yes, a signed contract", "Only emails or messages", "No written terms"]);
    if (/^yes/i.test(a.written_contract ?? "")) q("termination_terms", true, "What does the contract say about ending it?", "You must follow its notice and termination clause, or risk a claim for breach.", ["Either party can end it with notice", "Only for breach or cause", "It ends on a set date or when the project is done", "It doesn't say", "Not sure"]);
    q("engagement_length", true, "How long have they worked with you?", "Long, continuous engagements are more likely to be seen as employment.", ["Under 6 months", "6–12 months", "1–3 years", "Over 3 years"]);
    q("control", true, "Who decided how, when and where the work was done?", ph ? "If you controlled the work, Philippine law may treat the freelancer as an employee, and ending it would be a dismissal that needs a lawful cause and due process." : "If you controlled the work, the law may treat the freelancer as an employee with employment protections.", ["They decided; we only agreed the deliverables", "We set hours and supervised the work", "A mix of both"]);
    q("exclusivity", true, "Did they also work for other clients?", "Working only for you, for a long time, points towards employment.", ["Yes, other clients too", "No, only for us", "Not sure"]);
    q("reason", true, "Why are you ending the engagement?", "The reason decides the notice and how the letter should be worded.", ["Project finished", "Performance or missed deadlines", "Breach, such as confidentiality", "We no longer need the work", "Other"]);
    q("end_timing", true, "When do you want it to end?", "Ending without the notice the contract requires can mean paying for the notice period.", ["Immediately", "After the contract's notice period", "On a date we choose"]);
    q("payments_due", true, "Are any of their invoices still unpaid?", "Work properly done up to the end date normally has to be paid.", ["All paid up", "Some invoices outstanding", "Some invoices are disputed"]);
    q("company_assets", false, "Do they hold your company's data, accounts, equipment or code?", ph ? "Access must be revoked and personal data returned or deleted under the Data Privacy Act." : "Access must be revoked and your data and property returned.", ["Yes", "No"]);
    q("ip_assigned", false, "Does the contract give your company ownership of the work they created?", ph ? "Under the Intellectual Property Code, copyright in commissioned work stays with the creator unless it is assigned in writing." : "Without a written assignment, rights in their work may stay with them.", ["Yes", "No", "Not sure"]);
    return out;
  },
  ai: {
    brief: "The customer wants to end an engagement with a freelancer or independent contractor. After the questions, the platform gives the risks (especially whether the freelancer is really an employee, which would make ending it a dismissal), the steps, and a draft termination notice.",
    keys: {
      written_contract: 'whether there is a written contract. Options: "Yes, a signed contract", "Only emails or messages", "No written terms"',
      termination_terms: 'what the contract says about ending it. Options: "Either party can end it with notice", "Only for breach or cause", "It ends on a set date or when the project is done", "It doesn\'t say", "Not sure"',
      engagement_length: 'how long they have worked for the customer. Options: "Under 6 months", "6–12 months", "1–3 years", "Over 3 years"',
      control: 'who decided how, when and where the work was done. Options: "They decided; we only agreed the deliverables", "We set hours and supervised the work", "A mix of both"',
      exclusivity: 'whether they also worked for other clients. Options: "Yes, other clients too", "No, only for us", "Not sure"',
      reason: 'why it is ending. Options: "Project finished", "Performance or missed deadlines", "Breach, such as confidentiality", "We no longer need the work", "Other"',
      end_timing: 'when it should end. Options: "Immediately", "After the contract\'s notice period", "On a date we choose"',
      payments_due: 'unpaid invoices. Options: "All paid up", "Some invoices outstanding", "Some invoices are disputed"',
      company_assets: 'whether they hold company data, accounts, equipment or code. Options: "Yes", "No"',
      ip_assigned: 'whether the contract assigns their work to the company. Options: "Yes", "No", "Not sure"',
    },
    first: "written_contract",
  },
  result(country, a) {
    const ph = country === "Philippines";
    const law = countryLaw(country);
    const longEngagement = /6–12|1–3|over 3/i.test(val(a, "engagement_length") ?? "");
    const employeeSigns = [
      /we set|supervis/i.test(val(a, "control") ?? "") ? "you controlled how and when the work was done" : null,
      /mix/i.test(val(a, "control") ?? "") ? "you shared control of the work" : null,
      /only for us/i.test(val(a, "exclusivity") ?? "") ? "they worked only for you" : null,
      /1–3|over 3/i.test(val(a, "engagement_length") ?? "") ? "the engagement has lasted over a year" : null,
    ].filter(Boolean) as string[];
    const strong = employeeSigns.length >= 2 && employeeSigns.some((s) => s.includes("controlled"));
    const hasContract = /^yes/i.test(val(a, "written_contract") ?? "");
    const terms = val(a, "termination_terms") ?? "";
    const reason = val(a, "reason") ?? "";
    const immediate = /immediately/i.test(val(a, "end_timing") ?? "");
    const forBreach = /breach|performance/i.test(reason);

    const checklist: Item[] = [];
    checklist.push(employeeSigns.length
      ? item("Is the freelancer really an employee?", `${strong ? "There is a real risk" : "There is some risk"} that the law would treat them as an employee: ${employeeSigns.join(", ")}. ${ph ? "If so, ending the engagement is a dismissal under the Labor Code: it needs a just or authorised cause and due process (for a just cause, a written notice of the charges, a chance to be heard and a written decision), or it can lead to an illegal dismissal claim with reinstatement and back wages." : law ? law.exit.asEmployee : "If so, employment protections on notice, dismissal and final pay may apply."} Get advice before sending the notice.`, strong ? "risk" : "check", ph ? "Labor Code, Arts. 294 and 297–299; four-fold test (control above all)" : law ? `${law.classificationBasis}; ${law.exit.basis}` : null)
      : item("Is the freelancer really an employee?", "From your answers the relationship looks like a genuine contractor engagement, so contract law applies rather than dismissal rules. Keep the notice businesslike and based on the contract.", "ok", law?.classificationBasis ?? null));
    if (country === "Japan") checklist.push(longEngagement
      ? item("30 days' notice under the Freelance Act", "The engagement has lasted 6 months or more, so you must give at least 30 days' notice before ending it or not renewing it (unless an exception applies, such as the freelancer's serious breach), and give the reason if they ask.", "required", "Freelance Act, art. 16")
      : item("Freelance Act", "Keep to the written terms you gave the freelancer and pay for work received within 60 days. If the engagement reaches 6 months, 30 days' notice is needed to end it.", "check", "Freelance Act"));
    if (country === "Malaysia" && employeeSigns.length) checklist.push(item("Presumption of employment", "Under section 101C, the law presumes the person is your employee where you control their hours or manner of work, supply their tools or they work only for you, unless you prove otherwise. Gather evidence of their independence before ending it.", "check", "Employment Act 1955, s. 101C"));
    checklist.push(hasContract
      ? item("Follow the contract's termination clause", /notice/i.test(terms) ? `Give written notice as the contract requires.${immediate ? " Ending immediately without that notice can mean paying for the notice period, unless the contract allows immediate termination for the breach." : ""}` : /breach|cause/i.test(terms) ? `The contract allows termination only for breach or cause.${forBreach ? " Set out the breach specifically, and give any cure period the contract requires." : " Without a breach, ending early may be a breach of contract by you: consider negotiating an agreed exit."}` : /set date|project/i.test(terms) ? "If the project is done or the term has expired, confirm the end in writing. Ending earlier may be a breach unless the contract allows it." : "Check the contract for notice, cure periods and what happens to unfinished work.", forBreach || /cause/i.test(terms) ? "check" : "required")
      : item("Ending without a written contract", `Your agreed terms are whatever was agreed in emails, messages and practice. Give reasonable written notice${ph ? "; the Civil Code rules on obligations and contracts apply" : ""}, and pay for work done to the end date.${country === "Japan" ? " Under the Freelance Act you should have given the terms in writing; put the end terms in writing now." : ""}`, "check", ph ? "Civil Code of the Philippines, Book IV (Obligations and Contracts)" : null));
    checklist.push(item("Pay what is owed", /outstanding/i.test(val(a, "payments_due") ?? "") ? "Pay outstanding invoices for work properly done up to the end date. Withholding undisputed amounts invites a claim." : /disputed/i.test(val(a, "payments_due") ?? "") ? "Set out in writing why the disputed invoices are not payable, and pay any undisputed part." : "Agree a final invoice for work up to the end date.", /disputed/i.test(val(a, "payments_due") ?? "") ? "check" : "required"));
    if (yes(val(a, "company_assets"))) checklist.push(item("Data, access and property", `Revoke system access on the end date, and require the return or deletion of your data, code and equipment, with written confirmation.${law ? ` Personal data must be handled under the ${law.privacy.law.replace(/ \(.*$/, "")}.` : ""}`, "required", law?.privacy.law ?? null));
    const ip = val(a, "ip_assigned") ?? "";
    checklist.push(item("Ownership of their work", /^yes/i.test(ip) ? "The contract assigns their work to you. Ask them to deliver all work in progress and source files." : `${law ? law.ip.commissioned : "Without a written assignment, rights in their work may stay with them."} Ask them to sign an IP assignment as part of the exit, ideally before the final payment.`, /^yes/i.test(ip) ? "ok" : law && !law.ip.creatorOwns ? "check" : "risk", law?.ip.basis ?? null));
    checklist.push(item("Confidentiality continues", "Remind them that confidentiality obligations continue after the engagement ends.", "required"));
    if (ph) checklist.push(item("Tax paperwork", "If your company withheld tax on their fees as a Philippine withholding agent, issue the certificate of tax withheld (BIR Form 2307) for the payments made.", "check", "National Internal Revenue Code"));
    else if (law?.exit.taxDoc) checklist.push(item("Tax paperwork", law.exit.taxDoc, "check"));
    checklist.push(item("Keep a record", "Keep the contract, notice, proof of delivery and all correspondence. Communicate in writing and keep it factual.", "required"));

    const jp30 = country === "Japan" && longEngagement ? ", being not less than 30 days after the date of this notice as required by the Freelance Act" : "";
    const notice = draft("termination_notice", "Draft termination notice", `Notice of Termination of ${hasContract ? "Independent Contractor Agreement" : "Engagement"}`, country, lawyerFor(country), LETTER_HEAD, [
      ["Termination", hasContract
        ? `We refer to the ${"[Independent Contractor Agreement / Services Agreement]"} between [Company name] and you dated [date] (the "Agreement"). We hereby give notice that the Agreement ${immediate && forBreach ? "is terminated with immediate effect" : "will terminate"} ${immediate && forBreach ? "" : "on [end date]"}${!immediate && /notice/i.test(terms) ? `, being [notice period] after the date of this notice${jp30}, in accordance with clause [number] of the Agreement` : jp30}.`.replace(/\s+\./, ".")
        : `We refer to your engagement to provide [services] to [Company name] since [start date]. We hereby give notice that the engagement will end on [end date]${jp30}.`],
      ["Reason", forBreach
        ? `This notice is given because of [describe the breach or performance issue specifically, with dates], which we raised with you on [date(s)]${/cause|breach/i.test(terms) ? `, in accordance with clause [number] of the Agreement` : ""}. [If the contract has a cure period: You were given [number] days to remedy this and have not done so.]`
        : /finished|done/i.test(reason) ? "The services under the engagement have been completed." : "[Company name] no longer requires the services. [State the reason briefly, or delete this section if the contract allows termination without reason.]"],
      ["Work up to the end date", "Until the end date, please [complete / hand over] the following work: [list]. Please deliver all work in progress, source files and documentation by [date]."],
      ["Final payment", /disputed/i.test(val(a, "payments_due") ?? "") ? "We will pay the undisputed amount of [amount] for work properly performed up to the end date. We do not accept invoice(s) [numbers] for the reasons set out in [our email of date / the attached note]." : `${/outstanding/i.test(val(a, "payments_due") ?? "") ? "We will pay your outstanding invoice(s) [numbers] by [date]. " : ""}Please send your final invoice for services properly performed up to the end date. We will pay it within [number] days of receipt${hasContract ? ", in accordance with the Agreement" : ""}.`],
      ["Return of property and data", `By the end date, please return or securely delete all of [Company name]'s confidential information, data${law ? ` (including any personal data, in line with the ${law.privacy.law.replace(/ \(.*$/, "")})` : ""}, code and equipment, and confirm this to us in writing. Your access to our systems will end on [date].`],
      ["Intellectual property", /^yes/i.test(ip) ? "As provided in the Agreement, all rights in the work you created for us belong to [Company name]." : "Please sign and return the enclosed assignment confirming that all rights in the work you created for [Company name] belong to us. [Attach an IP assignment.]"],
      ["Confidentiality", "Your obligations of confidentiality continue after the end date."],
      ["Reservation of rights", "This notice is without prejudice to any of [Company name]'s rights and remedies, all of which are reserved."],
    ], ["Yours sincerely,", "", "[Name], [Title]", "[Company name]"]);

    return {
      short_answer: `${employeeSigns.length && strong ? "Be careful." : "Yes."} You can usually end a freelancer engagement by following the termination terms you agreed and paying for work done to the end date. ${employeeSigns.length ? `${strong ? "But from your answers there is a real risk" : "Check first: there is some risk"} that the freelancer would be treated as an employee (${employeeSigns.join(", ")}). ${ph ? "In the Philippines, ending an employee's work needs a lawful cause and due process, or it can be an illegal dismissal." : law ? law.exit.asEmployee : "Then employment protections could apply."}` : "From your answers it looks like a genuine contractor engagement."}${country === "Japan" && longEngagement ? " Under Japan's Freelance Act, give at least 30 days' notice, because the engagement has lasted 6 months or more." : ""} Give notice in writing, get your data, property and IP back, and keep a record.`,
      checklist,
      drafts: [notice],
      next_steps: [
        ...(employeeSigns.length && strong ? [`Before sending anything, have ${ph ? "a Philippine labor lawyer" : `an employment ${lawyerFor(country)} in ${where(country)}`} check whether the freelancer could be treated as an employee.`] : []),
        hasContract ? "Read the termination clause and any cure period in the contract, and match the notice to it." : "Gather the emails or messages that set the terms of the engagement.",
        "Fill in the [bracketed] placeholders in the draft notice and send it in writing (email and, if the contract says so, by post or courier).",
        "Revoke system access on the end date and collect your data, code and equipment.",
        "Pay the final invoice for work done to the end date, or explain in writing what you dispute.",
        ...(/^yes/i.test(ip) ? [] : ["Get a signed IP assignment for the work they created."]),
      ],
      attorney_message: `Before you send this notice, have it checked by a qualified ${ph ? "labor and employment lawyer in the Philippines" : `employment lawyer in ${where(country)}`}${employeeSigns.length ? ", especially on whether the freelancer could be treated as an employee" : ""}.`,
    };
  },
};

// ---------------------------------------------------------------- customer not paying / sending a legal notice

/** What a formal payment demand is called in the country. */
const noticeName = (c: string | null) => (c === "United Kingdom" ? "letter before claim" : countryLaw(c)?.recovery.noticeName ?? "formal legal notice (letter of demand)");
/** The notice name with "formal" in front, unless it already starts with it ("formal demand letter"). */
const formalNotice = (c: string | null) => { const n = noticeName(c).replace(/ \(.*$/, ""); return /^formal\b/i.test(n) ? n : `formal ${n}`; };
/** Where an unpaid debt is usually pursued after the demand. */
const forum = (c: string | null) => (c === "United Kingdom" ? "a small claims or county court claim (Money Claim Online)" : countryLaw(c)?.recovery.forum ?? "mediation or a court claim");
/** What sending the formal notice does in the country. */
const NOTICE_EFFECT: Record<string, string> = {
  India: "In India it is normally sent by an advocate on your behalf.",
  "United Kingdom": "In England and Wales it works as the letter before claim that the court expects before you sue.",
  Philippines: "In the Philippines it is also the formal demand that puts the customer in delay, so interest runs from it.",
  Singapore: "In Singapore it also shows you tried amicable resolution, which the Rules of Court 2021 expect before a claim.",
  Malaysia: "In Malaysia it is usually sent by a lawyer and is the normal step before a court claim or a winding-up notice.",
  Thailand: "In Thailand it is the demand under section 204 of the Civil and Commercial Code that puts the customer in default.",
  Vietnam: "In Vietnam it opens negotiation, which comes before arbitration (if agreed) or the People's Court.",
  Japan: "In Japan it is usually sent by content-certified mail, which proves the demand and pauses the limitation period for 6 months.",
};
/** Countries where the time limit for a trade debt can be as short as 2 years. */
const SHORT_LIMIT = new Set(["Thailand", "Vietnam"]);
const msmeYes = (c: string | null, a: Record<string, string>) => c === "India" && /^yes/i.test(a.msme ?? "");

const PAY_LABELS: Record<string, string> = {
  amount: "Amount unpaid", invoice_details: "Invoices", overdue: "How overdue", contract_basis: "What was agreed in writing",
  customer_reason: "Customer's reason", reminders: "Reminders sent", customer_location: "Customer location",
  relationship: "Keep the customer", interest_clause: "Late-payment interest", msme: "Udyam (MSE) registered",
  payment_deadline: "Deadline to pay", next_step: "If still unpaid", sender: "Sent by",
};

/** Debt recovery points that hold for the country, hedged where figures change. */
function recoveryLaw(country: string | null, a: Record<string, string>): Item[] {
  const out: Item[] = [];
  const interest = /^yes/i.test(val(a, "interest_clause") ?? "");
  if (country === "India") {
    if (/^yes/i.test(val(a, "msme") ?? "")) out.push(item("MSME protection", "As a micro or small enterprise registered under Udyam, buyers must pay within the agreed period (no more than 45 days). Late payments carry compound interest at three times the bank rate notified by the RBI, and you can refer the dispute to the Micro and Small Enterprises Facilitation Council (through the MSME Samadhaan portal).", "ok", "MSMED Act 2006, ss. 15–18"));
    out.push(item("Pre-institution mediation", "Before suing in a commercial court for a commercial dispute of the specified value (currently ₹3 lakh and above), you generally must first try mediation, unless you need urgent interim relief.", "check", "Commercial Courts Act 2015, s. 12A"));
    out.push(item("Time limit", "Money claims generally have to be filed within three years of the payment falling due. A written acknowledgment of the debt by the customer can restart the period.", "check", "Limitation Act 1963"));
    out.push(item("Legal notice", "A legal notice is usually sent by an advocate on their letterhead. It is not compulsory for an ordinary debt claim, but it is the normal first step and is useful evidence.", "check"));
  } else if (country === "United Kingdom") {
    out.push(item("Statutory interest and compensation", interest ? "Your contract provides for interest; if it is not a substantial remedy, the statutory scheme may apply instead." : "For business-to-business debts you can usually claim statutory interest at 8% above the Bank of England base rate, plus fixed compensation per invoice (£40, £70 or £100 by size), unless the contract sets a substantial remedy.", "ok", "Late Payment of Commercial Debts (Interest) Act 1998"));
    out.push(item("Letter before claim", "Before issuing a claim, send a letter before claim and give the customer a reasonable time to respond (usually 14 days for a business; 30 days if the debtor is an individual, including a sole trader). Skipping this can cost you in court costs.", "required", "Practice Direction – Pre-Action Conduct; Pre-Action Protocol for Debt Claims"));
    out.push(item("Where to claim", "Claims of up to £10,000 are usually dealt with in the small claims track, which can be started online through Money Claim Online.", "check", "Civil Procedure Rules, Part 27"));
    out.push(item("Time limit", "Contract claims must generally be brought within six years of the payment falling due.", "check", "Limitation Act 1980, s. 5"));
  } else if (country === "Philippines") {
    out.push(item("Formal demand", "A written (extrajudicial) demand puts the customer in delay, so damages and interest run from the demand. Send it before going to court.", "required", "Civil Code, Art. 1169"));
    out.push(item("Interest", interest ? "Your contract sets late-payment interest; claim it as agreed (very high rates can be reduced by a court)." : "Without an agreed rate, legal interest on a money debt is currently 6% a year from the demand.", "check", "Civil Code, Arts. 2209 and 2212; BSP Circular No. 799 (2013)"));
    out.push(item("Small claims", "Money claims up to a set limit (currently PHP 1,000,000, excluding interest and costs) can go through the small claims procedure in first-level courts, where lawyers can't appear for the parties and cases are decided quickly. Check the current limit.", "check", "Rules of Procedure for Small Claims Cases"));
    out.push(item("Time limit", "Actions on a written contract must be brought within ten years; on an oral contract, within six years.", "check", "Civil Code, Arts. 1144 and 1145"));
  } else if (countryLaw(country)?.recovery.points.length) {
    if (interest) out.push(item("Agreed interest", "Your contract or invoice sets late-payment interest: claim it as agreed (a court can reduce an excessive rate).", "check"));
    out.push(...countryLaw(country)!.recovery.points.map((p) => item(p.topic, p.detail, p.status ?? "check", p.basis)));
  } else {
    out.push(item("Interest and costs", interest ? "Claim late-payment interest as your contract provides." : `Check whether the law of ${where(country)} gives statutory interest on late commercial payments.`, "check"));
    out.push(item("Court options", `Check the small claims limit and pre-action steps in ${where(country)}, and whether your contract requires arbitration or a particular court.`, "check"));
    out.push(item("Time limit", "Claims for unpaid money must be brought within a limitation period. Don't let the debt sit.", "check"));
  }
  return out;
}

function paymentQuestions(country: string | null, a: Record<string, string>, sending: boolean): FollowUpQuestion[] {
  const { out, q } = questionList(a);
  q("amount", true, "How much is unpaid, and in what currency?", "The amount goes into the demand, and it decides which court or procedure fits.");
  q("invoice_details", sending, "Which invoices are unpaid, and when were they due?", "The notice should list each invoice, its date and its due date.");
  q("overdue", true, "How long overdue is the payment?", "It affects interest and the time limit for bringing a claim.", ["Under 30 days", "30–90 days", "3–12 months", "Over a year"]);
  q("contract_basis", true, "What did the customer agree to in writing?", "Written terms make the debt easier to prove and may set interest, deadlines and where disputes go.", ["A signed contract", "A purchase order or accepted quote", "Emails or messages only", "Nothing in writing"]);
  q("customer_reason", true, "Has the customer given a reason for not paying?", "A dispute about the work changes the approach from a simple demand to resolving the dispute.", ["No reason, they just haven't paid", "They dispute the quality or delivery", "They say they can't pay right now", "They want a discount"]);
  q("reminders", true, "Have you already chased payment in writing?", "Written reminders are evidence, and they decide whether the next step is a reminder or a formal notice.", ["Yes, several reminders", "One reminder", "Not yet"]);
  q("customer_location", true, "Where is the customer based?", "Recovering from a customer abroad depends on the contract's governing law and where they hold assets.", [country ? `In ${inCountry(country)}` : "In our country", "In another country"]);
  if (country === "India") q("msme", false, "Is your business registered as a micro or small enterprise (Udyam registration)?", "Registered micro and small suppliers get statutory interest and a fast-track forum for late payments.", ["Yes", "No", "Not sure"]);
  q("interest_clause", false, "Does your contract or invoice charge interest on late payment?", "Agreed interest can be claimed in the demand.", ["Yes", "No", "Not sure"]);
  if (sending) {
    q("payment_deadline", true, "How long will you give them to pay?", "The notice must give a clear, reasonable final deadline.", ["7 days", "14 days", "15 days", "30 days"]);
    q("next_step", true, "If they still don't pay, what will you do?", "The notice should say what happens next, and it must be something you are prepared to do.", ["Start court proceedings", "Start arbitration under the contract", ...(country === "India" ? ["Refer it to the MSME Facilitation Council"] : []), "Not decided yet"]);
    q("sender", false, "Will the notice go from your company or through a lawyer?", "A notice from a lawyer is usually taken more seriously; in India it is the norm.", ["Through a lawyer", "From our company"]);
  } else {
    q("relationship", false, "Do you want to keep working with this customer?", "It shapes the tone: a firm reminder first, or straight to a formal notice.", ["Yes, if possible", "No"]);
  }
  return out;
}

const PAY_KEYS: Record<string, string> = {
  amount: "amount unpaid and currency (free text)",
  invoice_details: "which invoices, their dates and due dates (free text)",
  overdue: 'how long overdue. Options: "Under 30 days", "30–90 days", "3–12 months", "Over a year"',
  contract_basis: 'what the customer agreed in writing. Options: "A signed contract", "A purchase order or accepted quote", "Emails or messages only", "Nothing in writing"',
  customer_reason: 'the customer\'s reason for not paying. Options: "No reason, they just haven\'t paid", "They dispute the quality or delivery", "They say they can\'t pay right now", "They want a discount"',
  reminders: 'written reminders already sent. Options: "Yes, several reminders", "One reminder", "Not yet"',
  customer_location: 'where the customer is. Options: "In <country>", "In another country"',
  interest_clause: 'whether the contract or invoice charges late-payment interest. Options: "Yes", "No", "Not sure"',
  msme: 'India only: Udyam (micro/small enterprise) registration. Options: "Yes", "No", "Not sure"',
  relationship: 'whether they want to keep the customer. Options: "Yes, if possible", "No"',
  payment_deadline: 'deadline the notice gives to pay. Options: "7 days", "14 days", "15 days", "30 days"',
  next_step: 'what happens if unpaid. Options: "Start court proceedings", "Start arbitration under the contract", "Refer it to the MSME Facilitation Council" (India only), "Not decided yet"',
  sender: 'who sends the notice. Options: "Through a lawyer", "From our company"',
};

function paymentChecklist(country: string | null, a: Record<string, string>): Item[] {
  const out: Item[] = [];
  const basis = val(a, "contract_basis") ?? "";
  const disputed = /dispute|discount/i.test(val(a, "customer_reason") ?? "");
  out.push(item("Evidence of the debt", `Collect the ${/signed contract/i.test(basis) ? "signed contract" : /purchase order|quote/i.test(basis) ? "purchase order or accepted quote" : "emails and messages agreeing the work and price"}, the invoices, proof of delivery or completion, and every reminder.${/nothing in writing/i.test(basis) ? " With nothing in writing, the debt is harder to prove: look for anything that shows the customer accepted the work or the price, including part-payments." : ""}`, /nothing in writing/i.test(basis) ? "risk" : "required"));
  if (disputed) out.push(item("The customer disputes the work", "Respond to the complaint specifically and in writing. If part of the invoice is not disputed, ask for that part to be paid now. A disputed debt usually needs negotiation or a claim rather than a simple demand.", "check"));
  if (/can't pay/i.test(val(a, "customer_reason") ?? "")) out.push(item("The customer says they can't pay", "Consider a written payment plan that acknowledges the full debt, with a date for each instalment and what happens if one is missed.", "check"));
  if (/another country/i.test(val(a, "customer_location") ?? "")) out.push(item("Customer abroad", "Check the contract's governing law and dispute clause. Recovering from a customer abroad usually means suing where they hold assets or relying on arbitration; get local advice before you spend on proceedings.", "risk"));
  out.push(...recoveryLaw(country, a));
  return out;
}

const unpaidInvoice: GuidedScenario = {
  id: "unpaid_invoice",
  area: "contracts",
  matter_type: "drafting",
  ready: "Thanks, that's everything I need. Check the details on the right, then confirm: I'll set out how to recover the payment and prepare a payment demand letter.",
  labels: PAY_LABELS,
  questions: (c, a) => paymentQuestions(c, a, false),
  ai: { brief: "The customer (a business) has a client who is not paying an invoice that is due. After the questions, the platform sets out the recovery steps and time limits for the country, a checklist, and a firm payment demand letter.", keys: Object.fromEntries(Object.entries(PAY_KEYS).filter(([k]) => !["payment_deadline", "next_step", "sender"].includes(k))), first: "amount" },
  result(country, a) {
    const checklist = paymentChecklist(country, a);
    const chased = /^yes|one reminder/i.test(val(a, "reminders") ?? "");
    const keep = /^yes/i.test(val(a, "relationship") ?? "");
    const letter = paymentDemand(country, a, false);
    return {
      short_answer: `You can recover it. The usual route is in steps: ${chased ? "you've already sent reminders, so the next step is" : "a firm written reminder, then"} a ${noticeName(country)} with a final deadline, then ${msmeYes(country, a) ? "a reference to the MSE Facilitation Council, which as a registered micro or small enterprise you can use, or " : ""}${forum(country)}, or arbitration if your contract requires it. ${/dispute/i.test(val(a, "customer_reason") ?? "") ? "Because the customer disputes the work, deal with their complaint in writing too. " : ""}${country && SHORT_LIMIT.has(country) ? `Act quickly: in ${where(country)} the time limit for a trade debt can be as short as 2 years${/over a year/i.test(val(a, "overdue") ?? "") ? ", and yours is already over a year overdue" : ""}.` : "Don't let it sit: interest may run in your favour, but claims have time limits."}`,
      checklist,
      drafts: [letter],
      next_steps: [
        "Gather the contract or order, the invoices, proof of delivery and your reminders.",
        keep && !chased ? "Send the draft payment demand as a firm but polite reminder, with a clear date to pay." : "Send the draft payment demand, with a clear final date to pay.",
        `If there is no payment by the deadline, send a ${noticeName(country)}${country === "India" ? "" : `, ideally through ${aLawyer(country)}`}. GLD can prepare it: ask "I need to send a legal notice to my customer for non-payment".`,
        ...(country === "India" && /^yes/i.test(val(a, "msme") ?? "") ? ["As a registered micro or small enterprise, you can file a reference with the MSE Facilitation Council through MSME Samadhaan."] : []),
        `If it is still unpaid, consider ${forum(country)}, or arbitration if your contract requires it.`,
      ],
      attorney_message: `${aLawyer(country).replace(/^a/, "A")} in ${where(country)} can send a ${formalNotice(country)} on your behalf and advise on the best forum to recover the debt. A notice from a lawyer is often what gets a customer to pay.`,
    };
  },
};

const sendNotice: GuidedScenario = {
  id: "send_notice",
  area: "disputes",
  matter_type: "drafting",
  ready: "Thanks, that's everything I need. Check the details on the right, then confirm: I'll prepare the legal notice and the checklist.",
  labels: PAY_LABELS,
  questions: (c, a) => paymentQuestions(c, a, true),
  ai: { brief: "The customer (a business) wants to send a legal notice (formal payment demand / letter before claim) to a client for non-payment. After the questions, the platform prepares the legal notice in the form used in that country, with a checklist and next steps.", keys: Object.fromEntries(Object.entries(PAY_KEYS).filter(([k]) => k !== "relationship")), first: "amount" },
  result(country, a) {
    const checklist = paymentChecklist(country, a);
    const notice = paymentDemand(country, a, true);
    const lawyer = !/our company/i.test(val(a, "sender") ?? "");
    return {
      short_answer: `Yes. A legal notice for non-payment sets out what is owed and why, demands payment by a final deadline (${val(a, "payment_deadline") ?? "usually 7 to 30 days"}), and says what you will do if it isn't paid. ${country ? NOTICE_EFFECT[country] ?? "" : ""} Only threaten what you are prepared to do, and keep proof of when it was sent and received.`,
      checklist,
      drafts: [notice],
      next_steps: [
        "Fill in the [bracketed] placeholders in the draft notice, and attach copies of the invoices and contract.",
        lawyer ? "Have a lawyer review it and send it on their letterhead." : "Have a lawyer review it before you send it.",
        `Send it in a way you can prove: ${countryLaw(country)?.recovery.delivery ?? "courier or recorded delivery, and email"}.`,
        "Diarise the deadline. If the customer replies with a dispute, don't ignore it: respond in writing.",
        `If it is still unpaid after the deadline, ${val(a, "next_step") && !/not decided/i.test(val(a, "next_step")!) ? val(a, "next_step")!.charAt(0).toLowerCase() + val(a, "next_step")!.slice(1).replace("msme", "MSME") : "decide whether to start a claim, mediation or arbitration"}.`,
      ],
      attorney_message: `Have ${aLawyer(country)} in ${where(country)} check this notice before it goes out. ${country === "India" ? "In India, legal notices are normally sent by an advocate." : `A notice sent by ${aLawyer(country)} usually carries more weight.`}`,
    };
  },
};

/** A payment demand: a firm reminder for an unpaid invoice, or a formal legal notice. */
function paymentDemand(country: string | null, a: Record<string, string>, formal: boolean): SampleContract {
  const ph = country === "Philippines";
  const amount = val(a, "amount") ?? "[amount and currency]";
  const invoices = val(a, "invoice_details") ?? "[invoice number(s), date(s) and due date(s)]";
  const deadline = val(a, "payment_deadline") ?? (formal ? "[14] days" : "[7] days");
  const basis = val(a, "contract_basis") ?? "";
  const agreed = /signed contract/i.test(basis) ? "the [agreement name] dated [date] (the \"Agreement\")" : /purchase order|quote/i.test(basis) ? "your purchase order / our accepted quotation no. [number] dated [date]" : "our agreement of [date], as recorded in [emails / messages]";
  // MSMED Act interest applies notwithstanding any agreement, so it comes first for a registered MSE.
  const interest = msmeYes(country, a) ? "together with compound interest under section 16 of the Micro, Small and Medium Enterprises Development Act, 2006"
    : /^yes/i.test(val(a, "interest_clause") ?? "")
    ? "together with interest at the rate agreed in [the Agreement / our invoice terms] from the due date until payment"
    : country === "United Kingdom" ? "together with statutory interest under the Late Payment of Commercial Debts (Interest) Act 1998 and fixed-sum compensation of [£40/£70/£100] per invoice"
    : ph ? "together with legal interest from the date of this demand"
    : country === "Thailand" ? "together with default interest at 5% a year from the date of default"
    : country === "Japan" ? "together with late-payment damages at the statutory rate of 3% a year from the due date"
    : country === "Vietnam" ? "together with late-payment interest as provided by article 306 of the Commercial Law 2005"
    : country === "India" && /^yes/i.test(val(a, "msme") ?? "") ? "together with compound interest under section 16 of the Micro, Small and Medium Enterprises Development Act, 2006"
    : "together with interest as allowed by law";
  const next = val(a, "next_step") ?? "";
  const consequence = /arbitration/i.test(next) ? "commence arbitration under [clause number] of the Agreement"
    : /msme/i.test(next) ? "file a reference before the Micro and Small Enterprises Facilitation Council under section 18 of the MSMED Act, 2006"
    : "commence legal proceedings against you for recovery of the amount due, interest and costs";

  if (!formal) {
    return draft("payment_demand", "Draft payment demand", "Final Reminder: Overdue Payment", country, lawyerFor(country), LETTER_HEAD, [
      ["Amount overdue", `Our records show that ${amount} is overdue under ${invoices}, issued for [goods / services] supplied under ${agreed}.`],
      ["Our reminders", /not yet/i.test(val(a, "reminders") ?? "") ? "We have not yet received payment or any reason why it has not been made." : "We have written to you about this on [dates of reminders] but have not received payment."],
      ["Payment required", `Please pay ${amount} within ${deadline} of the date of this letter, to: [bank details]. ${msmeYes(country, a) ? "We are a micro / small enterprise registered under Udyam Registration No. [number]. Under sections 15 and 16 of the MSMED Act, 2006, compound interest at three times the bank rate notified by the Reserve Bank of India is payable on the overdue amount." : /^yes/i.test(val(a, "interest_clause") ?? "") ? "Interest at the agreed rate continues to run on the overdue amount." : ""}`.trim()],
      ["If there is a problem", "If you dispute any part of the amount, or need to agree a payment plan, please contact [name, email, phone] before that date so we can resolve it."],
      ["Next steps", `If we do not receive payment or hear from you by then, we will send a formal legal notice and may ${consequence}, without further notice.`],
    ], ["Yours sincerely,", "", "[Name], [Title]", "[Company name]", "", "Enclosures: copies of invoice(s) [numbers]"]);
  }

  if (country === "India") {
    return draft("legal_notice", "Draft legal notice", "Legal Notice for Recovery of Outstanding Dues", country, "advocate", ["[Advocate's name], Advocate", "[Address] · [Enrolment no.] · [Email] · [Phone]", "", "Date: [date]", "", "By Registered Post A.D. / Speed Post and Email", "", "To:", "[Customer company name]", "[Through its Director / Authorised Signatory]", "[Registered office address]"], [
      ["Our client", `Under instructions from and on behalf of my client, [Your company name], having its registered office at [address] ("my client")${msmeYes(country, a) ? ", a micro / small enterprise registered under Udyam Registration No. [number]," : ""} I hereby serve upon you the following legal notice.`],
      ["The transaction", `My client supplied [goods / services] to you under ${agreed}, and raised the following invoice(s): ${invoices}, for a total of ${amount}. You accepted the [goods / services] without any objection.`],
      ["Default", `Despite the payment falling due and despite my client's reminders${/not yet/i.test(val(a, "reminders") ?? "") ? "" : " dated [dates]"}, you have failed to pay the outstanding amount of ${amount}.`],
      ["Demand", `I therefore call upon you to pay my client ${amount}, ${interest}, within ${deadline} of receipt of this notice, by [bank transfer to: details].`],
      ["Consequences", `If you fail to pay within that time, my client has instructed me to ${consequence}, entirely at your risk as to costs and consequences.`],
      ["Costs", "You are also liable to pay [₹ amount] towards the cost of this notice."],
      ["Reservation", "This notice is without prejudice to my client's other rights and remedies, all of which are expressly reserved. A copy of this notice has been retained in my office for further action."],
    ], ["[Advocate's name]", "Advocate for [Your company name]"]);
  }
  if (country === "United Kingdom") {
    return draft("legal_notice", "Draft letter before claim", "Letter Before Claim", country, "solicitor", LETTER_HEAD, [
      ["Purpose", "This is a letter before claim under the Practice Direction – Pre-Action Conduct. [If the customer is an individual or sole trader: under the Pre-Action Protocol for Debt Claims, with the information sheet and reply form enclosed.]"],
      ["The debt", `We supplied [goods / services] to you under ${agreed}. ${invoices} for ${amount} remain unpaid despite our reminders${/not yet/i.test(val(a, "reminders") ?? "") ? "" : " of [dates]"}.`],
      ["Our claim", `We claim ${amount}, ${interest}.`],
      ["Deadline", `Please pay the full amount, or respond with your reasons if you dispute it, within ${deadline} of the date of this letter. Payment details: [bank details].`],
      ["If you don't respond", `If we receive neither payment nor a reply by then, we intend to ${consequence} without further notice. We will ask the court to order you to pay our costs and will refer it to this letter.`],
      ["Alternative dispute resolution", "We are willing to consider mediation or another form of dispute resolution if you dispute the debt. Please tell us in your reply."],
    ], ["Yours faithfully,", "", "[Name], [Title]", "[Company name]", "", "Enclosures: copies of invoice(s) [numbers] and [the contract / order]"]);
  }
  if (ph) {
    return draft("legal_notice", "Draft demand letter", "Final Demand Letter", country, "lawyer", LETTER_HEAD, [
      ["The obligation", `[Your company name] supplied [goods / services] to you under ${agreed}. ${invoices} for a total of ${amount} have fallen due and remain unpaid despite our reminders${/not yet/i.test(val(a, "reminders") ?? "") ? "" : " dated [dates]"}.`],
      ["Demand", `FORMAL DEMAND is hereby made upon you to pay ${amount}, ${interest}, within ${deadline} from receipt of this letter, by [bank transfer to: details / payment at our office].`],
      ["Legal effect", "This letter constitutes an extrajudicial demand under Article 1169 of the Civil Code of the Philippines."],
      ["Consequences", `Should you fail to pay within that period, we will be constrained to ${consequence}, including [a small claims case], without further notice, and to claim damages, interest and costs.`],
      ["Settlement", "If you wish to discuss the amount or a payment arrangement, contact [name, email, phone] before the deadline. Any discussion is without prejudice to this demand."],
    ], ["Very truly yours,", "", "[Name], [Title]", "[Company name]", "", "Enclosures: copies of invoice(s) [numbers] and [contract / purchase order]"]);
  }
  const law = countryLaw(country);
  const head = country === "Japan" ? ["By content-certified mail with delivery certificate (naiyō shōmei yūbin, haitatsu shōmei)", "", ...LETTER_HEAD] : LETTER_HEAD;
  return draft("legal_notice", `Draft ${(law?.recovery.demandTitle ?? "legal notice").toLowerCase()}`, law?.recovery.demandTitle ?? "Formal Demand for Payment", country, lawyerFor(country), head, [
    ["The debt", `We supplied [goods / services] to you under ${agreed}. ${invoices} for a total of ${amount} have fallen due and remain unpaid despite our reminders${/not yet/i.test(val(a, "reminders") ?? "") ? "" : " dated [dates]"}.`],
    ["Demand", `We demand payment of ${amount}, ${interest}, within ${deadline} of the date of this letter, to: [bank details].`],
    ...(law?.recovery.legalEffect ? [["Legal effect", law.recovery.legalEffect] as [string, string]] : []),
    ["Consequences", `If we do not receive payment by then, we will ${consequence}, and claim interest and costs, without further notice.`],
    ["Disputes", "If you dispute any part of this amount, set out your reasons in writing before the deadline."],
    ["Reservation", "This letter is without prejudice to our other rights and remedies, all of which are reserved."],
  ], ["Yours faithfully,", "", "[Name], [Title]", "[Company name]", "", "Enclosures: copies of invoice(s) [numbers]"]);
}

// ---------------------------------------------------------------- legal notice received

const NOTICE_LABELS: Record<string, string> = {
  received: "Received", response_deadline: "Deadline to respond", sender_type: "Sent by", alleged_breach: "Alleged breach",
  position: "Your position", claim_amount: "Amount demanded", contract_basis: "What was agreed in writing", dispute_clause: "Dispute clause",
  replied: "Replied so far", they_owe_us: "Customer owes you money", insurance: "Insurance",
};

const noticeReceived: GuidedScenario = {
  id: "notice_received",
  area: "disputes",
  matter_type: "notice_response",
  ready: "Thanks, that's everything I need. Check the details on the right, then confirm: I'll set out your options and prepare a draft reply.",
  labels: NOTICE_LABELS,
  questions(country, a) {
    const { out, q } = questionList(a);
    q("sender_type", true, "Who sent the notice?", "Court papers have strict deadlines; a lawyer's notice usually comes before a claim.", ["The customer's lawyer", "The customer directly", "A court or tribunal (summons or claim)"]);
    q("response_deadline", true, "What deadline does it give you to respond or comply?", "Missing a deadline can lead to a claim, or in court to a judgment against you.", ["7 days", "14 days", "15 days", "30 days", "No deadline stated"]);
    q("received", true, "When did you receive it?", "Deadlines usually run from receipt.", ["Today or yesterday", "Within the last week", "More than a week ago"]);
    q("alleged_breach", true, "What breach does the customer say you committed?", "Your reply has to answer the specific allegation.", ["Late or missed delivery", "Quality or defects", "Breach of confidentiality", "Not meeting agreed service levels", "Other"]);
    q("position", true, "Do you accept the breach?", "It decides between defending, settling and negotiating.", ["No, we dispute it", "Partly", "Yes"]);
    q("claim_amount", false, "Does the notice demand money? If so, how much?", "The amount decides the forum and the risk, and whether to involve your insurer.");
    q("contract_basis", true, "What did you agree with the customer in writing?", "Your obligations, any limits on liability and how disputes are resolved come from it.", ["A signed contract", "A purchase order or accepted quote", "Emails or messages only", "Nothing in writing"]);
    if (/signed contract/i.test(a.contract_basis ?? "")) q("dispute_clause", false, "Does the contract say how disputes are resolved?", "An arbitration or mediation clause can decide where and how the claim is heard.", ["Arbitration", "Courts in a named place", "Mediation or negotiation first", "Not sure"]);
    q("replied", true, "Have you replied or discussed it with the customer since?", "What you've already said can be used as evidence.", ["No", "Yes, informally", "Yes, in writing"]);
    q("they_owe_us", false, "Does the customer owe you any money, such as unpaid invoices?", "You may be able to set it off or counterclaim.", ["Yes", "No"]);
    q("insurance", false, "Do you have professional indemnity or liability insurance?", "Most policies require you to notify the insurer promptly of a claim or a likely claim.", ["Yes", "No", "Not sure"]);
    return out;
  },
  ai: {
    brief: "The customer (a business) has received a legal notice from its own client alleging breach of contract. After the questions, the platform sets out the urgency, the options, a checklist and a draft reply to the notice.",
    keys: {
      sender_type: 'who sent it. Options: "The customer\'s lawyer", "The customer directly", "A court or tribunal (summons or claim)"',
      response_deadline: 'deadline in the notice. Options: "7 days", "14 days", "15 days", "30 days", "No deadline stated"',
      received: 'when received. Options: "Today or yesterday", "Within the last week", "More than a week ago"',
      alleged_breach: 'the alleged breach. Options: "Late or missed delivery", "Quality or defects", "Breach of confidentiality", "Not meeting agreed service levels", "Other"',
      position: 'whether they accept it. Options: "No, we dispute it", "Partly", "Yes"',
      claim_amount: "money demanded (free text)",
      contract_basis: 'what was agreed in writing. Options: "A signed contract", "A purchase order or accepted quote", "Emails or messages only", "Nothing in writing"',
      dispute_clause: 'dispute resolution clause. Options: "Arbitration", "Courts in a named place", "Mediation or negotiation first", "Not sure"',
      replied: 'replies so far. Options: "No", "Yes, informally", "Yes, in writing"',
      they_owe_us: 'whether the client owes them money. Options: "Yes", "No"',
      insurance: 'professional indemnity or liability insurance. Options: "Yes", "No", "Not sure"',
    },
    first: "sender_type",
  },
  result(country, a) {
    const law = countryLaw(country);
    const court = /court|tribunal|summons/i.test(val(a, "sender_type") ?? "");
    const short = /^7 days/i.test(val(a, "response_deadline") ?? "") || /more than a week/i.test(val(a, "received") ?? "");
    const position = val(a, "position") ?? "";
    const disputes = /^no/i.test(position);
    const partly = /partly/i.test(position);
    const checklist: Item[] = [];
    checklist.push(court
      ? item("Court papers: strict deadline", `A summons or claim has a strict deadline to respond${country === "Philippines" ? " (for a civil summons, generally 30 calendar days to file an answer)" : ""}. ${law?.received.court ? `${law.received.court} ` : "Missing it can lead to a judgment against you without a hearing. "}Instruct ${aLawyer(country)} now.`, "risk", country === "Philippines" ? "Rules of Civil Procedure (2019 amendments), Rule 11" : law?.received.courtBasis || null)
      : item("Deadline", `Reply within the deadline in the notice (${val(a, "response_deadline") ?? "check the notice"}). There is usually no legal duty to reply to a private notice, but a measured reply on time protects your position and is often expected by courts.`, short ? "risk" : "required", country === "United Kingdom" ? "Practice Direction – Pre-Action Conduct (reply within a reasonable time: 14 days in a straightforward case, up to 3 months in a very complex one)" : null));
    checklist.push(item("Don't admit liability", "Don't admit fault in calls, emails or messages while you assess the claim. Mark settlement discussions \"without prejudice\".", "required"));
    checklist.push(item("Preserve evidence", "Keep the contract, specifications, delivery records, communications and anything showing the customer's own failures. Don't delete messages.", "required"));
    if (val(a, "dispute_clause") && !/not sure/i.test(val(a, "dispute_clause")!)) checklist.push(item("Dispute clause", /arbitration/i.test(val(a, "dispute_clause")!) ? "Your contract provides for arbitration: a court claim may be stayed in favour of arbitration if you raise it in time." : /mediation/i.test(val(a, "dispute_clause")!) ? "Your contract requires mediation or negotiation first: point this out in your reply." : "Your contract names the courts: check the claim is brought in the right place.", "check", /arbitration/i.test(val(a, "dispute_clause")!) ? law?.received.arbitrationBasis ?? null : null));
    if (law) checklist.push(...law.received.points.map((p) => item(p.topic, p.detail, p.status ?? "check", p.basis)));
    if (!court && law?.received.court) checklist.push(item("If it becomes a court claim", law.received.court, "check", law.received.courtBasis));
    if (country === "India") checklist.push(item("Mediation before suit", "For commercial disputes of the specified value, the customer must generally try pre-institution mediation before suing, unless they need urgent interim relief.", "check", "Commercial Courts Act 2015, s. 12A"));
    if (country === "Philippines" && !court) checklist.push(item("Effect of the demand", "A written demand can put you in delay, so interest and damages may run from it if the claim is valid. Respond promptly, and if any amount is genuinely due, consider paying or settling it.", "check", "Civil Code, Art. 1169"));
    if (yes(val(a, "they_owe_us"))) checklist.push(item("Set-off or counterclaim", "The customer owes you money: raise it in your reply as a set-off or counterclaim.", "check"));
    if (!/^no\b/i.test(val(a, "insurance") ?? "no")) checklist.push(item("Notify your insurer", "Check your professional indemnity or liability policy and notify the insurer before you reply or admit anything. Late notice can void cover.", "required"));
    if (partly || /^yes/i.test(position)) checklist.push(item("Settlement", "As you accept some or all of the breach, consider proposing a remedy or settlement on a without-prejudice basis, and check any limitation of liability in the contract.", "check"));
    if (/^yes, informally/i.test(val(a, "replied") ?? "")) checklist.push(item("What you've already said", "Note what was said informally; your written reply should be consistent with it or correct it.", "check"));

    const reply = draft("notice_reply", "Draft reply", court ? "Holding Response to Claim" : "Reply to Legal Notice", country, lawyerFor(country), LETTER_HEAD, [
      ["Reference", `We refer to your ${/lawyer/i.test(val(a, "sender_type") ?? "") ? "notice dated [date], sent on behalf of [customer company name]" : "letter dated [date]"} (the "Notice"), received by us on [date], alleging ${(val(a, "alleged_breach") ?? "[a breach]").toLowerCase()} under ${/signed contract/i.test(val(a, "contract_basis") ?? "") ? "the [agreement name] dated [date] (the \"Agreement\")" : "our arrangement for [goods / services]"}.`],
      ["Our position", disputes
        ? `We deny that we are in breach. [Set out briefly why: what was agreed, what was delivered and when, and any acts or omissions of your client that caused the problem.] We do not accept liability for ${val(a, "claim_amount") ? `the ${val(a, "claim_amount")} claimed` : "the amounts claimed"}.`
        : partly
        ? `We accept that [describe what is accepted], but deny the remaining allegations. [Explain briefly.] We do not accept liability for ${val(a, "claim_amount") ? `the ${val(a, "claim_amount")} claimed` : "the amounts claimed"}, which ${val(a, "claim_amount") ? "is" : "are"} not supported by the facts${/signed contract/i.test(val(a, "contract_basis") ?? "") ? " or the Agreement" : ""}.`
        : "We acknowledge that [describe what happened]. We have taken the following steps to address it: [steps]. We propose [remedy] to resolve the matter."],
      ...(yes(val(a, "they_owe_us")) ? [["Amounts owed to us", "We also note that your client owes us [amount] under invoice(s) [numbers], which remain unpaid. We reserve the right to set this off against any amount found due, and to counterclaim."] as [string, string]] : []),
      ...(val(a, "dispute_clause") && /arbitration|mediation/i.test(val(a, "dispute_clause")!) ? [["Dispute resolution", `Clause [number] of the Agreement requires disputes to be resolved by ${/arbitration/i.test(val(a, "dispute_clause")!) ? "arbitration" : "mediation or negotiation first"}. We expect your client to follow it.`] as [string, string]] : []),
      ["Without prejudice discussions", "We remain willing to discuss a resolution. Any such discussion will be without prejudice."],
      ["Reservation of rights", "Nothing in this letter is an admission of liability. This reply is without prejudice to all our rights and remedies, which are expressly reserved."],
    ], ["Yours faithfully,", "", "[Name], [Title]", "[Company name]"]);

    return {
      short_answer: court
        ? "Act now. Court papers have strict deadlines, and missing one can lead to a judgment against you without a hearing. Instruct a lawyer immediately; the draft below is only a holding response."
        : `Don't ignore it, but don't panic. A legal notice is usually the step before a claim. Note the deadline${val(a, "response_deadline") ? ` (${val(a, "response_deadline")})` : ""}, keep all evidence, don't admit fault informally${!/^no\b/i.test(val(a, "insurance") ?? "no") ? ", tell your insurer" : ""}, and send a measured written reply on time, ideally through a lawyer. ${disputes ? "As you dispute the breach, the reply should deny it and say briefly why." : partly ? "As you accept part of it, the reply should be precise about what you accept and propose a fair way forward." : "As you accept the breach, focus on a remedy and a settlement, and check any limit on your liability."}`,
      checklist,
      drafts: [reply],
      next_steps: [
        court ? "Instruct a lawyer today and diarise the court deadline." : `Diarise the deadline${val(a, "response_deadline") ? ` (${val(a, "response_deadline")} from receipt)` : ""}.`,
        "Collect the contract, delivery records and all correspondence with the customer.",
        ...(!/^no\b/i.test(val(a, "insurance") ?? "no") ? ["Notify your insurer before replying."] : []),
        "Fill in the [bracketed] placeholders in the draft reply with the facts.",
        "Have a lawyer review the reply and, ideally, send it on their letterhead.",
        "Keep any settlement talks without prejudice and in writing.",
      ],
      attorney_message: `A legal notice ${court ? "or court claim " : ""}should be answered with a lawyer's help. Have a disputes ${lawyerFor(country)} in ${where(country)} review the notice and your reply before the deadline.`,
    };
  },
};

// ---------------------------------------------------------------- registry

export const SCENARIOS: Record<string, GuidedScenario> = {
  hiring,
  contractor_exit: contractorExit,
  unpaid_invoice: unpaidInvoice,
  send_notice: sendNotice,
  notice_received: noticeReceived,
};

export function scenarioFor(issue: string | undefined | null): GuidedScenario | null {
  return (issue && SCENARIOS[issue]) || null;
}
