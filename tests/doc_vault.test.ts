import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { aiAnswer } from "../src/ai_answer/index.js";
import {
  adviceFromAiAnswer,
  createVaultContextProvider,
  daysBetween,
  DocVault,
  extractKeywords,
  formatVaultContext,
  InMemoryVaultStore,
  VaultNotFoundError,
  VaultValidationError,
  type AdviceInput,
  type DocumentInput,
} from "../src/doc_vault/index.js";
import { triage } from "../src/triage/index.js";

const NOW = new Date("2026-12-14T09:00:00Z");

function makeVault(store = new InMemoryVaultStore()) {
  let n = 0;
  let clock = NOW;
  const vault = new DocVault({ store, now: () => clock, generateId: () => `id-${++n}` });
  return { vault, store, setNow: (d: Date) => (clock = d) };
}

const MSA: DocumentInput = {
  title: "Master services agreement",
  entity: "Acme GmbH",
  country: "Germany",
  counterparty: "Bolt Logistics",
  doc_type: "contract",
  effective_date: "2025-01-01",
  expiry_date: "2027-01-01",
  deadlines: [{ label: "Renewal notice due", date: "2026-12-31", type: "renewal_notice" }],
  key_terms: ["auto-renewal for 12 months", "liability cap EUR 1m"],
  summary: "Logistics services; renews automatically unless notice is given 30 days before expiry.",
  tags: ["supplier", "logistics"],
};
const EMPLOYMENT_TEMPLATE: DocumentInput = {
  title: "Standard employment contract template",
  entity: "Acme GmbH",
  country: "Germany",
  doc_type: "employment_contract",
  key_terms: ["notice period four weeks", "probation six months"],
  summary: "Template for permanent hires in Germany.",
  tags: ["hr"],
};
const NDA: DocumentInput = {
  title: "Mutual NDA",
  entity: "Acme Ltd",
  country: "United Kingdom",
  counterparty: "Northwind",
  doc_type: "nda",
  effective_date: "2024-12-20",
  expiry_date: "2026-12-20",
  tags: ["sales"],
};
const REGULATOR_LETTER: DocumentInput = {
  title: "Data protection authority inquiry",
  entity: "Acme Inc",
  country: "United States",
  doc_type: "regulator_correspondence",
  deadlines: [{ label: "Response due", date: "2026-12-01", type: "response" }],
  content: "The authority requests details of the customer complaint handling process.",
};
const NOTICE_ADVICE: AdviceInput = {
  title: "Resignation notice period for German employees",
  entity: "Acme GmbH",
  country: "Germany",
  source_type: "in_house_counsel",
  question: "What notice must an employee give when resigning?",
  advice: "Statutory notice is four weeks to the 15th or end of a month unless the contract says longer.",
  advised_by: "Legal team",
  summary: "Four weeks statutory notice for resignations.",
  key_terms: ["notice period", "resignation"],
  tags: ["hr"],
};
const NDA_ADVICE: AdviceInput = {
  title: "Extending the Northwind NDA",
  entity: "Acme Ltd",
  country: "United Kingdom",
  counterparty: "Northwind",
  source_type: "external_counsel",
  advice: "Sign a short amendment extending the term by 12 months before 20 December.",
  deadlines: [{ label: "Sign NDA extension", date: "2026-12-18" }],
  tags: ["sales"],
};

async function seed(vault: DocVault) {
  const msa = await vault.addDocument(MSA);
  const template = await vault.addDocument(EMPLOYMENT_TEMPLATE);
  const nda = await vault.addDocument(NDA);
  const letter = await vault.addDocument(REGULATOR_LETTER);
  const noticeAdvice = await vault.addAdvice(NOTICE_ADVICE);
  const ndaAdvice = await vault.addAdvice({ ...NDA_ADVICE, related_document_ids: [nda.id] });
  return { msa, template, nda, letter, noticeAdvice, ndaAdvice };
}

