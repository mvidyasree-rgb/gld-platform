// AttorneyMatchingService v1 and the verified attorney directory.
//
// Profiles (credentials, verification, practice areas) live in GLD. The matching itself is
// the `attorney_escalation` module's scorer, fed through a directory that only lists
// verified, active attorneys, so an unverified profile can never be matched or assigned.
// Customers see the top three recommendations only.

import { z } from "zod";
import { AttorneySchema, EscalationError, type Attorney, type AttorneyDirectory, type AttorneyInput, type AttorneyMatch, type EscalationService, type LegalArea } from "../../attorney_escalation/index.js";
import { AuditService, GldError, parse, requireRole, type Ctx, type ServiceContract } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import { LEGAL_AREA_LABELS, type AttorneyProfile, type GldLegalArea } from "../model.js";

export const MATCHING_VERSION = "attorney_matching@1.0.0";

/** GLD's eight legal areas onto the escalation module's six. */
export const ESCALATION_AREA: Record<GldLegalArea, LegalArea> = {
  employment: "employment",
  contracts: "contracts",
  intellectual_property: "intellectual_property",
  data_privacy: "privacy",
  disputes: "litigation_regulatory",
  corporate: "general",
  tax: "general",
  immigration: "general",
};

/** SQLite directory for the escalation module. Lists verified, active attorneys only. */
export class VerifiedAttorneyDirectory implements AttorneyDirectory {
  readonly records: Repo<Attorney>;
  constructor(
    db: GldDatabase,
    private readonly profiles: Repo<AttorneyProfile>,
  ) {
    this.records = db.table<Attorney>("esc_attorneys");
  }
  #verified(a: Attorney): boolean {
    return a.active && this.profiles.get(a.id)?.verification.status === "verified";
  }
  async list(): Promise<Attorney[]> {
    return this.records.list().filter((a) => this.#verified(a));
  }
  async get(id: string): Promise<Attorney | undefined> {
    const a = this.records.get(id);
    return a && this.#verified(a) ? a : undefined;
  }
  async adjustOpenTickets(id: string, delta: number): Promise<void> {
    const a = this.records.get(id);
    if (!a) throw new GldError("not_found", `Attorney ${id} not found.`);
    a.availability.open_tickets = Math.max(0, a.availability.open_tickets + delta);
    this.records.put(a);
  }
}

export interface Recommendation {
  attorney_id: string;
  name: string;
  headline: string;
  sample: boolean;
  countries: string[];
  practice_areas: string[];
  languages: string[];
  rating: number | null;
  rating_count: number;
  on_time_rate: number;
  availability: string;
  credentials: AttorneyProfile["credentials"];
  /** Cities or states the attorney practises from. */
  regions: string[];
  /** Where the attorney is admitted to practise. */
  jurisdictions: string[];
  qualification: string | null;
  years_experience: number | null;
  score: number;
  reasons: string[];
}

export const MatchInputSchema = z.object({ country: z.string().trim().min(2).max(100), legal_area: z.enum(Object.keys(LEGAL_AREA_LABELS) as [GldLegalArea, ...GldLegalArea[]]), region: z.string().trim().min(1).max(100).optional(), language: z.string().max(50).optional() }).strict();

/** How many matches a customer sees. */
export const MATCH_LIMIT = 6;

export const MATCHING_CONTRACT: ServiceContract = {
  name: "AttorneyMatchingService",
  version: MATCHING_VERSION,
  description: "Ranks verified attorneys by jurisdiction, region, practice area, availability, rating and SLA history; returns up to six with a match percentage.",
  operations: { recommend: { input: MatchInputSchema as never, output: "Recommendation[]" } },
};

export const ProfileInputSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(200),
    email: z.email(),
    headline: z.string().trim().max(300).default(""),
    countries: z.array(z.string().trim().min(2).max(100)).min(1),
    regions: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
    practice_areas: z.array(z.enum(Object.keys(LEGAL_AREA_LABELS) as [GldLegalArea, ...GldLegalArea[]])).min(1),
    languages: z.array(z.string().max(50)).default(["English"]),
    credentials: z.array(z.object({ kind: z.enum(["bar_admission", "certification", "degree"]), jurisdiction: z.string().max(100), detail: z.string().max(300), year: z.number().int().min(1950).max(2100) })).default([]),
    max_open_tickets: z.number().int().min(1).max(100).default(8),
    payout_share_percent: z.number().min(0).max(100).default(80),
    sample: z.boolean().default(false),
  })
  .strict();

export class AttorneyMatchingService {
  readonly contract = MATCHING_CONTRACT;
  readonly profiles: Repo<AttorneyProfile>;
  readonly directory: VerifiedAttorneyDirectory;
  #escalation: EscalationService | null = null;

