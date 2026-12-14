// Document drafting from country/matter templates. Each template declares a zod
// schema for its inputs, so callers get typed, validated structured input and a
// clear output (sections, full text, remaining placeholders, warnings).

import { z, type ZodType } from "zod";
import { normalizeCountry, sameCountry } from "./countries.js";
import { DraftReviewValidationError, parseOrThrow } from "./errors.js";
import { ReviewContextSchema, type ReviewContext } from "./schemas.js";

export const DRAFT_DISCLAIMER =
  "Generated from a template for a first draft. Replace every [bracketed] placeholder and have the legal team " +
  "review the document before sending or signing. Not legal advice.";

export const DraftDocTypeSchema = z.enum(["nda", "employment_agreement", "notice_reply"]);
export type DraftDocType = z.infer<typeof DraftDocTypeSchema>;

export interface DraftSection {
  heading: string;
  body: string;
}

export interface RenderedDraft {
  title: string;
  sections: DraftSection[];
  warnings?: string[];
}

export interface DraftTemplate<S extends ZodType = ZodType> {
  id: string;
  name: string;
  doc_type: DraftDocType;
  /** Countries the template is written for, or "any" for a generic template. */
  countries: string[] | "any";
  description: string;
  inputs: S;
  render(inputs: z.output<S>, ctx: { country: string }): RenderedDraft;
}

export interface DraftDocument {
  template_id: string;
  template_name: string;
  doc_type: DraftDocType;
  country: string;
  title: string;
  sections: DraftSection[];
  /** Whole document as plain text. */
  text: string;
  /** Distinct [bracketed] placeholders still to fill in. */
  placeholders: string[];
  warnings: string[];
  /** Background from the vault (related documents, past advice, deadlines), if supplied. */
  context_notes: string[];
  disclaimer: string;
}

/** Keeps a template's input schema and render function type-linked. */
export function defineTemplate<S extends ZodType>(template: DraftTemplate<S>): DraftTemplate<S> {
  return template;
}

// ---------- formatting helpers ----------

const isoDate = z.iso.date({ error: "must be a valid date in YYYY-MM-DD format" });
const name = z.string().trim().min(1).max(200);
const party = z.object({ name, address: z.string().trim().min(1).max(500).optional() }).strict();
const currency = z.string().regex(/^[A-Z]{3}$/, "must be a 3-letter ISO currency code");

export function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

export function formatMoney(amount: number, code: string): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: code }).format(amount);
}