describe("storing", () => {
  it("adds a document with id, timestamps and defaults", async () => {
    const { vault } = makeVault();
    const doc = await vault.addDocument(EMPLOYMENT_TEMPLATE);
    expect(doc).toMatchObject({
      kind: "document",
      id: "id-1",
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
      deadlines: [],
      doc_type: "employment_contract",
    });
    expect(await vault.get("id-1")).toEqual(doc);
  });

  it("adds advice with defaults for optional lists", async () => {
    const { vault } = makeVault();
    const advice = await vault.addAdvice({
      title: "t1",
      entity: "Acme",
      country: "Germany",
      source_type: "memo",
      advice: "Do X.",
    });
    expect(advice).toMatchObject({ kind: "advice", key_terms: [], tags: [], deadlines: [], related_document_ids: [], summary: "" });
  });

  it("returns copies, so callers cannot mutate stored records", async () => {
    const { vault } = makeVault();
    const doc = await vault.addDocument(MSA);
    const fetched = (await vault.get(doc.id))!;
    fetched.tags.push("tampered");
    expect((await vault.get(doc.id))!.tags).toEqual(["supplier", "logistics"]);
  });

  it("update merges, revalidates, keeps created_at and bumps updated_at", async () => {
    const { vault, setNow } = makeVault();
    const doc = await vault.addDocument(MSA);
    setNow(new Date("2026-12-15T10:00:00Z"));
    const updated = await vault.update(doc.id, { summary: "Renewed for 2027.", tags: ["supplier"] });
    expect(updated).toMatchObject({
      id: doc.id,
      kind: "document",
      summary: "Renewed for 2027.",
      tags: ["supplier"],
      counterparty: "Bolt Logistics",
      created_at: NOW.toISOString(),
      updated_at: "2026-12-15T10:00:00.000Z",
    });
  });

  it("update rejects changing immutable fields and unknown ids", async () => {
    const { vault } = makeVault();
    const doc = await vault.addDocument(MSA);
    await expect(vault.update(doc.id, { id: "other" } as never)).rejects.toBeInstanceOf(VaultValidationError);
    await expect(vault.update("missing", { summary: "x" })).rejects.toBeInstanceOf(VaultNotFoundError);
    await expect(vault.getOrThrow("missing")).rejects.toThrow(/No vault record with id "missing"/);
  });

  it("removes records", async () => {
    const { vault } = makeVault();
    const doc = await vault.addDocument(MSA);
    expect(await vault.remove(doc.id)).toBe(true);
    expect(await vault.remove(doc.id)).toBe(false);
    expect(await vault.get(doc.id)).toBeUndefined();
  });

  it("snapshots round-trip into a new store, and invalid snapshots are rejected", async () => {
    const { vault, store } = makeVault();
    await seed(vault);
    const restored = new DocVault({ store: new InMemoryVaultStore(store.snapshot()), now: () => NOW });
    expect(await restored.query()).toHaveLength(6);
    expect(() => new InMemoryVaultStore([{ kind: "document", id: "x" }])).toThrow();
  });
});