  constructor(
    db: GldDatabase,
    private readonly audit: AuditService,
    private readonly now: () => Date,
  ) {
    this.profiles = db.table<AttorneyProfile>("attorney_profiles", (p) => ({ status: p.verification.status }));
    this.directory = new VerifiedAttorneyDirectory(db, this.profiles);
  }
  attach(escalation: EscalationService): void {
    this.#escalation = escalation;
  }

  /** Admin: add an attorney (pending verification until checked). */
  addProfile(ctx: Ctx, input: z.input<typeof ProfileInputSchema>, extra: Partial<Pick<AttorneyInput, "rating" | "rating_count" | "sla_history">> & { verified?: boolean } = {}): AttorneyProfile {
    if (!ctx.system) requireRole(ctx, "admin");
    const d = parse(ProfileInputSchema, input, "attorney profile");
    if (this.profiles.get(d.id)) throw new GldError("conflict", `Attorney ${d.id} already exists.`);
    // One profile per email, whichever path adds it (Add attorney, Create user, CLI, data loaders).
    const same = this.profiles.list().find((a) => a.email.toLowerCase() === d.email.toLowerCase());
    if (same) throw new GldError("conflict", `A lawyer profile already exists for ${d.email.toLowerCase()}: ${same.name} (${same.id}, verification ${same.verification.status}). No profile was created. Review the existing profile in Attorneys instead of adding another.`);
    const profile: AttorneyProfile = {
      id: d.id,
      name: d.name,
      email: d.email.toLowerCase(),
      sample: d.sample,
      countries: d.countries,
      regions: d.regions,
      practice_areas: d.practice_areas,
      languages: d.languages,
      headline: d.headline,
      credentials: d.credentials,
      verification: extra.verified ? { status: "verified", checked_at: this.now().toISOString(), checked_by: "GLD admin", note: "Credentials checked." } : { status: "pending", checked_at: null, checked_by: null, note: null },
      payout_share_percent: d.payout_share_percent,
    };
    this.profiles.put(profile);
    const record: AttorneyInput = {
      id: d.id,
      name: d.name,
      countries: d.countries,
      legal_areas: [...new Set(d.practice_areas.map((a) => ESCALATION_AREA[a]))],
      languages: d.languages,
      active: true,
      ...(extra.rating !== undefined ? { rating: extra.rating, rating_count: extra.rating_count ?? 1 } : {}),
      availability: { status: "available", open_tickets: 0, max_open_tickets: d.max_open_tickets },
      ...(extra.sla_history ? { sla_history: extra.sla_history } : {}),
    };
    // Parse so defaults (empty SLA history, no ratings) are filled in: matching reads them.
    this.directory.records.put(AttorneySchema.parse(record) as Attorney);
    this.audit.record(ctx, "attorney.added", { type: "attorney", id: d.id, label: d.name }, `Added to the directory (${profile.verification.status}).`, null);
    return profile;
  }

  /**
   * System only (UAT data top-up): adds practice areas to a sample profile and to its matching
   * record, which is what attorney matching reads. Never removes areas. Returns true if anything changed.
   */
  addSampleAreas(ctx: Ctx, id: string, areas: GldLegalArea[], headline: string): boolean {
    if (!ctx.system) throw new GldError("forbidden", "Only the platform can update sample profiles.");
    const p = this.profiles.get(id);
    if (!p?.sample) return false;
    let changed = false;
    const newAreas = areas.filter((a) => !p.practice_areas.includes(a));
    if (newAreas.length) {
      this.profiles.put({ ...p, practice_areas: [...p.practice_areas, ...newAreas], headline });
      changed = true;
    }
    const rec = this.directory.records.get(id);
    if (rec) {
      const wanted = [...new Set([...p.practice_areas, ...newAreas].map((a) => ESCALATION_AREA[a]))];
      const missing = wanted.filter((a) => !rec.legal_areas.includes(a));
      if (missing.length) {
        this.directory.records.put({ ...rec, legal_areas: [...rec.legal_areas, ...missing] });
        changed = true;
      }
    }
    if (changed) this.audit.record(ctx, "attorney.areas_added", { type: "attorney", id, label: p.name }, `Sample profile practice areas: ${[...p.practice_areas, ...newAreas].join(", ")}.`, null);
    return changed;
  }

  verify(ctx: Ctx, id: string, decision: "verified" | "rejected", note: string): AttorneyProfile {
    const u = requireRole(ctx, "admin");
    const p = this.profiles.get(id);
    if (!p) throw new GldError("not_found", "Attorney not found.");
    p.verification = { status: decision, checked_at: this.now().toISOString(), checked_by: u.name, note: note || null };
    this.profiles.put(p);
    this.audit.record(ctx, `attorney.${decision}`, { type: "attorney", id, label: p.name }, note || `Marked ${decision}.`, null);
    return p;
  }

