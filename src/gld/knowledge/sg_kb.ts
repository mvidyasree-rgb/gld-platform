// Read-only loader for the Singapore knowledge packs (src/gld/knowledge/sg/*.json) with a status
// for every provision, so verified, unverified and out-of-date content are never confused.
//
// Used in customer answers for Singapore matters (approved by the stakeholder, 2026-12-17):
// searchSgKnowledge finds the provisions relevant to a question, and the answer cites them. No
// provision has been reviewed by a Singapore lawyer, and answers say so. Also backs the admin
// review view (GET /admin/knowledge/sg) and the lawyer review checklist.
//
// Status rules (evidence only, nothing inferred):
//   lawyer_reviewed      verification.lawyer_reviewed.status is "yes" AND names a reviewer AND a date
//   not_yet_in_force     effective_from is after today
//   reverify             the source check is missing, or older than LAW_REVERIFY_AFTER_DAYS (180)
//   expired              valid_until (when a pack gives one) is before today
//   source_checked       source and link checked recently, no lawyer review (most provisions)

import { readFileSync } from "node:fs";
import { LAW_REVERIFY_AFTER_DAYS, needsReverification } from "../services/country_law.js";

export const SG_PACKS = ["cpf_payroll", "employment_terms", "pdpa", "termination", "work_passes"] as const;

export type SgProvisionStatus = "lawyer_reviewed" | "source_checked" | "reverify" | "not_yet_in_force" | "expired";

interface RawCheck { status?: string; on?: string | null; reviewer?: string | null; citation?: string | null }
interface RawProvision {
  id: string;
  title: string;
  rule: string;
  basis: string;
  url: string;
  effective_from: string | null;
  valid_until?: string | null;
  legal_status?: string;
  keywords?: string[];
  verification: { source_checked: RawCheck; link_checked: RawCheck; section_cited: RawCheck; lawyer_reviewed: RawCheck };
}
interface RawPack { topic: string; source_checked_on: string; legal_status: string; provisions: RawProvision[] }

export interface SgProvision {
  id: string;
  pack: string;
  topic: string;
  title: string;
  basis: string;
  /** The rule as written in the pack (plain-language summary of the source). */
  rule: string;
  keywords: string[];
  url: string;
  effective_from: string | null;
  valid_until: string | null;
  source_checked_on: string | null;
  link_checked: string | null;
  section_cited: string | null;
  lawyer_reviewed: { reviewer: string; on: string } | null;
  status: SgProvisionStatus;
  /** Why the status was given, in plain words. */
  status_note: string;
  legal_status: string;
}

const packs = new Map<string, RawPack>();
function readPack(name: string): RawPack {
  let p = packs.get(name);
  if (!p) packs.set(name, (p = JSON.parse(readFileSync(new URL(`./sg/${name}.json`, import.meta.url), "utf8")) as RawPack));
  return p;
}

const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

export function classifyProvision(p: RawProvision, packCheckedOn: string | null, now: Date): Pick<SgProvision, "status" | "status_note" | "lawyer_reviewed"> {
  const lr = p.verification.lawyer_reviewed;
  // A review counts only with evidence: who reviewed it and when.
  const reviewed = lr.status === "yes" && lr.reviewer && lr.on ? { reviewer: lr.reviewer, on: lr.on } : null;
  const checkedOn = p.verification.source_checked.status === "yes" ? (p.verification.source_checked.on ?? packCheckedOn) : null;
  if (p.valid_until && day(p.valid_until) < now.getTime()) return { status: "expired", status_note: `No longer valid after ${p.valid_until}; do not use until re-verified.`, lawyer_reviewed: reviewed };
  if (p.effective_from && day(p.effective_from) > now.getTime()) return { status: "not_yet_in_force", status_note: `Announced, not yet in force (from ${p.effective_from}).`, lawyer_reviewed: reviewed };
  if (needsReverification(checkedOn, now)) return { status: "reverify", status_note: checkedOn ? `Source last checked ${checkedOn}, more than ${LAW_REVERIFY_AFTER_DAYS} days ago.` : "Source not checked.", lawyer_reviewed: reviewed };
  if (reviewed) return { status: "lawyer_reviewed", status_note: `Reviewed by ${reviewed.reviewer} on ${reviewed.on}.`, lawyer_reviewed: reviewed };
  return { status: "source_checked", status_note: `Source checked ${checkedOn}; not reviewed by a qualified Singapore lawyer.`, lawyer_reviewed: null };
}

