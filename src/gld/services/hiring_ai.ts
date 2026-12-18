// AI-generated intake questions for hiring matters, with the rules questions as the fallback.
// The model proposes the next questions from the customer's description and answers so far;
// every reply is validated, capped and de-duplicated before a customer sees it. When no model
// is configured, the call fails, or the reply is unusable, the rules questions are used.

import { z } from "zod";
import type { JsonCompleter } from "../ai.js";
import type { FollowUpQuestion } from "../model.js";
import { countryLaw, dropWrongFigures } from "./country_law.js";
import { HIRING_LABELS, inCountry } from "./hiring.js";
import { SCENARIOS, type GuidedScenario } from "./scenarios.js";

/** Most questions a hiring intake asks in total, AI or rules. */
export const MAX_HIRING_QUESTIONS = 16;
/** Ids the platform reads itself: the model may not ask under these. */
const RESERVED = new Set(["country", "legal_area", "additional_detail", "deadline", "jurisdiction"]);

/**
 * Standard answer keys. The compliance checklist and the sample contract read these, so the
 * model must use them when it asks about these topics (and the listed options where given).
 */
const STANDARD_KEYS: Record<string, string> = {
  worker_type: 'employee or independent contractor. Options exactly: "Employee", "Independent contractor / freelancer", "Not sure"',
  engaging_entity: 'who engages them. Options like: "Our company registered in <country>", "Our company abroad (no local entity)", "Through a contractor management platform or agency", "Through an Employer of Record (EOR)"',
  purpose: 'for the customer\'s own business or for a client. Options: "For our own business", "For a client of ours", "Not sure yet"',
  role: "job title and main duties (free text)",
  work_location: "where they will work (region or city, or remote)",
  start_date: "intended start date (free text)",
  pay: "amount, currency and frequency (free text); ask for all three so the pay can be checked against the minimum wage",
  control: 'who decides how, when and where the work is done. Options: "They decide; we only agree the deliverables", "We set hours and supervise the work", "A mix of both"',
  exclusivity: 'whether they work for other clients. Options: "Yes, other clients too", "No, only for us", "Not sure"',
  engagement_term: 'project or ongoing. Options: "A defined project with an end date", "Ongoing, no fixed end"',
  equipment: 'who provides equipment. Options: "The contractor", "We do"',
  contract_term: 'employment type. Options: "Regular (permanent)", "Fixed-term", "Project-based"',
  probation: 'probation length, e.g. "6 months", "3 months", "No probation"',
  hours: "normal working hours, rest days and any night or shift work",
  min_wage: 'whether pay meets the local minimum wage. Options: "Yes", "Not sure"',
  statutory_registration: "employer registration for social security and similar statutory schemes",
  benefits: "benefits beyond the statutory minimum",
  personal_data: 'whether they will handle personal data. Options: "Yes", "No"',
  ip: 'whether they will create work product (code, designs, content). Options: "Yes", "No"',
  tax_registration: "the contractor's tax registration (in the Philippines: BIR)",
  work_permit: 'whether an employee can already work legally in the country. Options: "Citizen or permanent resident", "Needs a work visa or permit", "Already holds a valid work permit"',
};

const SYSTEM = `You plan the intake questions for a legal platform that helps a business engage a new worker (an employee or an independent contractor). After the questions, the platform produces a compliance checklist and a sample contract that the customer is told to have checked by employment counsel.

Your job: given the customer's request, the country and the answers so far, return the NEXT questions to ask, most important first, so that the checklist and contract can be prepared for that country.

Rules:
- Ask about the points that matter legally in that country for this kind of engagement: classification (employee vs contractor and the local test), the engaging entity (local entity, foreign company, platform, Employer of Record), pay against the local minimum wage, working time, probation and contract type for employees, mandatory registrations and contributions, tax registration and invoicing for contractors, data protection, and ownership of work product. Add country-specific points where they matter.
- Never ask for something the customer already answered or stated in their request. Ask the employee-or-contractor question first if it is unanswered.
- Employee-only questions only once the worker is an employee (or looks like one); contractor-only questions only for contractors.
- When a question covers one of these standard topics, use exactly this id (and these options where listed):
${Object.entries(STANDARD_KEYS).map(([k, v]) => `  ${k}: ${v}`).join("\n")}
- Otherwise use a new short snake_case id.
- Each question: one plain-English sentence ending in "?", under 200 characters; "why" says in one sentence why it matters legally in that country, without inventing statute numbers or figures; options are short answer choices (2–5) when the answer is a choice, omitted for free text.
- Mark required true for facts the contract or checklist cannot do without; false otherwise.
- Return at most 6 questions. When you have enough to prepare the checklist and contract, return an empty list and done true.
- Do not give legal advice in the questions. Do not ask for personal data about the worker (names, ID numbers).

Reply with JSON only, in this shape:
{"done": false, "questions": [{"id": "worker_type", "label": "Worker type", "question": "...?", "why": "...", "options": ["..."], "required": true}]}`;

