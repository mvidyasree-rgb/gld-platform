// DocumentVaultService v1: the organisation's legal record.
//
// Content is encrypted at rest (AES-256-GCM). Each document is also filed in the
// `doc_vault` module (by the organisation's entity) with its metadata and deadlines only,
// never its text. Access: the organisation's members, admins, and attorneys the
// document was shared with through a paid ticket. Downloads go through short-lived signed
// URLs. Every read, share and upload is audited.

import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { DocVault, DocType, VaultAdvice } from "../../doc_vault/index.js";
import { AuditService, GldError, assertOrgAccess, parse, requireUser, type Ctx } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import type { ContractTerms, GldDocument, Organisation } from "../model.js";
import type { Secrets } from "../secrets.js";

import { VAULT_CONTRACT, VAULT_VERSION, UploadSchema, DocumentContextInputSchema, type UploadInput, type DocumentContext, type DocumentContextOutput } from "../contracts.js";
type DocumentContextInput = z.input<typeof DocumentContextInputSchema>;
export { VAULT_CONTRACT, VAULT_VERSION, UploadSchema };
export type { UploadInput };

const MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const DATE_RE = `(\\d{1,2}(?:st|nd|rd|th)? (?:${MONTHS}),? \\d{4}|\\d{4}-\\d{2}-\\d{2})`;
const toIso = (d: string): string | null => {
  const t = Date.parse(d.replace(/(\d)(st|nd|rd|th)/, "$1") + (/^\d{4}-/.test(d) ? "" : " UTC"));
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};

