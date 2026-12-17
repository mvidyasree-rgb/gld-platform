// Law source watcher: the official sources cited by the Singapore knowledge base are checked for
// changes; a change opens a review item for admins and, until reviewed, answers citing the affected
// provision warn that it may be out of date. Nothing is fetched from the internet here: a fake
// fetcher stands in for the government websites.
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer, sourceWatchEnabled } from "../src/gld/server.js";
import { DEMO_PASSWORD, seedDemo } from "../src/gld/seed.js";
import { loadSgKnowledge, searchSgKnowledge } from "../src/gld/knowledge/sg_kb.js";
import { pageText, SOURCE_WATCH_INTERVAL_DAYS, type FetchedSource } from "../src/gld/services/source_watch.js";
import { createTestCustomer } from "./helpers/accounts.js";

const START = new Date("2026-12-17T09:00:00Z");
const DAY = 86_400_000;
const PW = "a long test password for law sources";
const NOTICE_Q = "What is the notice period for an employee resigning in Singapore?";

/** A fake web: every knowledge-base source answers with a page (or PDF) whose content the test controls. */
class FakeWeb {
  pages = new Map<string, { status: number; body: string; pdf?: boolean }>();
  calls: string[] = [];
  constructor(urls: string[]) {
    for (const u of urls) this.pages.set(u, u.toLowerCase().endsWith(".pdf") ? { status: 200, body: `%PDF-1.4 ${u} version 1`, pdf: true } : { status: 200, body: page(`The rule published at ${u}. Employers must follow it.`) });
  }
  fetch = async (url: string): Promise<FetchedSource> => {
    this.calls.push(url);
    const p = this.pages.get(url);
    if (!p) throw new Error("ENOTFOUND");
    if (p.status === -1) throw new Error("ECONNRESET");
    return { status: p.status, url, contentType: p.pdf ? "application/pdf" : "text/html; charset=utf-8", body: Buffer.from(p.body) };
  };
}
const page = (main: string, banner = "Scheduled maintenance on 6 Dec 2026") =>
  `<html><head><script>var t=${Math.random()}</script></head><body><header><nav>Home | Employers</nav><div class="banner">${banner}</div></header><main><h1>Guide for employers</h1><p>${main}</p><p>This guide explains what employers in Singapore must do, with examples, the exceptions that apply and where to get help if you are not sure.</p><p>Last updated 1 Dec 2026.</p></main><footer>© Government</footer></body></html>`;

const kbUrls = () => [...new Set(loadSgKnowledge(START).provisions.map((p) => p.url).filter(Boolean))];
const noticeUrl = () => searchSgKnowledge(NOTICE_Q, START).find((m) => m.provision.id === "notice-contractual")!.provision.url;

