// Demo data, created through the services themselves so every record is consistent and
// audited. Everything here is sample data: organisations, people and attorneys are
// fictional and marked as samples in the UI. Emails use the reserved .example domain.

import { systemCtx, type Ctx } from "./core.js";
import type { PublicUser } from "./model.js";
import type { Platform } from "./platform.js";

export { DEMO_PASSWORD } from "./runtime.js";
import { DEMO_PASSWORD } from "./runtime.js";

export const DEMO_LOGINS = [
  { role: "customer", email: "ananya@acme.example", name: "Ananya Iyer", note: "Head of HR, Acme Technologies India (business customer)" },
  { role: "customer", email: "katrin@northwind.example", name: "Katrin Vogel", note: "HR Director, Northwind Retail GmbH (second tenant)" },
  { role: "attorney", email: "meera@counsel.example", name: "Adv. Meera Krishnan", note: "Employment & disputes, India" },
  { role: "attorney", email: "rahul@counsel.example", name: "Adv. Rahul Desai", note: "Corporate, tax & contracts, India" },
  { role: "attorney", email: "jonas@counsel.example", name: "Dr. Jonas Becker", note: "Employment & data privacy, Germany" },
  { role: "admin", email: "ops@gld.example", name: "Riya Kapoor", note: "Pynk Admin, GLD operations" },
] as const;

export const SAMPLE_TERMINATION_LETTER = `ACME TECHNOLOGIES INDIA PRIVATE LIMITED
Registered office: 4th Floor, Prestige Tech Park, Bengaluru 560103, Karnataka, India

Date: 2 December 2026

To: Mr. Rohan Mehta
Employee ID: ATI-0417
Designation: Senior Software Engineer

Subject: Termination of employment

Dear Mr. Mehta,

This letter confirms that your employment with Acme Technologies India Private Limited, which began on 1 December 2020, will end with effect from 31 December 2026 due to the restructuring of the Platform Engineering team.

Your final settlement, including salary up to your last working day and encashment of earned leave, will be processed within 30 days of your last working day. Please return all company property to the IT desk before your last working day.

Yours sincerely,
Ananya Iyer
Head of Human Resources`;

export const SAMPLE_VOICE_NOTE = "We need to let go of one of our engineers in Bengaluru because his team is being restructured. He has been with us about six years. What do we owe him and what process do we have to follow?";

const msaText = (renewal: string) => `MASTER SERVICES AGREEMENT

This Master Services Agreement is made between Acme Technologies India Private Limited ("Customer") and CloudNova Hosting Private Limited ("Supplier").

1. Services. Supplier shall provide managed cloud hosting services described in the Order Form.
2. Term and renewal. This Agreement commences on 1 February 2025 and shall automatically renew for successive twelve-month periods on ${renewal} unless either party gives 60 days' prior written notice of non-renewal.
3. Fees. Customer shall pay the fees in the Order Form within 30 days of invoice.
4. Limitation of liability. Supplier's aggregate liability under this Agreement shall not exceed the fees paid in the three months preceding the claim.
5. Data protection. Supplier shall process personal data only on Customer's documented instructions.
6. Governing law. This Agreement shall be governed by the laws of India and the courts at Bengaluru shall have exclusive jurisdiction.`;

const HANDBOOK = `ACME TECHNOLOGIES INDIA - EMPLOYEE HANDBOOK (EXTRACT)

Notice period. Confirmed employees must give, and are entitled to receive, a notice period of 60 days. The company may pay salary in lieu of notice.
Leave encashment. Unused earned leave up to 45 days is encashed on separation.
Grievances. Employees may raise grievances with HR within 30 days.`;