/** Key contract terms, by pattern. Null when not found; never guessed. */
export function extractTerms(text: string): ContractTerms {
  const find = (re: RegExp) => text.match(re)?.[1]?.trim().replace(/\s+/g, " ") ?? null;
  const governing = find(/govern(?:ed|ing)\s+by\s+(?:and construed in accordance with\s+)?the\s+laws?\s+of\s+([A-Z][A-Za-z ,&]+?)(?:[.;\n]| and )/);
  const renewal = find(new RegExp(`renew\\w*[^.]{0,80}?(?:on|from)\\s+${DATE_RE}`, "i"));
  const expiry = find(new RegExp(`(?:expir\\w*|end\\w*|terminat\\w*)\\s+(?:on|at)\\s+${DATE_RE}`, "i"));
  const notice = find(/(\d+\s*(?:days?|weeks?|months?)['’]?\s*(?:prior\s+)?(?:written\s+)?notice)/i);
  const cap = find(/(?:liability|aggregate liability)[^.]{0,80}?(?:shall not exceed|limited to|capped at)\s+([^.;\n]{3,80})/i);
  const auto = /automatically\s+renew|auto-?renew/i.test(text) ? true : /renew/i.test(text) ? false : null;
  const parties = [...text.matchAll(/\b([A-Z][A-Za-z&.\- ]{2,60}?(?:Ltd|Limited|GmbH|SAS|LLC|Inc\.?|Pte\.? Ltd|Private Limited|PLC|B\.V\.))\b/g)].map((m) => m[1]!.trim());
  return {
    governing_law: governing,
    renewal_date: renewal ? toIso(renewal) : null,
    expiry_date: expiry ? toIso(expiry) : null,
    notice_period: notice,
    liability_cap: cap,
    auto_renewal: auto,
    parties: [...new Set(parties)].slice(0, 4),
  };
}

function classify(title: string, text: string): string {
  const t = `${title}\n${text.slice(0, 3_000)}`.toLowerCase();
  if (/termination of employment|employment[^.]{0,40}will end|notice of termination|(?:termination|dismissal) letter|letter of (?:termination|dismissal)|your employment[^.]{0,120}(?:is (?:hereby )?terminated|has been terminated|will be terminated with effect)/.test(t)) return "termination_letter";
  if (/employment (agreement|contract)|offer letter/.test(t)) return "employment_contract";
  if (/non-disclosure|confidentiality agreement|\bnda\b/.test(t)) return "nda";
  // A contract names itself in its title or opening; its jurisdiction clause mentions courts too.
  const head = `${title}\n${text.slice(0, 600)}`.toLowerCase();
  if (/\b(agreement|contract)\b|master services|terms and conditions/.test(head) && !/claim form|summons|\bplaintiff\b|\bpetitioner\b/.test(head)) return "contract";
  if (/claim form|summons|tribunal|\bin the [a-z ]{0,30}court\b|court of [a-z]+ at|\bplaintiff\b|\bpetitioner\b/.test(t)) return "court_filing";
  if (/regulator|supervisory authority|commissioner|authority/.test(t) && /notice|request|investigation/.test(t)) return "regulator_correspondence";
  if (/policy/.test(t)) return "policy";
  if (/agreement|contract|terms and conditions|master services/.test(t)) return "contract";
  return "other";
}
const VAULT_TYPE: Record<string, DocType> = { termination_letter: "other", employment_contract: "employment_contract", nda: "nda", court_filing: "court_filing", regulator_correspondence: "regulator_correspondence", policy: "policy", contract: "contract", other: "other", opinion: "other" };
export const DOC_KIND_LABELS: Record<string, string> = {
  termination_letter: "Termination letter", employment_contract: "Employment contract", nda: "NDA", court_filing: "Court filing", regulator_correspondence: "Regulator correspondence", policy: "Policy", contract: "Contract", other: "Document", opinion: "Attorney opinion",
};

export type PublicDocument = Omit<GldDocument, "content_enc">;
const strip = ({ content_enc: _c, ...d }: GldDocument): PublicDocument => d;

export class DocumentVaultService {
  readonly contract = VAULT_CONTRACT;
  readonly docs: Repo<GldDocument>;
  constructor(
    db: GldDatabase,
    private readonly vault: DocVault,
    private readonly secrets: Secrets,
    private readonly audit: AuditService,
    private readonly orgs: Repo<Organisation>,
    private readonly now: () => Date,
  ) {
    this.docs = db.table<GldDocument>("documents", (d) => ({ org_id: d.org_id, ref: d.matter_id, status: d.doc_type, owner_id: d.uploaded_by }));
  }

  async upload(ctx: Ctx, orgId: string, input: UploadInput, options: { sample?: boolean } = {}): Promise<PublicDocument> {
    assertOrgAccess(ctx, orgId);
    const org = this.orgs.get(orgId);
    if (!org) throw new GldError("not_found", "Organisation not found.");
    const data = parse(UploadSchema, input, "document");
    const text = data.text.trim();
    if (text.length < 1) throw new GldError("validation", "The document is empty or its text could not be read.");
    const doc_type = data.doc_type ?? classify(data.title, text);
    const terms = extractTerms(text);
    const entity = org.entities[0] ?? org.name;
    const record = await this.vault.addDocument({
      title: data.title,
      entity,
      country: data.country ?? org.country,
      doc_type: VAULT_TYPE[doc_type] ?? "other",
      // No `content`: the text is kept only encrypted (content_enc below). GLD never reads it back
      // from doc_vault; search, reading, downloads and AI context all decrypt content_enc.
      ...(data.counterparty ?? terms.parties.find((p) => p !== entity) ? { counterparty: (data.counterparty ?? terms.parties.find((p) => p !== entity))! } : {}),
      ...(terms.expiry_date ? { expiry_date: terms.expiry_date } : {}),
      deadlines: terms.renewal_date ? [{ label: "Renewal", date: terms.renewal_date, type: "renewal_notice" }] : [],
      tags: [doc_type, ...(data.matter_id ? [`matter:${data.matter_id}`] : [])],
    });
    const doc: GldDocument = {
      id: randomUUID(),
      org_id: orgId,
      matter_id: data.matter_id,
      title: data.title,
      filename: data.filename,
      mime_type: data.mime_type,
      size_bytes: data.size_bytes ?? Buffer.byteLength(text),
      doc_type,
      country: data.country ?? null,
      entity,
      counterparty: data.counterparty ?? null,
      sha256: createHash("sha256").update(text).digest("hex"),
      content_enc: this.secrets.encrypt(text),
      uploaded_by: ctx.user?.id ?? "system",
      shared_with_attorneys: [],
      terms,
      vault_record_id: record.id,
      sample: options.sample ?? false,
      created_at: this.now().toISOString(),
    };
    this.docs.put(doc);
    this.audit.record(ctx, "document.uploaded", { type: "document", id: doc.id, label: doc.title }, `${DOC_KIND_LABELS[doc_type] ?? "Document"} uploaded (${doc.size_bytes} bytes, encrypted).`, orgId);
    return strip(doc);
  }

  /** Delete a customer's document (and its search record). Refused once shared with an attorney. */
  async remove(ctx: Ctx, id: string): Promise<void> {
    const doc = this.#readable(ctx, id);
    const u = requireUser(ctx);
    if (u.role !== "customer" && u.role !== "admin") throw new GldError("forbidden", "Only the customer can remove their documents.");
    if (doc.shared_with_attorneys.length) throw new GldError("conflict", "This document has been shared with an attorney, so it is kept on the record.");
    if (doc.vault_record_id) await this.vault.remove(doc.vault_record_id);
    this.docs.delete(doc.id);
    this.audit.record(ctx, "document.removed", { type: "document", id: doc.id, label: doc.title }, "Document removed by the customer before analysis.", doc.org_id);
  }

  /**
   * Whether an attorney may still read a matter's documents (set by the platform to the ticket
   * rule: a paid ticket of theirs on the matter, until 7 days after it closes). Checked on every read.
   */
  attorneyGate: (attorneyId: string, matterId: string) => boolean = () => true;
  #attorneyMay(attorneyId: string, doc: GldDocument): boolean {
    return doc.shared_with_attorneys.includes(attorneyId) && !!doc.matter_id && this.attorneyGate(attorneyId, doc.matter_id);
  }

  /** Throws not_found when the caller may not see the document. */
  #readable(ctx: Ctx, id: string): GldDocument {
    const doc = this.docs.get(id);
    if (!doc) throw new GldError("not_found", "Document not found.");
    const u = requireUser(ctx);
    const ok = u.role === "admin" || (u.role === "customer" && u.org_id === doc.org_id) || (u.role === "attorney" && !!u.attorney_id && this.#attorneyMay(u.attorney_id, doc));
    if (!ok) throw new GldError("not_found", "Document not found.");
    return doc;
  }

  get(ctx: Ctx, id: string): PublicDocument {
    return strip(this.#readable(ctx, id));
  }

  /** Decrypted text, audited. */
  content(ctx: Ctx, id: string): { document: PublicDocument; text: string } {
    const doc = this.#readable(ctx, id);
    this.audit.record(ctx, "document.viewed", { type: "document", id: doc.id, label: doc.title }, "Document content opened.", doc.org_id);
    return { document: strip(doc), text: this.secrets.decrypt(doc.content_enc) };
  }

  /**
   * Contract operation "context": the text and key facts of documents for the other AI modules,
   * with the same access check as reading a document. Missing or unreadable ids are skipped.
   */
  context(ctx: Ctx, input: DocumentContextInput): DocumentContextOutput {
    const { ids } = parse(DocumentContextInputSchema, input, "document context input");
    const documents: DocumentContext[] = [];
    for (const id of ids) {
      let doc: GldDocument;
      try {
        doc = this.#readable(ctx, id);
      } catch {
        continue;
      }
      documents.push({ id: doc.id, title: doc.title, doc_type: doc.doc_type, country: doc.country, text: this.secrets.decrypt(doc.content_enc) });
    }
    return { provenance: { engine: "rules", label: "Document vault (decrypted for analysis)", verified: true }, documents };
  }

  list(ctx: Ctx, query: { org_id?: string; matter_id?: string; q?: string } = {}): PublicDocument[] {
    const u = requireUser(ctx);
    let rows: GldDocument[];
    if (u.role === "customer") rows = this.docs.list({ org_id: u.org_id! });
    else if (u.role === "attorney") rows = this.docs.list().filter((d) => !!u.attorney_id && this.#attorneyMay(u.attorney_id, d));
    else rows = this.docs.list(query.org_id ? { org_id: query.org_id } : {});
    if (query.matter_id) rows = rows.filter((d) => d.matter_id === query.matter_id);
    if (query.q) {
      const words = query.q.toLowerCase().split(/\s+/).filter(Boolean);
      rows = rows.filter((d) => {
        const hay = `${d.title} ${d.filename} ${d.doc_type} ${d.counterparty ?? ""} ${d.terms.parties.join(" ")} ${this.secrets.decrypt(d.content_enc)}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    return rows.reverse().map(strip);
  }

  /** Attorneys can read documents shared through their paid ticket only. */
  share(ctx: Ctx, docIds: string[], attorneyId: string): void {
    for (const id of docIds) {
      const doc = this.docs.get(id);
      if (!doc) continue;
      assertOrgAccess(ctx, doc.org_id);
      if (!doc.shared_with_attorneys.includes(attorneyId)) {
        doc.shared_with_attorneys.push(attorneyId);
        this.docs.put(doc);
        this.audit.record(ctx, "document.shared", { type: "document", id: doc.id, label: doc.title }, `Shared with attorney ${attorneyId} for a paid ticket.`, doc.org_id);
      }
    }
  }

  /**
   * Withdraws an attorney's access to these documents, e.g. when their ticket is reassigned. Access
   * is checked on every read (#readable, list, signed downloads), so it ends immediately.
   */
  unshare(ctx: Ctx, docIds: string[], attorneyId: string, reason: string): void {
    for (const id of docIds) {
      const doc = this.docs.get(id);
      if (!doc) continue;
      assertOrgAccess(ctx, doc.org_id);
      if (!doc.shared_with_attorneys.includes(attorneyId)) continue;
      doc.shared_with_attorneys = doc.shared_with_attorneys.filter((a) => a !== attorneyId);
      this.docs.put(doc);
      this.audit.record(ctx, "document.unshared", { type: "document", id: doc.id, label: doc.title }, `Access withdrawn from attorney ${attorneyId}: ${reason}.`, doc.org_id);
    }
  }

  /** A download URL valid for `ttlSeconds` for this user only. */
  signedUrl(ctx: Ctx, id: string, ttlSeconds = 300): { url: string; expires_at: string } {
    const doc = this.#readable(ctx, id);
    const exp = Math.floor(this.now().getTime() / 1000) + ttlSeconds;
    const path = `/files/${doc.id}`;
    const sig = this.secrets.sign(path, exp, ctx.user!.id);
    return { url: `${path}?exp=${exp}&sig=${sig}`, expires_at: new Date(exp * 1000).toISOString() };
  }

  download(ctx: Ctx, id: string, exp: number, sig: string): { filename: string; mime_type: string; text: string } {
    const u = requireUser(ctx);
    if (!this.secrets.verify(`/files/${id}`, exp, u.id, sig, Math.floor(this.now().getTime() / 1000))) throw new GldError("forbidden", "This download link is invalid or has expired.");
    const { document, text } = this.content(ctx, id);
    return { filename: document.filename, mime_type: document.mime_type, text };
  }

  /** Upcoming renewals and expiries for the organisation's documents. */
  alerts(ctx: Ctx, orgId: string, withinDays = 120): { document_id: string; title: string; label: string; date: string; days: number }[] {
    assertOrgAccess(ctx, orgId);
    const today = this.now().getTime();
    const out: { document_id: string; title: string; label: string; date: string; days: number }[] = [];
    for (const d of this.docs.list({ org_id: orgId })) {
      for (const [label, date] of [["Renewal", d.terms.renewal_date], ["Expiry", d.terms.expiry_date]] as const) {
        if (!date) continue;
        const days = Math.ceil((Date.parse(date) - today) / 86_400_000);
        if (days >= 0 && days <= withinDays) out.push({ document_id: d.id, title: d.title, label, date, days });
      }
    }
    return out.sort((a, b) => a.days - b.days);
  }

  /**
   * Final attorney opinions recorded in doc_vault for the organisation. `recordIds` are the advice
   * records produced by the organisation's own tickets (TicketService.adviceRecordIds): records are
   * selected by id, never by the organisation's name, which is free text and not unique.
   */
  async advice(ctx: Ctx, orgId: string, recordIds: ReadonlySet<string>): Promise<VaultAdvice[]> {
    assertOrgAccess(ctx, orgId);
    if (!this.orgs.get(orgId) || !recordIds.size) return [];
    const all = await this.vault.advice();
    return all.filter((a) => recordIds.has(a.id)).reverse();
  }
}