describe("querying and filtering", () => {
  let vault: DocVault;
  let ids: Awaited<ReturnType<typeof seed>>;
  beforeEach(async () => {
    ({ vault } = makeVault());
    ids = await seed(vault);
  });
  const titles = (records: { title: string }[]) => records.map((r) => r.title).sort();

  it("filters by entity (case-insensitive) across documents and advice", async () => {
    expect(titles(await vault.query({ entity: "acme gmbh" }))).toEqual([
      "Master services agreement",
      "Resignation notice period for German employees",
      "Standard employment contract template",
    ]);
  });

  it("filters by country, counterparty and kind", async () => {
    expect(titles(await vault.query({ country: "United Kingdom" }))).toEqual(["Extending the Northwind NDA", "Mutual NDA"]);
    expect(titles(await vault.query({ counterparty: "northwind", kind: "advice" }))).toEqual(["Extending the Northwind NDA"]);
    expect(titles(await vault.documents({ counterparty: "Northwind" }))).toEqual(["Mutual NDA"]);
  });

  it("filters by doc_type (single or list) and source_type", async () => {
    expect(titles(await vault.query({ doc_type: "nda" }))).toEqual(["Mutual NDA"]);
    expect(titles(await vault.query({ doc_type: ["contract", "employment_contract"] }))).toEqual([
      "Master services agreement",
      "Standard employment contract template",
    ]);
    expect(titles(await vault.query({ source_type: "external_counsel" }))).toEqual(["Extending the Northwind NDA"]);
  });

  it("filters by tags (all must match)", async () => {
    expect(titles(await vault.query({ tags: ["HR"] }))).toEqual([
      "Resignation notice period for German employees",
      "Standard employment contract template",
    ]);
    expect(await vault.query({ tags: ["hr", "sales"] })).toEqual([]);
  });

  it("keyword search requires every word with `text`, across key_terms, summary, content and advice", async () => {
    expect(titles(await vault.query({ text: "liability cap" }))).toEqual(["Master services agreement"]);
    expect(titles(await vault.query({ text: "complaint handling" }))).toEqual(["Data protection authority inquiry"]);
    expect(titles(await vault.query({ text: "statutory four weeks" }))).toEqual(["Resignation notice period for German employees"]);
    expect(await vault.query({ text: "liability northwind" })).toEqual([]);
  });

  it("matches word stems such as renew -> renewal / renews", async () => {
    expect(titles(await vault.query({ text: "renew" }))).toEqual(["Master services agreement"]);
  });

  it("`any_text` ranks by number of matching words and respects limit", async () => {
    const results = await vault.search({ any_text: "notice period resignation", country: "Germany" });
    expect(results[0]!.record.id).toBe(ids.noticeAdvice.id);
    expect(results[0]!.score).toBe(3);
    expect(results.map((r) => r.record.id)).toContain(ids.template.id);
    expect(await vault.query({ any_text: "notice", limit: 1 })).toHaveLength(1);
  });

  it("combines filters with keyword search", async () => {
    expect(titles(await vault.query({ country: "Germany", kind: "document", any_text: "notice" }))).toEqual([
      "Master services agreement",
      "Standard employment contract template",
    ]);
  });
});

describe("deadline lookups", () => {
  let vault: DocVault;
  beforeEach(async () => {
    ({ vault } = makeVault());
    await seed(vault);
  });

  it("returns deadlines and expiries in the next 30 days by default, soonest first", async () => {
    const upcoming = await vault.upcomingDeadlines();
    expect(upcoming.map((d) => [d.date, d.label, d.days_until, d.source])).toEqual([
      ["2026-12-18", "Sign NDA extension", 4, "deadline"],
      ["2026-12-20", "Expiry", 6, "expiry"],
      ["2026-12-31", "Renewal notice due", 17, "deadline"],
      ["2027-01-01", "Expiry", 18, "expiry"],
    ]);
    expect(upcoming[2]).toMatchObject({ title: "Master services agreement", entity: "Acme GmbH", counterparty: "Bolt Logistics", type: "renewal_notice" });
  });

  it("includes overdue items only when asked, with negative days_until", async () => {
    const upcoming = await vault.upcomingDeadlines({ include_overdue: true, within_days: 0 });
    expect(upcoming.map((d) => [d.label, d.days_until])).toEqual([["Response due", -13]]);
  });

  it("narrows by window, expiry flag, kind and scope filters", async () => {
    expect((await vault.upcomingDeadlines({ within_days: 5 })).map((d) => d.label)).toEqual(["Sign NDA extension"]);
    expect((await vault.upcomingDeadlines({ include_expiry: false })).map((d) => d.label)).toEqual([
      "Sign NDA extension",
      "Renewal notice due",
    ]);
    expect((await vault.upcomingDeadlines({ kind: "document" })).map((d) => d.label)).toEqual(["Expiry", "Renewal notice due", "Expiry"]);
    expect((await vault.upcomingDeadlines({ country: "germany" })).map((d) => d.label)).toEqual(["Renewal notice due", "Expiry"]);
    expect((await vault.upcomingDeadlines({ within_days: 30, entity: "Acme GmbH" })).length).toBe(2);
  });

  it("uses an explicit reference date instead of the clock", async () => {
    const upcoming = await vault.upcomingDeadlines({ from: "2026-11-01", within_days: 30 });
    expect(upcoming.map((d) => [d.label, d.days_until])).toEqual([["Response due", 30]]);
  });

  it("computes day differences across month and year boundaries", () => {
    expect(daysBetween("2026-12-14", "2027-01-01")).toBe(18);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(daysBetween("2026-12-14", "2026-12-01")).toBe(-13);
  });
});