/** Instructions for the other guided scenarios: the same rules, with the scenario's brief and keys. */
function genericSystem(sc: GuidedScenario): string {
  return `You plan the intake questions for a legal platform for businesses. ${sc.ai.brief} Every draft is marked as a draft to be checked by a lawyer.

Your job: given the customer's request, the country and the answers so far, return the NEXT questions to ask, most important first, so that the platform's output can be prepared for that country.

Rules:
- Ask about the facts that matter legally in that country for this situation, including country-specific points where they matter (procedures, time limits, statutory rights). Keep it practical: a business owner must be able to answer.
- Never ask for something the customer already answered or stated in their request.${sc.ai.first ? `
- If "${sc.ai.first}" is unanswered, ask it first.` : ""}
- When a question covers one of these standard topics, use exactly this id (and these options where listed):
${Object.entries(sc.ai.keys).map(([k, v]) => `  ${k}: ${v}`).join("\n")}
- Otherwise use a new short snake_case id.
- Each question: one plain-English sentence ending in "?", under 200 characters; "why" says in one sentence why it matters legally, without inventing statute numbers or figures; options are short answer choices (2–5) when the answer is a choice, omitted for free text.
- Mark required true for facts the output cannot do without; false otherwise.
- Return at most 6 questions. When you have enough, return an empty list and done true.
- Do not give legal advice in the questions. Do not ask for personal identity data (ID numbers, home addresses).

Reply with JSON only, in this shape:
{"done": false, "questions": [{"id": "amount", "label": "Amount unpaid", "question": "...?", "why": "...", "options": ["..."], "required": true}]}`;
}

const AiQuestionSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  label: z.string().trim().min(2).max(60).optional(),
  question: z.string().trim().min(8).max(240),
  why: z.string().trim().min(8).max(400),
  options: z.array(z.string().trim().min(1).max(90)).min(2).max(6).optional(),
  required: z.boolean().default(false),
});
const AiPlanSchema = z.object({ done: z.boolean().default(false), questions: z.array(z.unknown()).max(20).default([]) });

export interface QuestionPlan {
  /** Questions still to ask, in order. */
  questions: FollowUpQuestion[];
  engine: "claude" | "gemini" | "rules";
  /** Why the rules questions were used, when an AI was configured but not usable. */
  error: string | null;
  /** The input the plan was made for, so an unchanged matter reuses it. */
  key: string;
}

/** Verified local points for the planner, so its questions use the country's own rules and figures. */
export function countryNotes(country: string | null): string | null {
  const law = countryLaw(country);
  if (!law) return null;
  const wage = law.minWage
    ? `Minimum wage: ${law.minWage.currency} ${law.minWage.headline.amount.toLocaleString("en-US")} a ${law.minWage.per} in ${law.minWage.headline.label}${law.minWage.lowest && law.minWage.lowest.amount !== law.minWage.headline.amount ? ` (lowest: ${law.minWage.currency} ${law.minWage.lowest.amount.toLocaleString("en-US")})` : ""}; it varies by place of work, so ask where they will work (work_location).`
    : `Minimum pay: ${law.wageNote}`;
  return [
    `Local law notes for ${inCountry(law.country)} (verified; use these rather than figures from memory):`,
    `- ${wage}`,
    `- Place-of-work options for work_location: ${law.places.map((p) => `"${p}"`).join(", ")}.`,
    `- Employer contributions: ${law.contributions}. Statutory extras: ${law.statutoryExtras}. ${law.workPermit}`,
    `- Contractor status: ${law.classificationBasis}. Privacy law: ${law.privacy.law}.`,
    `- Debt recovery: the usual first step is a ${law.recovery.noticeName}, then ${law.recovery.forum}.`,
  ].join("\n");
}

export function planKey(description: string, country: string | null, answers: Record<string, string>): string {
  return JSON.stringify([description.trim(), country ?? "", Object.entries(answers).sort(([a], [b]) => a.localeCompare(b))]);
}