export function loadSgKnowledge(now: Date = new Date()): { provisions: SgProvision[]; counts: Record<SgProvisionStatus, number> } {
  const provisions: SgProvision[] = [];
  for (const pack of SG_PACKS) {
    const raw = readPack(pack);
    for (const p of raw.provisions) {
      const v = p.verification;
      provisions.push({
        id: p.id,
        pack,
        topic: raw.topic,
        title: p.title,
        basis: p.basis,
        rule: p.rule,
        keywords: p.keywords ?? [],
        url: p.url,
        effective_from: p.effective_from ?? null,
        valid_until: p.valid_until ?? null,
        source_checked_on: v.source_checked.status === "yes" ? (v.source_checked.on ?? raw.source_checked_on) : null,
        link_checked: v.link_checked.status === "ok" ? (v.link_checked.on ?? null) : null,
        section_cited: v.section_cited.status === "yes" ? (v.section_cited.citation ?? null) : null,
        legal_status: p.legal_status ?? raw.legal_status,
        ...classifyProvision(p, raw.source_checked_on, now),
      });
    }
  }
  const counts: Record<SgProvisionStatus, number> = { lawyer_reviewed: 0, source_checked: 0, reverify: 0, not_yet_in_force: 0, expired: 0 };
  for (const p of provisions) counts[p.status]++;
  return { provisions, counts };
}

// ---------------------------------------------------------------- retrieval for answers

export interface SgMatch {
  provision: SgProvision;
  score: number;
  /** The pack keywords that matched the question. */
  matched: string[];
}

/** Keywords that are only a number, an amount or a period ("14 days", "2027", "22,500") never match on their own. */
const WEAK = /^(\$?[\d,.]+%?|\d+\s*(days?|weeks?|months?|years?)|one month|1 week|age)$/;
/** Words too general to say which provision applies (every Singapore employment question has them). */
const GENERIC = new Set(["singapore", "employment", "employee", "employees", "employer", "employers", "notice", "breach", "in lieu", "salary", "pay", "work", "contract", "data", "fine", "law", "act", "company", "worker", "workers", "staff", "hire", "hiring"]);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The Singapore provisions relevant to a question: a provision matches when one of its keywords
 * appears in the text as a whole word or phrase. Rarer keywords count for more (a keyword in many
 * provisions says little about which one applies). At least one specific (not number-only) keyword
 * must match. Expired provisions are never returned. Deterministic and offline.
 */
export function searchSgKnowledge(text: string, now: Date = new Date(), limit = 5): SgMatch[] {
  const { provisions } = loadSgKnowledge(now);
  const hay = ` ${text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ")} `;
  const df = new Map<string, number>();
  for (const p of provisions) for (const k of new Set(p.keywords.map((x) => x.toLowerCase()))) df.set(k, (df.get(k) ?? 0) + 1);
  const matches: SgMatch[] = [];
  for (const p of provisions) {
    if (p.status === "expired") continue;
    const matched = [...new Set(p.keywords.map((x) => x.toLowerCase()))].filter((k) => !GENERIC.has(k) && new RegExp(`(^|[^a-z0-9])${escape(k)}([^a-z0-9]|$)`).test(hay));
    if (!matched.some((k) => !WEAK.test(k))) continue;
    // Phrases ("salary in lieu", "notify pdpc") are stronger evidence than single words.
    const weight = (k: string) => (WEAK.test(k) ? 0.25 : k.includes(" ") ? 1.5 : 1);
    const score = matched.reduce((s, k) => s + weight(k) * Math.log(1 + provisions.length / (df.get(k) ?? 1)), 0);
    matches.push({ provision: p, score, matched });
  }
  return matches.sort((a, b) => b.score - a.score || a.provision.id.localeCompare(b.provision.id)).slice(0, limit);
}