describe("validation errors", () => {
  const { vault } = makeVault();

  async function issues(promise: Promise<unknown>) {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(VaultValidationError);
    return (error as VaultValidationError).issues;
  }

  it("reports every missing required field with its path", async () => {
    const found = await issues(vault.addDocument({} as never));
    expect(found.map((i) => i.path).sort()).toEqual(["country", "doc_type", "entity", "title"]);
  });

  it("rejects impossible or malformed dates", async () => {
    const found = await issues(vault.addDocument({ ...MSA, effective_date: "2026-02-30", deadlines: [{ label: "x", date: "31/12/2026" }] }));
    expect(found.map((i) => i.path)).toEqual(["effective_date", "deadlines.0.date"]);
    expect(found[0]!.message).toMatch(/YYYY-MM-DD/);
  });

  it("rejects an expiry_date before the effective_date", async () => {
    const found = await issues(vault.addDocument({ ...MSA, effective_date: "2026-06-01", expiry_date: "2026-01-01" }));
    expect(found).toEqual([{ path: "expiry_date", message: "expiry_date must be on or after effective_date" }]);
  });

  it("rejects unknown enum values, unknown fields and empty advice", async () => {
    expect((await issues(vault.addDocument({ ...MSA, doc_type: "invoice" as never })))[0]!.path).toBe("doc_type");
    expect((await issues(vault.addDocument({ ...MSA, owner: "x" } as never)))[0]!.message).toMatch(/owner/);
    expect((await issues(vault.addAdvice({ ...NOTICE_ADVICE, advice: "   " })))[0]!.path).toBe("advice");
    expect((await issues(vault.addAdvice({ ...NOTICE_ADVICE, source_type: "guess" as never })))[0]!.path).toBe("source_type");
  });

  it("validates updates against the merged record", async () => {
    const doc = await vault.addDocument(MSA);
    const found = await issues(vault.update(doc.id, { expiry_date: "2024-01-01" }));
    expect(found[0]!.path).toBe("expiry_date");
  });

  it("rejects invalid queries and deadline queries", async () => {
    expect((await issues(vault.query({ limit: 0 })))[0]!.path).toBe("limit");
    expect((await issues(vault.query({ doc_type: "invoice" as never })))[0]!.path).toBe("doc_type");
    expect((await issues(vault.query({ sort: "x" } as never)))[0]!.message).toMatch(/sort/);
    expect((await issues(vault.upcomingDeadlines({ within_days: -1 })))[0]!.path).toBe("within_days");
    expect((await issues(vault.upcomingDeadlines({ from: "tomorrow" })))[0]!.path).toBe("from");
  });

  it("puts field paths in the error message", async () => {
    await expect(vault.addDocument({ ...MSA, country: "" })).rejects.toThrow(/Invalid document: country:/);
  });
});