/** The sample attorney network and rate cards (fees are illustrative). Used by the demo and by UAT. */
/** Where each sample attorney practises from, for the region picker. */
const REGIONS: Record<string, string[]> = {
  "att-krishnan": ["Bengaluru"], "att-desai": ["Mumbai"], "att-menon": ["Delhi"], "att-rao": ["Hyderabad"], "att-pillai": ["Chennai"], "att-banerjee": ["Kolkata"], "att-kulkarni": ["Pune"],
  "att-price": ["London"], "att-okafor": ["London"], "att-hughes": ["Manchester"], "att-campbell": ["Edinburgh"], "att-shah": ["Birmingham"],
  "att-becker": ["Munich"], "att-schmidt": ["Berlin"], "att-weber": ["Hamburg"], "att-wagner": ["Frankfurt"], "att-fischer": ["Cologne"],
  "att-ortiz": ["New York"], "att-chen": ["San Francisco"], "att-goldberg": ["Chicago"], "att-tan": ["Singapore"],
  "att-reyes": ["Metro Manila"], "att-santos": ["Cebu"], "att-villanueva": ["Davao"],
  "att-lim": ["Singapore"], "att-aziz": ["Kuala Lumpur"], "att-suwan": ["Bangkok"], "att-nguyen": ["Ho Chi Minh City"], "att-sato": ["Tokyo"],
};

