// Law source watcher. Every official page or PDF cited by the Singapore knowledge base is fetched
// on a schedule (weekly by default), and its text is compared with the last reviewed version.
// A difference is never applied to the knowledge base automatically: it opens a review item
// for an admin, and until it is reviewed, answers that cite an affected provision say that the
// official source changed and may be out of date. A link that stops working is flagged the same way.
//
// No LLM is involved and nothing is sent anywhere: the watcher only reads public government pages.

import { createHash } from "node:crypto";
import { GldError, parse, requireRole, systemCtx, type AuditService, type Ctx } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import { loadSgKnowledge } from "../knowledge/sg_kb.js";
import type { NotificationService } from "./notifications.js";
import { z } from "zod";

export const SOURCE_WATCH_INTERVAL_DAYS = 7;
/** Consecutive failed fetches before a source is reported as broken (one failure is often a blip). */
export const SOURCE_WATCH_FAILURES_BEFORE_ALERT = 2;
const MAX_TEXT = 400_000;
const SAMPLE_LINES = 25;

/** unreadable: the page shows its text only with JavaScript, so it is listed for a manual check. */
export type SourceWatchStatus = "new" | "ok" | "changed" | "broken" | "unreadable";

export interface SourceChange {
  detected_at: string;
  previous_hash: string;
  new_hash: string;
  /** Sentences in the new version that were not in the reviewed one (HTML pages only). */
  added: string[];
  /** Sentences in the reviewed version that are gone (HTML pages only). */
  removed: string[];
  added_count: number;
  removed_count: number;
  /** For a PDF only the file can be compared, not its text. */
  previous_size: number;
  new_size: number;
}

export interface WatchedSource {
  id: string;
  url: string;
  /** Where the link ends up after redirects, when different. */
  final_url: string | null;
  /** Knowledge-base provisions that cite this source. */
  provisions: { id: string; pack: string; title: string }[];
  kind: "html" | "pdf" | null;
  status: SourceWatchStatus;
  /** The reviewed (accepted) version. */
  hash: string | null;
  text: string | null;
  size: number;
  baseline_at: string | null;
  last_checked_at: string | null;
  last_result: string | null;
  failures: number;
  change: SourceChange | null;
  /** The unreviewed new version, kept so that accepting the change can make it the new baseline. */
  pending_text: string | null;
  pending_size: number;
  last_review: { by: string; at: string; decision: ReviewDecision; note: string } | null;
}

export type ReviewDecision = "knowledge_base_updated" | "no_legal_change" | "link_fixed";

export interface FetchedSource {
  status: number;
  url: string;
  contentType: string;
  body: Buffer;
}
export type SourceFetcher = (url: string) => Promise<FetchedSource>;

const ReviewSchema = z
  .object({
    decision: z.enum(["knowledge_base_updated", "no_legal_change", "link_fixed"]),
    note: z.string().trim().min(3).max(1_000),
  })
  .strict();

export const defaultFetcher: SourceFetcher = async (url) => {
  const r = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
    headers: { "user-agent": "GLD-source-watch/1.0 (checks official law sources for changes)", accept: "text/html,application/pdf;q=0.9,*/*;q=0.5" },
  });
  return { status: r.status, url: r.url, contentType: r.headers.get("content-type") ?? "", body: Buffer.from(await r.arrayBuffer()) };
};

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-" };

/** Below this many characters of readable text, a page is treated as one that can't be compared automatically. */
export const MIN_READABLE_CHARS = 200;
/** An <article> is used only if it holds at least this much text (some sites mark a small banner as an article). */
const MIN_ARTICLE_CHARS = 500;

/**
 * The readable text of a page, as sentences. Uses the page's <main> (or <article>) when it has
 * one with real content, so that site menus and banners ("scheduled maintenance ...") don't count
 * as changes; otherwise the whole page.
 */
export function pageText(html: string): string {
  const pick = (tag: string) => {
    const a = html.search(new RegExp(`<${tag}\\b`, "i"));
    const b = html.toLowerCase().lastIndexOf(`</${tag}>`);
    return a >= 0 && b > a ? html.slice(a, b) : null;
  };
  for (const [tag, min] of [["main", MIN_READABLE_CHARS], ["article", MIN_ARTICLE_CHARS]] as const) {
    const part = pick(tag);
    if (part === null) continue;
    const t = clean(part);
    if (t.length >= min) return t;
  }
  return clean(html);
}