describe("triage / ai_answer context hooks", () => {
  let vault: DocVault;
  let ids: Awaited<ReturnType<typeof seed>>;
  beforeEach(async () => {
    ({ vault } = makeVault());
    ids = await seed(vault);
  });

  const STANDARD = {
    question: "What is the statutory notice period for an employee who resigns?",
    employee_country: "Germany",
  };

  it("extracts content keywords from a question", () => {
    expect(extractKeywords(STANDARD.question)).toEqual(["statutory", "notice", "period", "employee", "resigns"]);
  });

  it("finds documents, advice and deadlines scoped to the triaged country", async () => {
    const provider = createVaultContextProvider(vault);
    const ctx = await provider.getContext(STANDARD, triage(STANDARD));

    expect(ctx.country).toBe("Germany");
    expect(ctx.advice.map((a) => a.id)).toEqual([ids.noticeAdvice.id]);
    expect(ctx.documents.map((d) => d.id)).toContain(ids.template.id);
    expect([...ctx.documents, ...ctx.advice].every((r) => r.country === "Germany")).toBe(true);
    expect(ctx.upcoming_deadlines.map((d) => d.label)).toEqual(["Renewal notice due", "Expiry"]);
  });

  it("works without a triage result and honours entity/counterparty and limits", async () => {
    const provider = createVaultContextProvider(vault);
    const ctx = await provider.getContext(
      { question: "Can we extend the NDA with Northwind?", jurisdiction: "United Kingdom" },
      undefined,
      { counterparty: "Northwind", maxDocuments: 1, maxAdvice: 1 },
    );
    expect(ctx.country).toBe("United Kingdom");
    expect(ctx.documents.map((d) => d.title)).toEqual(["Mutual NDA"]);
    expect(ctx.advice.map((a) => a.title)).toEqual(["Extending the Northwind NDA"]);
    expect(ctx.upcoming_deadlines.map((d) => d.label)).toEqual(["Sign NDA extension", "Expiry"]);
  });

  it("formats context as a prompt block, and returns an empty string when nothing is found", async () => {
    const provider = createVaultContextProvider(vault);
    const text = formatVaultContext(await provider.getContext(STANDARD, triage(STANDARD)));
    expect(text).toContain("Past advice on similar questions:");
    expect(text).toContain("Resignation notice period for German employees");
    expect(text).toContain("Upcoming deadlines:");
    expect(text).toContain("2026-12-31 (in 17 days): Renewal notice due — Master services agreement");

    const empty = createVaultContextProvider(makeVault().vault);
    expect(formatVaultContext(await empty.getContext(STANDARD))).toBe("");
  });

  it("adviceFromAiAnswer turns an answered response into storable advice", async () => {
    const t = triage(STANDARD);
    const answer = await aiAnswer(STANDARD, t);
    const input = adviceFromAiAnswer(STANDARD, t, answer, { entity: "Acme GmbH", tags: ["web"] });
    expect(input).not.toBeNull();
    const saved = await vault.addAdvice(input!);
    expect(saved).toMatchObject({
      source_type: "ai_answer",
      country: "Germany",
      question: STANDARD.question,
      tags: ["employment", "risk:low", "web"],
    });
    expect(await vault.advice({ source_type: "ai_answer" })).toHaveLength(1);
  });

  it("adviceFromAiAnswer returns null for responses with nothing to keep", async () => {
    const court = { question: "We received a court notice about unfair dismissal.", employee_country: "UK" };
    const missing = { question: "Can we change an employee's working hours without their consent?" };
    for (const request of [court, missing]) {
      const t = triage(request);
      expect(adviceFromAiAnswer(request, t, await aiAnswer(request, t), { entity: "Acme" })).toBeNull();
    }
  });

  it("triage and ai_answer do not depend on doc_vault", () => {
    for (const file of ["src/triage/triage.ts", "src/ai_answer/ai_answer.ts", "src/schemas.ts"]) {
      expect(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).not.toMatch(/doc_vault/);
    }
  });
});