export function seedNetwork(p: Platform): { attorneys: string[]; rateCards: string[] } {
  const before = new Set(p.rates.cards.list().map((c) => c.id));
  const beforeAtt = new Set(p.matching.profiles.list().map((a) => a.id));
  // ------------------------------------------------------------ attorneys (sample profiles)
  const att = (id: string, name: string, email: string, headline: string, countries: string[], areas: string[], languages: string[], credentials: { kind: "bar_admission" | "certification" | "degree"; jurisdiction: string; detail: string; year: number }[], stats: { rating: number; rating_count: number; done: number; onTime: number; first: number }, verified = true) =>
  {
    const regions = REGIONS[id] ?? [];
    const existing = p.matching.profiles.get(id);
    // Idempotent: re-seeding adds new sample attorneys, fills in regions on older records and adds
    // practice areas newly given to a sample profile, in the profile and in the matching record
    // (never removes any, never touches real profiles).
    if (existing) {
      if (!existing.regions?.length && regions.length) p.matching.profiles.put({ ...existing, regions });
      p.matching.addSampleAreas(systemCtx, id, areas as never, headline);
      return;
    }
    p.matching.addProfile(systemCtx, { id, name, email, headline, countries, regions, practice_areas: areas as never, languages, credentials, sample: true }, { rating: stats.rating, rating_count: stats.rating_count, sla_history: { tickets_completed: stats.done, on_time_rate: stats.onTime, avg_first_response_hours: stats.first }, verified });
  };
  att("att-krishnan", "Adv. Meera Krishnan", "meera@counsel.example", "Employment and workplace disputes, Bengaluru", ["India"], ["employment", "disputes"], ["English", "Hindi", "Kannada", "Tamil"], [{ kind: "bar_admission", jurisdiction: "India", detail: "Enrolled, Bar Council of Karnataka", year: 2009 }], { rating: 4.9, rating_count: 41, done: 63, onTime: 0.97, first: 3 });
  att("att-desai", "Adv. Rahul Desai", "rahul@counsel.example", "Corporate, tax and commercial contracts, Mumbai", ["India"], ["corporate", "tax", "contracts", "employment"], ["English", "Hindi", "Marathi", "Gujarati"], [{ kind: "bar_admission", jurisdiction: "India", detail: "Enrolled, Bar Council of Maharashtra & Goa", year: 2012 }], { rating: 4.7, rating_count: 28, done: 39, onTime: 0.92, first: 5 });
  att("att-menon", "Adv. Arjun Menon", "arjun@counsel.example", "Employment, immigration and HR compliance, Delhi", ["India"], ["employment", "immigration"], ["English", "Hindi", "Malayalam"], [{ kind: "bar_admission", jurisdiction: "India", detail: "Enrolled, Bar Council of Delhi", year: 2014 }], { rating: 4.6, rating_count: 17, done: 22, onTime: 0.9, first: 6 });
  att("att-price", "Eleanor Price", "eleanor@counsel.example", "Employment and commercial disputes, London", ["United Kingdom"], ["employment", "contracts", "disputes"], ["English"], [{ kind: "bar_admission", jurisdiction: "England & Wales", detail: "Solicitor of the Senior Courts of England and Wales", year: 2010 }], { rating: 4.8, rating_count: 35, done: 51, onTime: 0.95, first: 4 });
  att("att-becker", "Dr. Jonas Becker", "jonas@counsel.example", "Arbeitsrecht and data protection, Munich", ["Germany"], ["employment", "data_privacy"], ["German", "English"], [{ kind: "bar_admission", jurisdiction: "Germany", detail: "Rechtsanwalt, Rechtsanwaltskammer München", year: 2011 }, { kind: "certification", jurisdiction: "Germany", detail: "Fachanwalt für Arbeitsrecht", year: 2016 }], { rating: 4.8, rating_count: 22, done: 30, onTime: 0.93, first: 5 });
  att("att-ortiz", "Samantha Ortiz", "samantha@counsel.example", "Commercial contracts, IP and immigration, New York", ["United States"], ["contracts", "intellectual_property", "immigration"], ["English", "Spanish"], [{ kind: "bar_admission", jurisdiction: "New York", detail: "Admitted, New York State Bar", year: 2013 }], { rating: 4.7, rating_count: 19, done: 26, onTime: 0.91, first: 6 });
  att("att-tan", "Wei Ling Tan", "weiling@counsel.example", "Corporate and venture financing, Singapore", ["Singapore"], ["corporate", "contracts"], ["English", "Mandarin"], [{ kind: "bar_admission", jurisdiction: "Singapore", detail: "Advocate & Solicitor, Supreme Court of Singapore", year: 2015 }], { rating: 4.5, rating_count: 6, done: 7, onTime: 0.86, first: 8 }, false);

  att("att-rao", "Adv. Priya Rao", "priya@counsel.example", "Employment, commercial contracts and disputes, Hyderabad", ["India"], ["employment", "contracts", "disputes"], ["English", "Hindi", "Telugu"], [{ kind: "bar_admission", jurisdiction: "India", detail: "Enrolled, Bar Council of Telangana", year: 2012 }], { rating: 4.7, rating_count: 24, done: 33, onTime: 0.94, first: 4 });
  att("att-pillai", "Adv. Lakshmi Pillai", "lakshmi@counsel.example", "Employment, contracts and workplace disputes, Chennai", ["India"], ["employment", "contracts", "disputes"], ["English", "Tamil", "Malayalam"], [{ kind: "bar_admission", jurisdiction: "India", detail: "Enrolled, Bar Council of Tamil Nadu & Puducherry", year: 2011 }], { rating: 4.8, rating_count: 31, done: 44, onTime: 0.95, first: 4 });
  att("att-banerjee", "Adv. Sourav Banerjee", "sourav@counsel.example", "Commercial disputes, vendor and supply contracts, Kolkata", ["India"], ["contracts", "disputes", "corporate"], ["English", "Hindi", "Bengali"], [{ kind: "bar_admission", jurisdiction: "India", detail: "Enrolled, Bar Council of West Bengal", year: 2008 }], { rating: 4.6, rating_count: 20, done: 29, onTime: 0.9, first: 6 });
  att("att-kulkarni", "Adv. Nikhil Kulkarni", "nikhil@counsel.example", "Technology contracts, IP and commercial disputes, Pune", ["India"], ["contracts", "disputes", "intellectual_property"], ["English", "Hindi", "Marathi"], [{ kind: "bar_admission", jurisdiction: "India", detail: "Enrolled, Bar Council of Maharashtra & Goa", year: 2016 }], { rating: 4.5, rating_count: 12, done: 16, onTime: 0.92, first: 5 });
  att("att-hughes", "Thomas Hughes", "thomas@counsel.example", "Employment tribunals and commercial contracts, Manchester", ["United Kingdom"], ["employment", "disputes", "contracts"], ["English"], [{ kind: "bar_admission", jurisdiction: "England & Wales", detail: "Solicitor of the Senior Courts of England and Wales", year: 2012 }], { rating: 4.7, rating_count: 26, done: 37, onTime: 0.93, first: 5 });
  att("att-campbell", "Fiona Campbell", "fiona@counsel.example", "Employment and commercial contracts, Edinburgh", ["United Kingdom"], ["employment", "contracts"], ["English"], [{ kind: "bar_admission", jurisdiction: "Scotland", detail: "Solicitor, Law Society of Scotland", year: 2009 }], { rating: 4.8, rating_count: 29, done: 40, onTime: 0.96, first: 4 });
  att("att-shah", "Anika Shah", "anika@counsel.example", "Contracts, corporate and employment, Birmingham", ["United Kingdom"], ["contracts", "corporate", "employment"], ["English", "Gujarati", "Hindi"], [{ kind: "bar_admission", jurisdiction: "England & Wales", detail: "Solicitor of the Senior Courts of England and Wales", year: 2014 }], { rating: 4.6, rating_count: 15, done: 21, onTime: 0.91, first: 5 });
  att("att-okafor", "Daniel Okafor", "daniel@counsel.example", "Commercial disputes, data protection and employment, London", ["United Kingdom"], ["contracts", "disputes", "data_privacy", "employment"], ["English"], [{ kind: "bar_admission", jurisdiction: "England & Wales", detail: "Solicitor of the Senior Courts of England and Wales", year: 2011 }], { rating: 4.7, rating_count: 22, done: 31, onTime: 0.94, first: 4 });
  att("att-schmidt", "Dr. Anna Schmidt", "anna@counsel.example", "Arbeitsrecht and commercial contracts, Berlin", ["Germany"], ["employment", "contracts"], ["German", "English"], [{ kind: "bar_admission", jurisdiction: "Germany", detail: "Rechtsanwältin, Rechtsanwaltskammer Berlin", year: 2010 }, { kind: "certification", jurisdiction: "Germany", detail: "Fachanwältin für Arbeitsrecht", year: 2015 }], { rating: 4.8, rating_count: 27, done: 38, onTime: 0.95, first: 4 });
  att("att-weber", "Lukas Weber", "lukas@counsel.example", "Commercial contracts, disputes and employment, Hamburg", ["Germany"], ["contracts", "disputes", "employment"], ["German", "English"], [{ kind: "bar_admission", jurisdiction: "Germany", detail: "Rechtsanwalt, Hanseatische Rechtsanwaltskammer Hamburg", year: 2013 }], { rating: 4.6, rating_count: 14, done: 19, onTime: 0.9, first: 6 });
  att("att-wagner", "Sophie Wagner", "sophie@counsel.example", "Employment and corporate law, Frankfurt", ["Germany"], ["employment", "corporate"], ["German", "English", "French"], [{ kind: "bar_admission", jurisdiction: "Germany", detail: "Rechtsanwältin, Rechtsanwaltskammer Frankfurt am Main", year: 2012 }], { rating: 4.7, rating_count: 18, done: 25, onTime: 0.92, first: 5 });
  att("att-fischer", "Markus Fischer", "markus@counsel.example", "Employment and data protection, Cologne", ["Germany"], ["employment", "data_privacy"], ["German", "English"], [{ kind: "bar_admission", jurisdiction: "Germany", detail: "Rechtsanwalt, Rechtsanwaltskammer Köln", year: 2015 }], { rating: 4.5, rating_count: 10, done: 13, onTime: 0.89, first: 6 });
  att("att-chen", "Michael Chen", "michael@counsel.example", "Technology contracts and IP, San Francisco", ["United States"], ["contracts", "intellectual_property"], ["English", "Mandarin"], [{ kind: "bar_admission", jurisdiction: "California", detail: "Admitted, State Bar of California", year: 2012 }], { rating: 4.7, rating_count: 21, done: 28, onTime: 0.93, first: 5 });
  att("att-goldberg", "Rachel Goldberg", "rachel@counsel.example", "Employment and commercial contracts, Chicago", ["United States"], ["employment", "contracts"], ["English"], [{ kind: "bar_admission", jurisdiction: "Illinois", detail: "Admitted, Illinois State Bar", year: 2010 }], { rating: 4.6, rating_count: 16, done: 22, onTime: 0.91, first: 5 });
  att("att-reyes", "Atty. Carmela Reyes", "carmela@counsel.example", "Labor and employment, contractor engagements, Makati", ["Philippines"], ["employment", "contracts"], ["English", "Filipino"], [{ kind: "bar_admission", jurisdiction: "Philippines", detail: "Member, Integrated Bar of the Philippines", year: 2011 }], { rating: 4.8, rating_count: 24, done: 33, onTime: 0.94, first: 4 });
  att("att-santos", "Atty. Miguel Santos", "miguel@counsel.example", "Employment, data privacy, commercial contracts and disputes, Cebu", ["Philippines"], ["employment", "data_privacy", "contracts", "disputes"], ["English", "Filipino", "Cebuano"], [{ kind: "bar_admission", jurisdiction: "Philippines", detail: "Member, Integrated Bar of the Philippines", year: 2014 }], { rating: 4.6, rating_count: 12, done: 17, onTime: 0.9, first: 5 });
  att("att-villanueva", "Atty. Andrea Villanueva", "andrea@counsel.example", "Labor relations and corporate compliance, Davao", ["Philippines"], ["employment", "corporate"], ["English", "Filipino", "Cebuano"], [{ kind: "bar_admission", jurisdiction: "Philippines", detail: "Member, Integrated Bar of the Philippines", year: 2013 }], { rating: 4.7, rating_count: 15, done: 20, onTime: 0.92, first: 5 });
  att("att-lim", "Rachel Lim", "rachel.lim@counsel.example", "Employment, contractor engagements and commercial disputes, Singapore", ["Singapore"], ["employment", "contracts", "disputes"], ["English", "Mandarin"], [{ kind: "bar_admission", jurisdiction: "Singapore", detail: "Advocate & Solicitor, Supreme Court of Singapore", year: 2012 }], { rating: 4.7, rating_count: 18, done: 26, onTime: 0.93, first: 4 });
  att("att-aziz", "Nurul Aziz", "nurul@counsel.example", "Employment, debt recovery and commercial contracts, Kuala Lumpur", ["Malaysia"], ["employment", "contracts", "disputes"], ["English", "Malay"], [{ kind: "bar_admission", jurisdiction: "Malaysia", detail: "Advocate & Solicitor, High Court of Malaya", year: 2013 }], { rating: 4.7, rating_count: 15, done: 21, onTime: 0.92, first: 5 });
  att("att-suwan", "Pimchanok Suwan", "pimchanok@counsel.example", "Labour law, contracts and commercial disputes, Bangkok", ["Thailand"], ["employment", "contracts", "disputes"], ["Thai", "English"], [{ kind: "bar_admission", jurisdiction: "Thailand", detail: "Licensed lawyer, Lawyers Council of Thailand", year: 2011 }], { rating: 4.6, rating_count: 14, done: 19, onTime: 0.91, first: 5 });
  att("att-nguyen", "Nguyen Thu Ha", "thuha@counsel.example", "Labour, foreign investment and commercial disputes, Ho Chi Minh City", ["Vietnam"], ["employment", "contracts", "disputes", "corporate"], ["Vietnamese", "English"], [{ kind: "bar_admission", jurisdiction: "Vietnam", detail: "Lawyer, Ho Chi Minh City Bar Association", year: 2012 }], { rating: 4.7, rating_count: 16, done: 22, onTime: 0.92, first: 4 });
  att("att-sato", "Kenji Sato", "kenji@counsel.example", "Employment, freelance engagements and commercial disputes, Tokyo", ["Japan"], ["employment", "contracts", "disputes"], ["Japanese", "English"], [{ kind: "bar_admission", jurisdiction: "Japan", detail: "Bengoshi, Daini Tokyo Bar Association", year: 2010 }], { rating: 4.8, rating_count: 20, done: 28, onTime: 0.95, first: 4 });
  // ------------------------------------------------------------ rate cards (sample fees)
  const rc = (country: string, legal_area: string, matter_type: string, complexity: "standard" | "complex", fee: number, currency: string, sla: number, tax: number, scope: string) =>
    // Never overwrite a fee an admin has already set.
    p.rates.cards.list({ ref: `${country}|${legal_area}|${matter_type}|${complexity}` })[0] ?? p.rates.upsert(systemCtx, { country, legal_area: legal_area as never, matter_type: matter_type as never, complexity, fee_minor: fee * 100, currency, sla_hours: sla, tax_percent: tax, scope });
  rc("India", "employment", "document_review", "standard", 15_000, "INR", 72, 18, "Review of the employment document and facts, written opinion on obligations and next steps, one follow-up call (30 min).");
  rc("India", "employment", "document_review", "complex", 25_000, "INR", 96, 18, "As standard, plus analysis of statutory dues, risk of claims and a draft communication to the employee.");
  rc("India", "employment", "question_review", "standard", 12_000, "INR", 72, 18, "Written answer to one employment question with the applicable law and practical next steps.");
  rc("India", "*", "consultation", "standard", 10_000, "INR", 72, 18, "60-minute consultation with a written summary of advice.");
  rc("India", "corporate", "document_review", "standard", 30_000, "INR", 120, 18, "Review of one corporate document (up to 30 pages) with a marked-up copy and issues list.");
  rc("India", "contracts", "contract_review", "standard", 20_000, "INR", 96, 18, "Clause-by-clause review against your playbook with redlines and a negotiation note.");
  rc("India", "contracts", "question_review", "standard", 12_000, "INR", 72, 18, "Written answer on one contract question, with recommended wording where useful.");
  rc("India", "disputes", "notice_response", "complex", 35_000, "INR", 48, 18, "Assessment of the notice, response strategy and a draft reply ready to send.");
  rc("United Kingdom", "employment", "document_review", "standard", 450, "GBP", 72, 20, "Review and written opinion on the employment document and facts.");
  rc("United Kingdom", "contracts", "contract_review", "standard", 650, "GBP", 96, 20, "Contract review with redlines and a negotiation note.");
  rc("United Kingdom", "disputes", "notice_response", "complex", 900, "GBP", 48, 20, "Assessment of the claim or notice and a draft response.");
  rc("Germany", "employment", "question_review", "standard", 450, "EUR", 72, 19, "Schriftliche Einschätzung zu einer arbeitsrechtlichen Frage (written opinion).");
  rc("Germany", "employment", "document_review", "standard", 600, "EUR", 72, 19, "Review of the document and a written opinion, including works-council steps.");
  rc("Germany", "data_privacy", "notice_response", "complex", 950, "EUR", 48, 19, "Response strategy and draft reply to a data-protection authority.");
  rc("United States", "contracts", "contract_review", "standard", 900, "USD", 96, 0, "Contract review with redlines and an issues memo.");
  rc("United States", "intellectual_property", "question_review", "standard", 700, "USD", 72, 0, "Written answer on one IP question.");
  rc("Philippines", "employment", "drafting", "standard", 25_000, "PHP", 96, 12, "Review and finalisation of an employment or contractor agreement, with a compliance note on wages, benefits and classification.");
  rc("Philippines", "employment", "question_review", "standard", 15_000, "PHP", 72, 12, "Written answer to one labor or employment question under Philippine law.");
  rc("Philippines", "*", "drafting", "standard", 20_000, "PHP", 72, 12, "Review and finalisation of a demand letter or reply to a legal notice.");
  rc("Singapore", "employment", "drafting", "standard", 1_500, "SGD", 96, 9, "Review and finalisation of an employment or contractor agreement, with a compliance note.");
  rc("Singapore", "*", "drafting", "standard", 1_200, "SGD", 72, 9, "Review and finalisation of a letter of demand or reply to a legal notice.");
  rc("Malaysia", "employment", "drafting", "standard", 3_500, "MYR", 96, 8, "Review and finalisation of an employment or contractor agreement, with a compliance note.");
  rc("Malaysia", "*", "drafting", "standard", 2_500, "MYR", 72, 8, "Review and finalisation of a letter of demand or reply to a legal notice.");
  rc("Thailand", "employment", "drafting", "standard", 25_000, "THB", 96, 7, "Review and finalisation of an employment or contractor agreement, with a compliance note.");
  rc("Thailand", "*", "drafting", "standard", 18_000, "THB", 72, 7, "Review and finalisation of a demand letter or reply to a legal notice.");
  rc("Vietnam", "employment", "drafting", "standard", 600, "USD", 96, 10, "Review and finalisation of a labour or service contract, with a compliance note.");
  rc("Vietnam", "*", "drafting", "standard", 400, "USD", 72, 10, "Review and finalisation of a demand letter or reply to a legal notice.");
  rc("Japan", "employment", "drafting", "standard", 150_000, "JPY", 96, 10, "Review and finalisation of an employment or freelance agreement, with a compliance note.");
  rc("Japan", "*", "drafting", "standard", 100_000, "JPY", 72, 10, "Review and finalisation of a demand notice or reply to a legal notice.");
  rc("*", "*", "consultation", "standard", 400, "USD", 72, 0, "60-minute consultation with a written summary of advice.");

  return { attorneys: p.matching.profiles.list().map((a) => a.id).filter((id) => !beforeAtt.has(id)), rateCards: p.rates.cards.list().map((c) => c.id).filter((id) => !before.has(id)) };
}