  setAvailability(ctx: Ctx, id: string, status: "available" | "limited" | "unavailable"): void {
    const u = requireRole(ctx, "attorney", "admin");
    if (u.role === "attorney" && u.attorney_id !== id) throw new GldError("forbidden", "You can only change your own availability.");
    const a = this.directory.records.get(id);
    if (!a) throw new GldError("not_found", "Attorney not found.");
    a.availability.status = status;
    this.directory.records.put(a);
    this.audit.record(ctx, "attorney.availability", { type: "attorney", id, label: a.name }, `Availability set to ${status}.`, null);
  }

  list(): (AttorneyProfile & { stats: Attorney | null })[] {
    return this.profiles.list().map((p) => ({ ...p, stats: this.directory.records.get(p.id) ?? null }));
  }

  async recommend(input: z.input<typeof MatchInputSchema>): Promise<Recommendation[]> {
    const d = parse(MatchInputSchema, input, "match request");
    if (!this.#escalation) throw new GldError("unavailable", "Matching is not ready.");
    let matches: AttorneyMatch[] = [];
    try {
      matches = await this.#escalation.matchAttorneys({ country: d.country, legal_area: ESCALATION_AREA[d.legal_area], limit: 10, ...(d.language ? { language: d.language } : {}) });
    } catch (error) {
      // "No match" is a normal outcome; anything else is a bug and must not pass silently as "no attorneys".
      if (!(error instanceof EscalationError && error.code === "no_match")) console.error("Attorney matching failed:", error);
      matches = [];
    }
    // Prefer attorneys who list the exact GLD practice area (e.g. tax within "general"), then the region asked for.
    const region = d.region?.toLowerCase();
    const ranked = matches
      .map((m) => {
        const p = this.profiles.get(m.attorney.id)!;
        const exact = p.practice_areas.includes(d.legal_area);
        const inRegion = !region || (p.regions ?? []).some((r) => r.toLowerCase() === region);
        // Outside the chosen region still qualifies (admitted nationally) but matches less well.
        const score = Math.max(1, Math.min(99, Math.round(m.score) - (inRegion ? 0 : 8)));
        return { m, p, score, exact, inRegion };
      })
      .filter((x) => x.exact || ESCALATION_AREA[d.legal_area] !== "general")
      .sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.inRegion) - Number(a.inRegion) || b.score - a.score)
      .slice(0, MATCH_LIMIT);
    const year = this.now().getUTCFullYear();
    return ranked.map(({ m, p, score, exact, inRegion }) => {
      const bars = p.credentials.filter((c) => c.kind === "bar_admission");
      const first = bars.length ? Math.min(...bars.map((c) => c.year)) : null;
      return {
      attorney_id: p.id,
      name: p.name,
      headline: p.headline,
      sample: p.sample,
      countries: p.countries,
      practice_areas: p.practice_areas.map((a) => LEGAL_AREA_LABELS[a]),
      languages: p.languages,
      rating: m.attorney.rating ?? null,
      rating_count: m.attorney.rating_count,
      on_time_rate: m.attorney.sla_history?.on_time_rate ?? 0,
      availability: m.attorney.availability.status,
      credentials: p.credentials,
      regions: p.regions ?? [],
      jurisdictions: [...new Set(bars.map((c) => c.jurisdiction))],
      qualification: bars[0]?.detail ?? p.credentials[0]?.detail ?? null,
      years_experience: first ? Math.max(0, year - first) : null,
      score,
      reasons: [
        `Admitted in ${d.country}`,
        ...(exact ? [`Practises ${LEGAL_AREA_LABELS[d.legal_area].toLowerCase()} law`] : []),
        ...(d.region ? [inRegion ? `Based in ${d.region}` : `Not based in ${d.region}; advises nationally`] : []),
        ...m.reasons.slice(1, 3),
      ],
    };
    });
  }

  /** Countries with a verified attorney for this practice area, for the country picker. */
  countries(area: GldLegalArea): string[] {
    const esc = ESCALATION_AREA[area];
    const ok = (p: AttorneyProfile) => p.verification.status === "verified" && (p.practice_areas.includes(area) || p.practice_areas.some((a) => ESCALATION_AREA[a] === esc && esc !== "general"));
    return [...new Set(this.profiles.list().filter(ok).flatMap((p) => p.countries))].sort();
  }

  /** Regions (cities or states) of verified attorneys in a country, for the region picker. */
  regions(country: string, area: GldLegalArea): string[] {
    const esc = ESCALATION_AREA[area];
    return [...new Set(this.profiles.list().filter((p) => p.verification.status === "verified" && p.countries.includes(country) && (p.practice_areas.includes(area) || p.practice_areas.some((a) => ESCALATION_AREA[a] === esc && esc !== "general"))).flatMap((p) => p.regions ?? []))].sort();
  }
}