const partyLine = (p: { name: string; address?: string | undefined }) => `${p.name}, ${p.address ?? "[address]"}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------- built-in templates ----------

export const mutualNdaTemplate = defineTemplate({
  id: "nda_mutual",
  name: "Mutual non-disclosure agreement",
  doc_type: "nda",
  countries: "any",
  description: "Two-way NDA for exploratory discussions, with governing law set to the chosen country.",
  inputs: z
    .object({
      party_a: party,
      party_b: party,
      purpose: z.string().trim().min(5).max(1_000),
      effective_date: isoDate,
      term_months: z.number().int().min(1).max(120).default(24),
      confidentiality_years: z.number().int().min(1).max(10).default(3),
      governing_law: name.optional(),
      courts: name.optional(),
    })
    .strict(),
  render(i, { country }) {
    const law = i.governing_law ? normalizeCountry(i.governing_law) : country;
    return {
      title: "Mutual Non-Disclosure Agreement",
      sections: [
        { heading: "Parties", body: `This Agreement is made on ${formatDate(i.effective_date)} between:\n(1) ${partyLine(i.party_a)}; and\n(2) ${partyLine(i.party_b)}\n(each a "Party").` },
        { heading: "Purpose", body: `The Parties wish to exchange information for the following purpose: ${i.purpose} (the "Purpose").` },
        { heading: "Confidential Information", body: 'Confidential Information means all non-public information disclosed by one Party to the other in connection with the Purpose, in any form, that is marked confidential or would reasonably be understood to be confidential.' },
        { heading: "Obligations", body: "The receiving Party shall use Confidential Information only for the Purpose, keep it confidential using at least reasonable care, and disclose it only to employees and advisers who need to know it for the Purpose and are bound by equivalent obligations." },
        { heading: "Exclusions", body: "These obligations do not apply to information that is or becomes public through no fault of the receiving Party, was lawfully known to it before disclosure, is independently developed, or must be disclosed by law or court order (after prompt notice to the disclosing Party where lawful)." },
        { heading: "Term", body: `This Agreement lasts for ${plural(i.term_months, "month")} from the date above. The confidentiality obligations continue for ${plural(i.confidentiality_years, "year")} after it ends.` },
        { heading: "Return of Information", body: "On request, the receiving Party shall return or destroy the disclosing Party's Confidential Information, except copies it must keep by law." },
        { heading: "Governing Law", body: `This Agreement is governed by the laws of ${law}. The courts of ${i.courts ?? "[city]"} have exclusive jurisdiction.` },
        { heading: "Signatures", body: `For ${i.party_a.name}: ____________________  Name: [name]  Title: [title]\nFor ${i.party_b.name}: ____________________  Name: [name]  Title: [title]` },
      ],
      warnings: law !== country ? [`Governing law (${law}) differs from the drafting country (${country}).`] : [],
    };
  },
});

const employmentBase = {
  employer: party.required({ address: true }),
  employee: party,
  job_title: name,
  start_date: isoDate,
  place_of_work: name,
};

export const employmentAgreementGermanyTemplate = defineTemplate({
  id: "employment_agreement_de",
  name: "Employment agreement (Germany)",
  doc_type: "employment_agreement",
  countries: ["Germany"],
  description: "Permanent full- or part-time employment under German law.",
  inputs: z
    .object({
      ...employmentBase,
      salary: z.object({ amount: z.number().positive(), currency: currency.default("EUR"), period: z.enum(["annual", "monthly"]) }).strict(),
      hours_per_week: z.number().positive().max(48, "German working-time law caps the weekly average at 48 hours"),
      vacation_days: z.number().int().min(20, "the statutory minimum is 20 working days on a five-day week").max(60),
      probation_months: z.number().int().min(0).max(6, "probation with shortened notice may last at most 6 months (§ 622(3) BGB)").default(6),
    })
    .strict(),
  render(i) {
    const salary = `${formatMoney(i.salary.amount, i.salary.currency)} gross per ${i.salary.period === "annual" ? "year" : "month"}`;
    return {
      title: "Employment Agreement",
      sections: [
        { heading: "Parties", body: `Employer: ${partyLine(i.employer)}\nEmployee: ${partyLine(i.employee)}` },
        { heading: "Start and Position", body: `Employment begins on ${formatDate(i.start_date)}. The Employee is employed as ${i.job_title} at ${i.place_of_work}.` },
        {
          heading: "Probation",
          body: i.probation_months > 0
            ? `The first ${plural(i.probation_months, "month")} are a probationary period, during which either party may terminate with two weeks' notice (§ 622(3) BGB).`
            : "There is no probationary period.",
        },
        { heading: "Working Hours", body: `Regular working time is ${i.hours_per_week} hours per week.` },
        { heading: "Remuneration", body: `The Employee receives ${salary}, paid monthly in arrears. [Overtime arrangement, bonus and benefits, if any.]` },
        { heading: "Holiday", body: `The Employee is entitled to ${i.vacation_days} working days of paid holiday per calendar year, based on a five-day week.` },
        { heading: "Termination", body: "After probation, the statutory notice periods under § 622 BGB apply to both parties, extended for the Employer as length of service increases. Notice must be given in writing (§ 623 BGB)." },
        { heading: "Confidentiality", body: "The Employee shall keep the Employer's trade and business secrets confidential during and after employment." },
        { heading: "Collective Agreements and Policies", body: "[State whether any collective agreement (Tarifvertrag) or works agreement applies.]" },
        { heading: "Signatures", body: `For ${i.employer.name}: ____________________  Date: [date]\nEmployee (${i.employee.name}): ____________________  Date: [date]` },
      ],
      warnings: [
        "The Nachweisgesetz requires the essential terms of employment to be given to the employee in writing; check the current form requirements before issuing.",
        "No post-employment non-compete is included: in Germany it needs compensation of at least 50% of the last remuneration (§ 74 HGB).",
      ],
    };
  },
});