class Client {
  cookie = "";
  constructor(private readonly base: string) {}
  async call(method: string, path: string, body?: unknown) {
    const res = await fetch(`${this.base}/api/v1${path}`, {
      method,
      headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-gld-request": "1" } : {}), ...(this.cookie ? { cookie: this.cookie } : {}) },
      ...(method !== "GET" ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const set = res.headers.get("set-cookie");
    if (set) this.cookie = set.split(";")[0]!;
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  }
  get = (p: string) => this.call("GET", p);
  post = (p: string, b?: unknown) => this.call("POST", p, b);
}
async function as(base: string, email: string, password = DEMO_PASSWORD) {
  const c = new Client(base);
  expect((await c.post("/auth/login", { email, password })).status, `sign in ${email}`).toBe(200);
  return c;
}
async function analysed(c: Client, description: string, answers: Record<string, string> = {}) {
  const created = await c.post("/matters", { description });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  let m = created.body;
  for (let i = 0; i < 8 && m.triage.missing_info.length; i++) {
    const qs = m.triage.missing_info as any[];
    m = (await c.post(`/matters/${m.id}/answers`, { answers: Object.fromEntries(qs.map((q) => [q.id, answers[q.id] ?? q.options?.[0] ?? "Not sure"])) })).body;
  }
  const a = await c.post(`/matters/${m.id}/analyse`);
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  return a.body.answer;
}

describe("page text", () => {
  it("reads the main content only, so menus, banners and scripts are not compared", () => {
    const t = pageText(page("Salary must be paid within 7 days after the end of the salary period."));
    expect(t).toContain("Salary must be paid within 7 days after the end of the salary period.");
    expect(t).not.toMatch(/maintenance|Home \| Employers|Government|var t=/);
  });
  it("ignores a small <article> (a banner) and reads the whole page instead", () => {
    const body = "Employees may file a claim at the Employment Claims Tribunals within the time limits. ".repeat(10);
    const t = pageText(`<body><article>Official website links end with .gov.sg</article><div>${body}</div></body>`);
    expect(t).toContain("Employment Claims Tribunals");
  });
  it("falls back to the whole page when there is no <main>, and decodes entities", () => {
    expect(pageText("<body><div>Notice &amp; pay&nbsp;rules</div><script>x()</script></body>")).toBe("Notice & pay rules");
  });
});

describe("the law source watcher", () => {
  let clock = START;
  let p: Platform;
  let web: FakeWeb;
  beforeAll(async () => {
    web = new FakeWeb(kbUrls());
    p = createPlatform({ now: () => clock, claude: null, research: null, sourceFetcher: web.fetch });
    await seedDemo(p);
  });
  afterAll(() => p.close());
  const src = (url: string) => p.sourceWatch.sources.list({ ref: url })[0]!;

  it("watches every source the Singapore knowledge base cites, and records a first version of each", async () => {
    const urls = kbUrls();
    expect(urls.length).toBeGreaterThan(50);
    const r = await p.sourceWatch.run();
    expect(r.checked).toBe(urls.length);
    expect(r.baselines).toBe(urls.length);
    expect(r.changed).toEqual([]);
    expect(p.sourceWatch.overview().counts).toEqual({ changed: 0, broken: 0, unreadable: 0, new: 0, ok: urls.length });
    // Each source lists the provisions that cite it.
    expect(src(noticeUrl()).provisions.map((x) => x.id)).toContain("notice-contractual");
  });

  it("checks each source again only once it is due (weekly)", async () => {
    expect((await p.sourceWatch.run()).checked).toBe(0);
    clock = new Date(START.getTime() + (SOURCE_WATCH_INTERVAL_DAYS - 1) * DAY);
    expect((await p.sourceWatch.run()).checked).toBe(0);
    clock = new Date(START.getTime() + SOURCE_WATCH_INTERVAL_DAYS * DAY);
    const r = await p.sourceWatch.run();
    expect(r.checked).toBe(kbUrls().length);
    expect(r.unchanged).toBe(kbUrls().length);
  });

  it("ignores changes outside the main content and formatting-only changes", async () => {
    const u = noticeUrl();
    web.pages.set(u, { status: 200, body: page(`The rule published at ${u}. Employers must follow it.`, "New banner: holiday closure").replace("<p>", "<p>\n\n  ") });
    expect(await p.sourceWatch.check(src(u).id)).toBe("unchanged");
    expect(src(u).status).toBe("ok");
  });

  it("a changed page opens a review item, notifies admins and names the sentences added and removed", async () => {
    const u = noticeUrl();
    const admin = p.auth.users.list({ status: "admin" })[0]!;
    const before = p.db.table<any>("notifications").list({ owner_id: admin.id }).length;
    web.pages.set(u, { status: 200, body: page(`The rule published at ${u}. Employers must now give at least 2 weeks of notice.`) });
    expect(await p.sourceWatch.check(src(u).id)).toBe("changed");
    const s = src(u);
    expect(s.status).toBe("changed");
    expect(s.change!.added).toContain("Employers must now give at least 2 weeks of notice.");
    expect(s.change!.removed).toContain("Employers must follow it.");
    expect(s.hash).not.toBe(s.change!.new_hash); // the reviewed version is kept until an admin accepts the change
    const notes = p.db.table<any>("notifications").list({ owner_id: admin.id });
    expect(notes.length).toBe(before + 1);
    expect(notes.some((n) => n.kind === "source_watch.changed" && n.body.includes("notice-contractual"))).toBe(true);
    // Seen again unchanged: still one open item, no second notification.
    expect(await p.sourceWatch.check(s.id)).toBe("changed");
    expect(p.db.table<any>("notifications").list({ owner_id: admin.id }).length).toBe(before + 1);
    expect(p.sourceWatch.alerts().get(u)?.status).toBe("changed");
  });

  it("a PDF is compared as a file", async () => {
    const pdf = kbUrls().find((u) => u.toLowerCase().endsWith(".pdf"))!;
    web.pages.set(pdf, { status: 200, body: `%PDF-1.4 ${pdf} version 2 with new rates`, pdf: true });
    expect(await p.sourceWatch.check(src(pdf).id)).toBe("changed");
    const s = src(pdf);
    expect(s.kind).toBe("pdf");
    expect(s.change!.new_size).toBeGreaterThan(s.change!.previous_size);
    expect(s.change!.added).toEqual([]);
  });

  it("a page that stops answering is reported after two failed checks, not on the first blip", async () => {
    const u = kbUrls().find((x) => x.includes("paying-salary"))!;
    web.pages.set(u, { status: 404, body: "Not found" });
    expect(await p.sourceWatch.check(src(u).id)).toBe("error");
    expect(src(u).status).toBe("ok");
    expect(await p.sourceWatch.check(src(u).id)).toBe("broken");
    expect(src(u).status).toBe("broken");
    expect(src(u).last_result).toMatch(/gone \(HTTP 404\)/);
    expect(p.sourceWatch.alerts().get(u)?.status).toBe("broken");
  });

  it("a page that draws its text with JavaScript is listed to check by hand, never as up to date or changed", async () => {
    const u = kbUrls().find((x) => x.includes("public-holidays"))!;
    web.pages.set(u, { status: 200, body: "<html><body><div id=\"app\">Central Provident Fund Board</div><script>render()</script></body></html>" });
    expect(await p.sourceWatch.check(src(u).id)).toBe("unreadable");
    expect(src(u).status).toBe("unreadable");
    expect(src(u).last_result).toMatch(/only with JavaScript/);
    expect(p.sourceWatch.alerts().has(u)).toBe(false);
    // Once the page has readable text again, it gets a fresh first version.
    web.pages.set(u, { status: 200, body: page(`The rule published at ${u}. Employers must follow it.`) });
    expect(await p.sourceWatch.check(src(u).id)).toBe("baseline");
    expect(src(u).status).toBe("ok");
  });

  it("a network error counts as a failure too", async () => {
    const u = kbUrls().find((x) => x.includes("itemised-payslips"))!;
    web.pages.set(u, { status: -1, body: "" });
    expect(await p.sourceWatch.check(src(u).id)).toBe("error");
    expect(src(u).last_result).toMatch(/Could not reach the page/);
  });

  it("a temporary difference that goes away closes on its own", async () => {
    const u = kbUrls().find((x) => x.includes("itemised-payslips"))!;
    web.pages.set(u, { status: 200, body: page(`The rule published at ${u}. Employers must follow it.`) });
    expect(await p.sourceWatch.check(src(u).id)).toBe("unchanged");
    expect(src(u).failures).toBe(0);
  });
});

describe("answers and the admin review", () => {
  let p: Platform;
  let web: FakeWeb;
  let server: Server;
  let base: string;
  let admin: Client;
  let sg: Client;
  beforeAll(async () => {
    web = new FakeWeb(kbUrls());
    p = createPlatform({ now: () => START, claude: null, research: null, sourceFetcher: web.fetch });
    await seedDemo(p);
    createTestCustomer(p, { organisation: "Watch Test Pte Ltd", country: "Singapore", name: "Watch Owner", email: "owner@watch.example", password: PW });
    server = createGldServer({ platform: p, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    admin = await as(base, "ops@gld.example");
    sg = await as(base, "owner@watch.example", PW);
    await p.sourceWatch.run();
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("before any change, answers carry no out-of-date warning", async () => {
    const a = await analysed(sg, NOTICE_Q, { country: "Singapore" });
    expect((a.knowledge_sources as any[]).map((k) => k.provision_id)).toContain("notice-contractual");
    expect(a.knowledge_note).not.toMatch(/may be out of date/);
    for (const k of a.knowledge_sources) expect(k.status).not.toMatch(/official source changed/);
  });

  it("while a change is unreviewed, answers citing that source warn it may be out of date (and only those)", async () => {
    const u = noticeUrl();
    web.pages.set(u, { status: 200, body: page("Employers must now give at least 2 weeks of notice.") });
    await p.sourceWatch.run({ all: true });
    const a = await analysed(sg, NOTICE_Q, { country: "Singapore" });
    const flagged = (a.knowledge_sources as any[]).filter((k) => /official source changed on 2026-12-17/.test(k.status));
    expect(flagged.length).toBeGreaterThan(0);
    for (const k of flagged) expect(k.url).toBe(u);
    for (const k of (a.knowledge_sources as any[]).filter((x) => x.url !== u)) expect(k.status).not.toMatch(/official source changed/);
    expect(a.knowledge_note).toMatch(new RegExp(`Warning: the official source behind ${flagged[0].ref}.* may be out of date`));
    expect(a.limitations).toContain(a.knowledge_note);
  });

  it("only admins see or act on law sources", async () => {
    expect((await sg.get("/admin/source-watch")).status).toBe(403);
    expect((await sg.post("/admin/source-watch/run")).status).toBe(403);
    expect((await new Client(base).get("/admin/source-watch")).status).toBe(401);
    const o = await admin.get("/admin/source-watch");
    expect(o.status).toBe(200);
    expect(o.body.counts.changed).toBe(1);
    expect(o.body.sources[0].status).toBe("changed"); // changes are listed first
    expect(o.body.sources[0]).not.toHaveProperty("text"); // the list never ships page text
  });

  it("an admin review needs a note, closes the item and removes the warning", async () => {
    const id = p.sourceWatch.sources.list({ ref: noticeUrl() })[0]!.id;
    const detail = await admin.get(`/admin/source-watch/${id}`);
    expect(detail.body.change.added).toContain("Employers must now give at least 2 weeks of notice.");
    expect((await admin.post(`/admin/source-watch/${id}/review`, { decision: "no_legal_change" })).status).toBe(400);
    expect((await admin.post(`/admin/source-watch/${id}/review`, { decision: "link_fixed", note: "Wrong outcome for a changed page" })).status).toBe(400);
    expect(p.sourceWatch.sources.get(id)!.status).toBe("changed");
    const r = await admin.post(`/admin/source-watch/${id}/review`, { decision: "knowledge_base_updated", note: "Checked MOM page; notice provision updated." });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("ok");
    expect(r.body.last_review.decision).toBe("knowledge_base_updated");
    expect((await admin.post(`/admin/source-watch/${id}/review`, { decision: "no_legal_change", note: "Nothing open" })).status).toBe(409);
    const a = await analysed(sg, NOTICE_Q, { country: "Singapore" });
    expect(a.knowledge_note).not.toMatch(/may be out of date/);
    // The accepted version is now the reference: the next check finds no change.
    await p.sourceWatch.run({ all: true });
    expect(p.sourceWatch.sources.get(id)!.status).toBe("ok");
  });

  it("an admin can start a check; it runs in the background", async () => {
    const r = await admin.post("/admin/source-watch/run", { all: true });
    expect(r.status).toBe(202);
    expect(r.body.started).toBe(true);
    for (let i = 0; i < 50 && p.sourceWatch.running; i++) await new Promise((x) => setTimeout(x, 20));
    expect(p.sourceWatch.running).toBe(false);
    expect((await admin.get("/admin/source-watch")).body.last_run.checked).toBe(kbUrls().length);
  });
});

describe("scheduling", () => {
  it("runs on its own in production mode, not in development, and can be switched", () => {
    expect(sourceWatchEnabled({ GLD_MODE: "production" })).toBe(true);
    expect(sourceWatchEnabled({})).toBe(false);
    expect(sourceWatchEnabled({ GLD_MODE: "production", GLD_SOURCE_WATCH: "off" })).toBe(false);
    expect(sourceWatchEnabled({ GLD_SOURCE_WATCH: "on" })).toBe(true);
    expect(() => sourceWatchEnabled({ GLD_SOURCE_WATCH: "weekly" })).toThrow(/not supported/);
  });
});