/** The first complete JSON object in a reply that may be fenced, or have text or a second object after it. */
export function parseJson(text: string): unknown {
  const body = text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? text;
  const start = body.indexOf("{");
  if (start < 0) throw new Error("The model's reply contained no JSON object.");
  let depth = 0;
  let inString = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(body.slice(start, i + 1));
  }
  throw new Error("The model's reply contained an incomplete JSON object.");
}
/** Ids that ask the same thing as another id. */
const SAME_AS: Record<string, string[]> = { bir_registered: ["tax_registration"], tax_registration: ["bir_registered"] };
const isAnswered = (answers: Record<string, string>, id: string) => answers[id] !== undefined || (SAME_AS[id] ?? []).some((x) => answers[x] !== undefined);

export class HiringQuestionPlanner {
  constructor(private readonly ai: { engine: "claude" | "gemini"; complete: JsonCompleter } | null) {}

  /** The next questions for a hiring matter: from the AI when it can, otherwise from the rules. */
  /**
   * `previous` is the last plan for this matter. When the AI fails part-way through, its
   * remaining questions are kept, so the customer isn't switched to a different set mid-way.
   */
  async plan(input: { description: string; country: string | null; answers: Record<string, string>; previous?: FollowUpQuestion[]; scenario?: GuidedScenario }): Promise<QuestionPlan> {
    const sc = input.scenario ?? SCENARIOS.hiring!;
    const hiring = sc.id === "hiring";
    const key = planKey(input.description, input.country, input.answers);
    const rules = (error: string | null): QuestionPlan => {
      const left = (input.previous ?? []).filter((q) => q.source === "ai" && !isAnswered(input.answers, q.id));
      if (this.ai && left.length) return { questions: left, engine: this.ai.engine, error, key };
      return { questions: sc.questions(input.country, input.answers).map((q) => ({ ...q, source: "rules" as const })), engine: "rules", error, key };
    };
    if (!this.ai) return rules(null);
    // Singapore MVP hiring (Citizen or PR employees, and independent contractors): always the rules questions, so the scope
    // questions come first and no contractor or work-permit question is asked.
    if (hiring && input.country === "Singapore") return { questions: sc.questions(input.country, input.answers).map((q) => ({ ...q, source: "rules" as const })), engine: "rules", error: null, key };
    const answered = Object.keys(input.answers).filter((k) => !RESERVED.has(k));
    if (answered.length >= MAX_HIRING_QUESTIONS) return { questions: [], engine: this.ai.engine, error: null, key };
    try {
      const user = [
        `Customer's request: """${input.description.slice(0, 2_000)}"""`,
        `Country: ${input.country ? inCountry(input.country) : "not yet known"}`,
        ...(countryNotes(input.country) ? [countryNotes(input.country)!] : []),
        answered.length
          ? `Answers so far:\n${answered.map((k) => `- ${k} (${sc.labels[k] ?? HIRING_LABELS[k] ?? k}): ${input.answers[k]}`).join("\n")}`
          : "Answers so far: none",
        `Questions asked so far: ${answered.length} of at most ${MAX_HIRING_QUESTIONS}.`,
      ].join("\n\n");
      const raw = await this.ai.complete({ system: hiring ? SYSTEM : genericSystem(sc), user, maxTokens: 2_048 });
      const plan = AiPlanSchema.parse(parseJson(raw));
      const seen = new Set<string>();
      const questions: FollowUpQuestion[] = [];
      for (const item of plan.questions) {
        const q = AiQuestionSchema.safeParse(item);
        if (!q.success) continue;
        const v = q.data;
        if (RESERVED.has(v.id) || isAnswered(input.answers, v.id) || seen.has(v.id)) continue;
        seen.add(v.id);
        questions.push({
          id: v.id,
          field: "fact",
          question: v.question,
          // Drop any sentence that quotes a minimum wage contradicting the checked rules.
          why: dropWrongFigures(input.country, v.why) || "This affects which rules apply in that country.",
          required: v.required,
          source: "ai",
          ...(v.label ? { label: v.label } : {}),
          ...(v.options ? { options: v.options } : {}),
        });
      }
      const room = MAX_HIRING_QUESTIONS - answered.length;
      if (!questions.length && !plan.done) return rules("The AI returned no usable questions.");
      // The scenario's first question settles what the rest depends on (for hiring: employee or contractor).
      const first = sc.ai.first;
      if (first && input.answers[first] === undefined && questions[0]?.id !== first) {
        const fq = sc.questions(input.country, {}).find((q) => q.id === first);
        if (fq) return { questions: [{ ...fq, source: "rules" as const }, ...questions.filter((q) => q.id !== first)].slice(0, room), engine: this.ai.engine, error: null, key };
      }
      return { questions: questions.slice(0, room), engine: this.ai.engine, error: null, key };
    } catch (error) {
      return rules(error instanceof Error ? error.message.slice(0, 300) : String(error));
    }
  }
}