export const employmentAgreementUkTemplate = defineTemplate({
  id: "employment_agreement_uk",
  name: "Employment contract (United Kingdom)",
  doc_type: "employment_agreement",
  countries: ["United Kingdom"],
  description: "Permanent employment contract under the law of England and Wales.",
  inputs: z
    .object({
      ...employmentBase,
      salary: z.object({ amount: z.number().positive(), currency: currency.default("GBP"), period: z.enum(["annual", "monthly"]) }).strict(),
      hours_per_week: z.number().positive().max(80),
      holiday_days: z.number().min(28, "the statutory minimum is 5.6 weeks (28 days on a five-day week, which may include bank holidays)").max(60),
      probation_months: z.number().int().min(0).max(12).default(3),
      notice_weeks: z.number().int().min(1, "at least the statutory minimum of one week").max(52).default(4),
    })
    .strict(),
  render(i) {
    const salary = `${formatMoney(i.salary.amount, i.salary.currency)} per ${i.salary.period === "annual" ? "year" : "month"}`;
    return {
      title: "Contract of Employment",
      sections: [
        { heading: "Parties", body: `Employer: ${partyLine(i.employer)}\nEmployee: ${partyLine(i.employee)}` },
        { heading: "Start Date and Job Title", body: `Your employment starts on ${formatDate(i.start_date)}. Your job title is ${i.job_title} and your normal place of work is ${i.place_of_work}.` },
        { heading: "Probation", body: i.probation_months > 0 ? `The first ${plural(i.probation_months, "month")} are a probationary period.` : "There is no probationary period." },
        { heading: "Hours", body: `Your normal working hours are ${i.hours_per_week} hours per week. [Working Time Regulations 48-hour opt-out, if agreed.]` },
        { heading: "Pay", body: `Your salary is ${salary}, paid monthly in arrears by bank transfer, subject to deductions for tax and National Insurance.` },
        { heading: "Holiday", body: `You are entitled to ${i.holiday_days} days' paid holiday per holiday year [including / in addition to] bank holidays.` },
        { heading: "Sickness", body: "[Sickness reporting procedure and any company sick pay; statutory sick pay applies where eligible.]" },
        { heading: "Notice", body: `After probation, either party may end employment by giving ${plural(i.notice_weeks, "week")}' written notice, or the statutory minimum notice if longer.` },
        { heading: "Pension", body: "You will be enrolled in the company pension scheme in line with automatic enrolment duties. [Scheme details.]" },
        { heading: "Signatures", body: `For ${i.employer.name}: ____________________  Date: [date]\nEmployee (${i.employee.name}): ____________________  Date: [date]` },
      ],
      warnings: [
        "A written statement of employment particulars must be given on or before the first day of work (Employment Rights Act 1996, s.1); check this contract covers every required particular.",
        "Statutory minimum employer notice rises to one week per complete year of service after two years, up to 12 weeks.",
      ],
    };
  },
});

export const noticeReplyTemplate = defineTemplate({
  id: "notice_reply",
  name: "Reply to a received notice",
  doc_type: "notice_reply",
  countries: "any",
  description: "Letter acknowledging, disputing or requesting more time to respond to a notice or demand.",
  inputs: z
    .object({
      our_party: party,
      sender: party,
      notice_reference: name,
      notice_date: isoDate,
      position: z.enum(["acknowledge", "dispute", "request_extension"]),
      points: z.array(z.string().trim().min(1).max(2_000)).max(30).default([]),
      extension_days: z.number().int().min(1).max(180).optional(),
      contact_name: name,
      letter_date: isoDate.optional(),
    })
    .strict()
    .refine((i) => i.position !== "request_extension" || i.extension_days !== undefined, {
      message: "extension_days is required when position is request_extension",
      path: ["extension_days"],
    })
    .refine((i) => i.position !== "dispute" || i.points.length > 0, {
      message: "give at least one point when disputing the notice",
      path: ["points"],
    }),
  render(i) {
    const opening: Record<typeof i.position, string> = {
      acknowledge: `We acknowledge receipt of your notice dated ${formatDate(i.notice_date)} (reference ${i.notice_reference}) and are reviewing its contents.`,
      dispute: `We refer to your notice dated ${formatDate(i.notice_date)} (reference ${i.notice_reference}). We do not accept the matters set out in it, for the reasons below.`,
      request_extension: `We refer to your notice dated ${formatDate(i.notice_date)} (reference ${i.notice_reference}). To allow a full response, we request an extension of ${plural(i.extension_days ?? 0, "day")} to the time for responding.`,
    };
    const sections: DraftSection[] = [
      { heading: "Addressee", body: `${partyLine(i.sender)}\nDate: ${i.letter_date ? formatDate(i.letter_date) : "[date]"}` },
      { heading: `Re: Your notice ${i.notice_reference}`, body: opening[i.position] },
    ];
    if (i.points.length) sections.push({ heading: i.position === "dispute" ? "Our position" : "Points", body: i.points.map((p, n) => `${n + 1}. ${p}`).join("\n") });
    sections.push(
      { heading: "Reservation of Rights", body: "Nothing in this letter is an admission of liability, and we reserve all of our rights and remedies." },
      { heading: "Contact", body: `Please direct further correspondence on this matter to ${i.contact_name}.\n\nYours faithfully,\n\n____________________\nFor and on behalf of ${i.our_party.name}` },
    );
    return {
      title: `Response to notice ${i.notice_reference}`,
      sections,
      warnings: [
        "If this notice came from a court, regulator or a lawyer, have counsel review this reply before it is sent; check the response deadline first.",
      ],
    };
  },
});