/** The readable text of a whole page (menus included), one block per line. */
export const htmlText = (html: string): string => clean(html, Infinity);

function clean(part: string, max = MAX_TEXT): string {
  return part
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?(p|div|li|tr|td|th|h[1-6]|br|section|ul|ol|table|dd|dt)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? (e.startsWith("#") && /^#\d+$/.test(e) ? String.fromCharCode(Number(e.slice(1))) : m))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, max);
}

const sentences = (text: string) => new Set(text.split(/\n|(?<=[.;:!?])\s+(?=[A-Z0-9("])/).map((s) => s.trim()).filter((s) => s.length > 2));

function diff(previous: string, next: string) {
  const a = sentences(previous), b = sentences(next);
  const added = [...b].filter((s) => !a.has(s)), removed = [...a].filter((s) => !b.has(s));
  return { added: added.slice(0, SAMPLE_LINES), removed: removed.slice(0, SAMPLE_LINES), added_count: added.length, removed_count: removed.length };
}

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const sourceId = (url: string) => `src-${sha(url).slice(0, 16)}`;

export interface SourceAlert {
  status: "changed" | "broken";
  since: string;
  note: string;
}

export class SourceWatchService {
  readonly sources: Repo<WatchedSource>;
  #running: Promise<SourceWatchRun> | null = null;
  #lastRun: SourceWatchRun | null = null;

  constructor(
    db: GldDatabase,
    private readonly deps: { audit: AuditService; notifications: NotificationService; admins: () => { id: string }[]; now: () => Date; fetcher?: SourceFetcher },
  ) {
    this.sources = db.table<WatchedSource>("source_watch", (s) => ({ status: s.status, ref: s.url }));
  }

  /** Adds every source the knowledge base cites (new ones start with no baseline) and refreshes which provisions cite each one. */
  sync(): WatchedSource[] {
    const byUrl = new Map<string, WatchedSource["provisions"]>();
    for (const p of loadSgKnowledge(this.deps.now()).provisions) {
      if (!p.url) continue;
      const list = byUrl.get(p.url) ?? [];
      list.push({ id: p.id, pack: p.pack, title: p.title });
      byUrl.set(p.url, list);
    }
    const out: WatchedSource[] = [];
    for (const [url, provisions] of byUrl) {
      const existing = this.sources.get(sourceId(url));
      const row: WatchedSource = existing
        ? { ...existing, provisions }
        : { id: sourceId(url), url, final_url: null, provisions, kind: null, status: "new", hash: null, text: null, size: 0, baseline_at: null, last_checked_at: null, last_result: null, failures: 0, change: null, pending_text: null, pending_size: 0, last_review: null };
      out.push(this.sources.put(row));
    }
    return out;
  }

  /** Sources due a check: never checked, or last checked at least `intervalDays` ago. */
  due(intervalDays = SOURCE_WATCH_INTERVAL_DAYS): WatchedSource[] {
    const cutoff = this.deps.now().getTime() - intervalDays * 86_400_000 + 3_600_000; // an hour's slack for a daily timer
    return this.sync().filter((s) => !s.last_checked_at || Date.parse(s.last_checked_at) <= cutoff);
  }

  get running(): boolean {
    return this.#running !== null;
  }

  get lastRun(): SourceWatchRun | null {
    return this.#lastRun;
  }

  /** Checks the sources that are due (or all of them with `all`). Only one run at a time. */
  run(opts: { all?: boolean; concurrency?: number } = {}): Promise<SourceWatchRun> {
    if (this.#running) return this.#running;
    this.#running = this.#run(opts).finally(() => (this.#running = null));
    return this.#running;
  }

  async #run({ all = false, concurrency = 4 }: { all?: boolean; concurrency?: number }): Promise<SourceWatchRun> {
    const started = this.deps.now().toISOString();
    const queue = all ? this.sync() : this.due();
    const result: SourceWatchRun = { started_at: started, finished_at: started, checked: 0, unchanged: 0, baselines: 0, changed: [], broken: [], unreadable: [], errors: 0 };
    let i = 0;
    const worker = async () => {
      while (i < queue.length) {
        const s = queue[i++]!;
        const outcome = await this.check(s.id);
        result.checked++;
        if (outcome === "unchanged") result.unchanged++;
        else if (outcome === "baseline") result.baselines++;
        else if (outcome === "changed") result.changed.push(s.url);
        else if (outcome === "broken") result.broken.push(s.url);
        else if (outcome === "unreadable") result.unreadable.push(s.url);
        else result.errors++;
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    result.finished_at = this.deps.now().toISOString();
    this.#lastRun = result;
    this.deps.audit.record(systemCtx, "source_watch.run", { type: "source_watch", id: "all", label: "Law sources" }, `${result.checked} checked: ${result.unchanged} unchanged, ${result.baselines} first versions recorded, ${result.changed.length} changed, ${result.broken.length} not reachable, ${result.unreadable.length} to check by hand, ${result.errors} temporary errors.`, null);
    return result;
  }

  /** Fetches one source and compares it with its reviewed version. */
  async check(id: string): Promise<"unchanged" | "baseline" | "changed" | "broken" | "unreadable" | "error"> {
    const s = this.sources.get(id);
    if (!s) throw new GldError("not_found", "No such source.");
    const now = this.deps.now().toISOString();
    let got: FetchedSource;
    try {
      got = await (this.deps.fetcher ?? defaultFetcher)(s.url);
    } catch (e) {
      return this.#failed(s, now, `Could not reach the page (${e instanceof Error ? e.message.slice(0, 120) : "network error"}).`);
    }
    if (got.status < 200 || got.status >= 300) {
      return this.#failed(s, now, got.status === 404 || got.status === 410 ? `The page is gone (HTTP ${got.status}): the source may have moved or been withdrawn.` : `HTTP ${got.status}.`);
    }
    const pdf = /pdf/i.test(got.contentType) || got.body.subarray(0, 5).toString("latin1") === "%PDF-";
    const text = pdf ? null : pageText(got.body.toString("utf8"));
    const hash = pdf ? sha(got.body) : sha(text!);
    const size = pdf ? got.body.length : text!.length;
    const base: WatchedSource = { ...s, kind: pdf ? "pdf" : "html", final_url: got.url && got.url !== s.url ? got.url : null, last_checked_at: now, failures: 0 };

    if (!pdf && size < MIN_READABLE_CHARS) {
      // Nothing to compare: the text is drawn in the browser. Listed for a person to check, never an alert in answers.
      this.sources.put({ ...base, status: "unreadable", hash: null, text: null, size, baseline_at: null, change: null, pending_text: null, pending_size: 0, last_result: "The page shows its text only with JavaScript, so it can't be compared automatically. Check it by hand." });
      return "unreadable";
    }
    if (!s.hash) {
      this.sources.put({ ...base, status: "ok", hash, text, size, baseline_at: now, last_result: "First version recorded." });
      return "baseline";
    }
    if (hash === s.hash) {
      // Same as the reviewed version: any earlier difference or outage was temporary, so nothing stays open.
      this.sources.put({ ...base, status: "ok", change: null, pending_text: null, pending_size: 0, last_result: "Unchanged." });
      return "unchanged";
    }
    if (s.change && s.change.new_hash === hash) {
      this.sources.put({ ...base, status: "changed", last_result: "Changed, awaiting review." });
      return "changed";
    }
    const d = text !== null && s.text !== null ? diff(s.text, text) : { added: [], removed: [], added_count: 0, removed_count: 0 };
    if (text !== null && s.text !== null && d.added_count === 0 && d.removed_count === 0) {
      // Only spacing or order changed: not a change of content. The new text becomes the baseline.
      this.sources.put({ ...base, status: "ok", hash, text, size, baseline_at: now, last_result: "Formatting changed only; no sentence added or removed." });
      return "unchanged";
    }
    const change: SourceChange = { detected_at: s.change?.detected_at ?? now, previous_hash: s.hash, new_hash: hash, ...d, previous_size: s.size, new_size: size };
    this.sources.put({ ...base, status: "changed", change, pending_text: text, pending_size: size, last_result: "Changed, awaiting review." });
    if (!s.change) await this.#alert(s, "changed", pdf ? `The PDF file changed (${s.size} to ${size} bytes).` : `${d.added_count} sentence(s) added and ${d.removed_count} removed.`);
    return "changed";
  }

  async #failed(s: WatchedSource, now: string, why: string) {
    const failures = s.failures + 1;
    const broken = failures >= SOURCE_WATCH_FAILURES_BEFORE_ALERT;
    this.sources.put({ ...s, failures, last_checked_at: now, last_result: why, status: broken ? "broken" : s.status });
    if (broken && s.status !== "broken") await this.#alert(s, "broken", why);
    return broken ? ("broken" as const) : ("error" as const);
  }

  async #alert(s: WatchedSource, kind: "changed" | "broken", detail: string) {
    const affected = s.provisions.map((p) => p.id).join(", ");
    const title = kind === "changed" ? "A law source changed" : "A law source is not reachable";
    const body = `${s.url}\n${detail}\nCited by: ${affected}. Answers citing these provisions now warn that they may be out of date until the change is reviewed.`;
    this.deps.audit.record(systemCtx, `source_watch.${kind}`, { type: "source_watch", id: s.id, label: s.url }, `${detail} Cited by ${affected}.`, null);
    for (const a of this.deps.admins()) await this.deps.notifications.notify({ user_id: a.id, org_id: null, kind: `source_watch.${kind}`, title, body, link: "#/law-sources" });
  }

  /**
   * An admin records the outcome after looking at the change: the knowledge base was updated, the
   * change has no legal effect, or the link was fixed. The current version becomes the reviewed one.
   */
  review(ctx: Ctx, id: string, input: unknown): WatchedSource {
    const u = requireRole(ctx, "admin");
    const r = parse(ReviewSchema, input, "review");
    const s = this.sources.get(id);
    if (!s) throw new GldError("not_found", "No such source.");
    if (s.status !== "changed" && s.status !== "broken") throw new GldError("conflict", "This source has no change or problem to review.");
    if (s.status === "broken" && r.decision !== "link_fixed") throw new GldError("validation", "A source that can't be reached is closed with \"link fixed\", after the knowledge base link is corrected.");
    if (s.status === "changed" && r.decision === "link_fixed") throw new GldError("validation", "A changed source is closed with \"knowledge base updated\" or \"no legal change\".");
    const at = this.deps.now().toISOString();
    const accepted: WatchedSource =
      s.status === "changed" && s.change
        ? { ...s, hash: s.change.new_hash, text: s.pending_text, size: s.pending_size, baseline_at: at }
        : // A fixed link starts again from a fresh first version at its next check.
          { ...s, hash: null, text: null, size: 0, baseline_at: null, failures: 0, last_checked_at: null };
    const row = this.sources.put({ ...accepted, status: s.status === "broken" ? "new" : "ok", change: null, pending_text: null, pending_size: 0, last_review: { by: u.name, at, decision: r.decision, note: r.note } });
    this.deps.audit.record(ctx, "source_watch.reviewed", { type: "source_watch", id: s.id, label: s.url }, `${r.decision.replace(/_/g, " ")}: ${r.note}`, null);
    return row;
  }

  /** Open alerts by URL, for answers: a cited provision whose source changed or broke is flagged. */
  alerts(): Map<string, SourceAlert> {
    const out = new Map<string, SourceAlert>();
    for (const s of this.sources.list()) {
      if (s.status === "changed" && s.change) out.set(s.url, { status: "changed", since: s.change.detected_at.slice(0, 10), note: `The official source changed on ${s.change.detected_at.slice(0, 10)} and the change has not been reviewed yet, so this provision may be out of date.` });
      else if (s.status === "broken") out.set(s.url, { status: "broken", since: (s.last_checked_at ?? "").slice(0, 10), note: `The official source could not be reached on ${(s.last_checked_at ?? "").slice(0, 10)}; it may have moved or been withdrawn, so this provision may be out of date.` });
    }
    return out;
  }

  /** The admin view: every source without its stored text. */
  overview() {
    const list = this.sync().map(({ text, pending_text, ...rest }) => ({ ...rest, has_text: text !== null }));
    const order: Record<SourceWatchStatus, number> = { changed: 0, broken: 1, unreadable: 2, new: 3, ok: 4 };
    list.sort((a, b) => order[a.status] - order[b.status] || a.url.localeCompare(b.url));
    const counts: Record<SourceWatchStatus, number> = { changed: 0, broken: 0, unreadable: 0, new: 0, ok: 0 };
    for (const s of list) counts[s.status]++;
    return { interval_days: SOURCE_WATCH_INTERVAL_DAYS, running: this.running, last_run: this.#lastRun, counts, sources: list };
  }
}

export interface SourceWatchRun {
  started_at: string;
  finished_at: string;
  checked: number;
  unchanged: number;
  baselines: number;
  changed: string[];
  broken: string[];
  unreadable: string[];
  errors: number;
}