export async function seedDemo(p: Platform): Promise<void> {
  // Demo tenants, logins and sample data never go into a production database.
  if (p.runtime.production) throw new Error("Demo data cannot be loaded in production mode (GLD_MODE=production).");
  if (p.db.meta("seeded")) return;
  const now = p.now();
  const day = 86_400_000;
  const iso = (offsetDays: number) => new Date(now.getTime() + offsetDays * day).toISOString();

  // Dates relative to today so renewals and deadlines stay current whenever the demo is seeded.
  const renewal = new Date(now.getTime() + 75 * day);
  const noticeBy = new Date(renewal.getTime() - 60 * day);
  const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

  // ------------------------------------------------------------ organisations
  p.orgs.put({ id: "org-acme", name: "Acme Technologies India Pvt Ltd", type: "business", country: "India", entities: ["Acme Technologies India Private Limited"], sample: true, created_at: iso(-200) });
  p.orgs.put({ id: "org-northwind", name: "Northwind Retail GmbH", type: "business", country: "Germany", entities: ["Northwind Retail GmbH"], sample: true, created_at: iso(-150) });
  p.subscriptions.put({ id: "sub-acme", org_id: "org-acme", plan: "business_pro", status: "active", seats: 10, price_minor: 4_900_00, currency: "INR", interval: "month", started_at: iso(-200), renews_at: iso(17) });
  p.subscriptions.put({ id: "sub-northwind", org_id: "org-northwind", plan: "business_essentials", status: "active", seats: 5, price_minor: 149_00, currency: "EUR", interval: "month", started_at: iso(-150), renews_at: iso(9) });

  seedNetwork(p);

  // ------------------------------------------------------------ users
  const mk = (u: { id: string; email: string; name: string; role: "customer" | "attorney" | "admin"; org_id?: string; attorney_id?: string; title?: string }): PublicUser =>
    p.auth.createUser({ id: u.id, email: u.email, name: u.name, role: u.role, org_id: u.org_id ?? null, org_role: u.org_id ? "owner" : null, attorney_id: u.attorney_id ?? null, title: u.title ?? null, password: DEMO_PASSWORD });
  const ananya = mk({ id: "usr-ananya", email: "ananya@acme.example", name: "Ananya Iyer", role: "customer", org_id: "org-acme", title: "Head of HR" });
  const katrin = mk({ id: "usr-katrin", email: "katrin@northwind.example", name: "Katrin Vogel", role: "customer", org_id: "org-northwind", title: "HR Director" });
  const meera = mk({ id: "usr-meera", email: "meera@counsel.example", name: "Adv. Meera Krishnan", role: "attorney", attorney_id: "att-krishnan" });
  const rahul = mk({ id: "usr-rahul", email: "rahul@counsel.example", name: "Adv. Rahul Desai", role: "attorney", attorney_id: "att-desai" });
  const jonas = mk({ id: "usr-jonas", email: "jonas@counsel.example", name: "Dr. Jonas Becker", role: "attorney", attorney_id: "att-becker" });
  mk({ id: "usr-arjun", email: "arjun@counsel.example", name: "Adv. Arjun Menon", role: "attorney", attorney_id: "att-menon" });
  mk({ id: "usr-eleanor", email: "eleanor@counsel.example", name: "Eleanor Price", role: "attorney", attorney_id: "att-price" });
  mk({ id: "usr-samantha", email: "samantha@counsel.example", name: "Samantha Ortiz", role: "attorney", attorney_id: "att-ortiz" });
  mk({ id: "usr-ops", email: "ops@gld.example", name: "Riya Kapoor", role: "admin", title: "GLD Operations" });
  void meera;
  const asUser = (u: PublicUser): Ctx => ({ user: u });

  // ------------------------------------------------------------ documents
  const acme = asUser(ananya);
  await p.vault.upload(acme, "org-acme", { title: "Master Services Agreement: CloudNova Hosting", filename: "CloudNova-MSA-2025.txt", text: msaText(longDate(renewal)), country: "India" }, { sample: true });
  await p.vault.upload(acme, "org-acme", { title: "Employee handbook (extract)", filename: "Acme-Handbook-2026.txt", text: HANDBOOK, country: "India", doc_type: "policy" }, { sample: true });

  // ------------------------------------------------------------ matter 1: paid ticket, in progress (Acme · contracts)
  const m1 = await p.matters.create(acme, { description: "Our cloud hosting supplier CloudNova wants to raise fees by 25% at the February renewal of our master services agreement. Can we refuse, and what notice do we have to give in India?", channel: "web" });
  await p.matters.answer(acme, m1.id, { answers: { paper: "Theirs" } }).catch(() => undefined);
  await p.matters.analyse(acme, m1.id);
  const q1 = await p.rates.quote(acme, p.matters.get(acme, m1.id), "att-desai");
  const t1 = await p.tickets.open(acme, q1.id);
  await p.tickets.pay(acme, t1.ticket.id, { scenario: "succeed" });
  const rahulCtx = asUser(rahul);
  await p.tickets.acknowledge(rahulCtx, t1.ticket.id, { confidentiality: true, conflict: false });
  await p.tickets.start(rahulCtx, t1.ticket.id);
  await p.tickets.message(rahulCtx, t1.ticket.id, { body: `Thanks, Ananya. I've read the MSA summary. Clause 2 lets you give 60 days' written notice of non-renewal before the ${longDate(renewal)} renewal, so the notice must reach CloudNova by ${longDate(noticeBy)} at the latest — please confirm whether any notice has gone out.` });
  await p.tickets.message(acme, t1.ticket.id, { body: "No notice yet. Procurement only received the price-increase email last week." });

  // ------------------------------------------------------------ matter 2: quote accepted, payment pending (Acme · corporate)
  const m2 = await p.matters.create(acme, { description: "We are raising a seed round from two angel investors and need the shareholders' agreement reviewed before signing. The investors want a board seat and veto rights. Company is incorporated in India.", channel: "web" });
  await p.matters.analyse(acme, m2.id);
  const q2 = await p.rates.quote(acme, p.matters.get(acme, m2.id), "att-desai");
  await p.tickets.open(acme, q2.id);

  // ------------------------------------------------------------ matter 3: resolved and closed (Northwind · Germany)
  const nw = asUser(katrin);
  const m3 = await p.matters.create(nw, { description: "We want to change shift patterns at our Munich warehouse from January. Do we need to consult the works council in Germany, and what happens if we don't?", channel: "web" });
  await p.matters.analyse(nw, m3.id);
  const q3 = await p.rates.quote(nw, p.matters.get(nw, m3.id), "att-becker");
  const t3 = await p.tickets.open(nw, q3.id);
  await p.tickets.pay(nw, t3.ticket.id, { scenario: "succeed" });
  const jonasCtx = asUser(jonas);
  await p.tickets.acknowledge(jonasCtx, t3.ticket.id, { confidentiality: true, conflict: false });
  await p.tickets.start(jonasCtx, t3.ticket.id);
  await p.tickets.requestInfo(jonasCtx, t3.ticket.id, { body: "Is there an existing works agreement (Betriebsvereinbarung) on working time at the Munich site? Please upload it if so." });
  await p.tickets.message(nw, t3.ticket.id, { body: "Yes, a 2022 agreement on shift scheduling exists. Uploading it now." });
  await p.tickets.attach(nw, t3.ticket.id, { title: "Works agreement on shift scheduling (2022)", filename: "BV-Schichtplanung-2022.txt", text: "Betriebsvereinbarung Schichtplanung (sample). Changes to shift patterns require co-determination with the works council and four weeks' notice to employees." });
  await p.tickets.resolve(jonasCtx, t3.ticket.id, {
    summary: "Shift-pattern changes need the works council's agreement before they take effect.",
    advice: "Changing the start and end of daily working time and the distribution of hours across the week is subject to co-determination under § 87(1) No. 2 BetrVG, and your 2022 works agreement adds a four-week notice period. Present the proposal to the works council now, negotiate an amendment to the 2022 agreement, and only roll out the new shifts once it is signed (or the conciliation committee has decided).",
    caveats: ["Based on the 2022 works agreement provided; check for any company-level agreement that overrides it."],
    follow_up_recommended: false,
  });
  await p.tickets.close(nw, t3.ticket.id);

  // ------------------------------------------------------------ an admin note on the paid tickets
  p.audit.record(systemCtx, "platform.seeded", { type: "platform", id: "seed" }, "Demo data created (sample organisations, attorneys, rate cards, documents, matters and tickets).", null);
  p.db.setMeta("seeded", now.toISOString());
}