export const BUILTIN_TEMPLATES: readonly DraftTemplate[] = [
  mutualNdaTemplate,
  employmentAgreementGermanyTemplate,
  employmentAgreementUkTemplate,
  noticeReplyTemplate,
] as DraftTemplate[];

// ---------- registry ----------

export class TemplateRegistry {
  readonly #templates = new Map<string, DraftTemplate>();

  constructor(templates: readonly DraftTemplate[] = BUILTIN_TEMPLATES) {
    for (const t of templates) this.register(t);
  }

  register(template: DraftTemplate): this {
    if (this.#templates.has(template.id)) throw new Error(`Template "${template.id}" is already registered.`);
    this.#templates.set(template.id, template);
    return this;
  }

  get(id: string): DraftTemplate | undefined {
    return this.#templates.get(id);
  }

  supports(template: DraftTemplate, country: string): boolean {
    return template.countries === "any" || template.countries.some((c) => sameCountry(c, country));
  }

  list(filter: { country?: string; doc_type?: DraftDocType } = {}): DraftTemplate[] {
    return [...this.#templates.values()].filter(
      (t) => (!filter.doc_type || t.doc_type === filter.doc_type) && (!filter.country || this.supports(t, filter.country)),
    );
  }

  /** Best template for a document type and country: country-specific first, then generic. */
  find(doc_type: DraftDocType, country: string): DraftTemplate | undefined {
    const candidates = this.list({ doc_type, country });
    return candidates.find((t) => t.countries !== "any") ?? candidates[0];
  }
}

export const DraftRequestSchema = z
  .object({
    template_id: z.string().trim().min(1).optional(),
    doc_type: DraftDocTypeSchema.optional(),
    country: z.string().trim().min(2).max(100),
    inputs: z.record(z.string(), z.unknown()),
    context: ReviewContextSchema.optional(),
  })
  .strict()
  .refine((r) => r.template_id || r.doc_type, { message: "give template_id or doc_type", path: ["template_id"] });
export type DraftRequest = z.input<typeof DraftRequestSchema>;

export function contextNotes(context: ReviewContext | undefined | null): string[] {
  if (!context) return [];
  return [
    ...context.notes,
    ...context.related_documents.map((d) => `Related ${d.doc_type.replace(/_/g, " ")} on file: ${d.title}${d.expiry_date ? ` (expires ${d.expiry_date})` : ""}`),
    ...context.past_advice.map((a) => `Past advice: ${a.title}`),
    ...context.upcoming_deadlines.map((d) => `Deadline ${d.date}: ${d.label} (${d.title})`),
  ];
}

/** Picks a template, validates the inputs against it, and renders the draft. */
export function draftDocument(request: DraftRequest, registry: TemplateRegistry = new TemplateRegistry()): DraftDocument {
  const req = parseOrThrow(DraftRequestSchema, request, "draft request");
  const country = normalizeCountry(req.country);

  let template: DraftTemplate | undefined;
  if (req.template_id) {
    template = registry.get(req.template_id);
    if (!template) throw new DraftReviewValidationError("draft request", [{ path: "template_id", message: `unknown template "${req.template_id}"` }]);
    if (req.doc_type && template.doc_type !== req.doc_type)
      throw new DraftReviewValidationError("draft request", [{ path: "doc_type", message: `template "${template.id}" drafts ${template.doc_type}, not ${req.doc_type}` }]);
  } else {
    template = registry.find(req.doc_type!, country);
    if (!template) throw new DraftReviewValidationError("draft request", [{ path: "country", message: `no ${req.doc_type} template for ${country}` }]);
  }
  if (!registry.supports(template, country)) {
    const supported = template.countries === "any" ? "any country" : template.countries.join(", ");
    throw new DraftReviewValidationError("draft request", [{ path: "country", message: `template "${template.id}" supports ${supported}, not ${country}` }]);
  }

  const inputs = parseOrThrow(template.inputs, req.inputs, "draft inputs", "inputs");
  const rendered = template.render(inputs, { country });
  const text = [rendered.title.toUpperCase(), "", ...rendered.sections.map((s, n) => `${n + 1}. ${s.heading}\n${s.body}`)].join("\n\n");

  return {
    template_id: template.id,
    template_name: template.name,
    doc_type: template.doc_type,
    country,
    title: rendered.title,
    sections: rendered.sections,
    text,
    placeholders: [...new Set(text.match(/\[[^\]\n]+\]/g) ?? [])],
    warnings: rendered.warnings ?? [],
    context_notes: contextNotes(req.context),
    disclaimer: DRAFT_DISCLAIMER,
  };
}
