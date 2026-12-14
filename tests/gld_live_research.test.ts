import { describe, expect, it } from "vitest";
import { RICH_SOURCES } from "../src/web/fixtures.js";
import type Anthropic from "@anthropic-ai/sdk";
import { WebResearchProvider, domainsFor } from "../src/gld/services/live_research.js";
import { ResearchService, SampleLibraryProvider } from "../src/gld/services/research.js";
import { createPlatform } from "../src/gld/platform.js";

const now = () => new Date("2026-12-14T09:00:00Z");
const ID_URL = "https://www.indiacode.nic.in/bitstream/123456789/1/industrial-disputes-act.pdf";
const GR_URL = "https://labour.gov.in/payment-gratuity";

type Call = { kind: "create" | "parse"; params: any };

/** A stand-in for the Anthropic client that replays scripted responses. */
function fakeClient(script: { create: any[]; parse?: any }, calls: Call[] = []) {
  const creates = [...script.create];
  return {
    calls,
    client: {
      beta: {
        messages: {
          create: async (params: any) => {
            calls.push({ kind: "create", params: structuredClone(params) });
            const next = creates.shift();
            if (next instanceof Error) throw next;
            return next;
          },
          parse: async (params: any) => {
            calls.push({ kind: "parse", params });
            return script.parse;
          },
        },
      },
    } as unknown as Anthropic,
  };
}

const searchTurn = (stop = "end_turn") => ({
  stop_reason: stop,
  content: [
    { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "retrenchment notice India" } },
    {
      type: "web_search_tool_result",
      tool_use_id: "srv_1",
      content: [
        { type: "web_search_result", url: ID_URL, title: "The Industrial Disputes Act, 1947", page_age: null, encrypted_content: "x" },
        { type: "web_search_result", url: GR_URL, title: "Payment of Gratuity", page_age: "2025-04-01", encrypted_content: "x" },
      ],
    },
    { type: "text", text: "Section 25F requires one month's notice.", citations: [{ type: "web_search_result_location", url: ID_URL, title: "The Industrial Disputes Act, 1947", cited_text: "No workman ... shall be retrenched ... until ... one month's notice in writing", encrypted_index: "e" }] },
  ],
});

const draft = {
  short_answer: "A workman with a year's service must get one month's notice and retrenchment compensation.",
  sections: [
    { jurisdiction: "India", summary: "Retrenchment conditions.", points: [
      { text: "One month's written notice or pay in lieu.", source_ids: [1] },
      { text: "Gratuity after five years.", source_ids: [2] },
      { text: "An invented rule from an unknown source.", source_ids: [9] },
    ] },
    { jurisdiction: "Germany", summary: "Not researched.", points: [{ text: "Uncited claim.", source_ids: [] }] },
  ],
  sources: [
    { id: 1, citation: "Industrial Disputes Act, 1947, s.25F", jurisdiction: "India", source_type: "statute", status: "in_force", effective_from: null },
    { id: 2, citation: "Payment of Gratuity Act, 1972, s.4", jurisdiction: "India", source_type: "statute", status: "unknown", effective_from: "1972-09-16" },
    { id: 9, citation: "Made-up Act, 2030", jurisdiction: "India", source_type: "statute", status: "in_force", effective_from: null },
  ],
  changing_law: [{ jurisdiction: "India", message: "The Industrial Relations Code, 2020 may replace these provisions." }],
  confidence: "high",
  confidence_reasons: ["Primary law found on official sites."],
};

describe("WebResearchProvider", () => {
  it("cites only sources the web search returned, restricted to official domains", async () => {
    const { client, calls } = fakeClient({ create: [searchTurn()], parse: { stop_reason: "end_turn", parsed_output: draft } });
    const memo = await new WebResearchProvider(true, { client, now }).memo({ question: "Notice and severance for retrenching an engineer?", jurisdictions: ["India", "Germany"], topics: [] });

    const tool = calls[0]!.params.tools[0];
    expect(tool.type).toBe("web_search_20260318");
    expect(tool.allowed_domains).toEqual(expect.arrayContaining(["indiacode.nic.in", "gesetze-im-internet.de", "eur-lex.europa.eu"]));
    expect(tool.allowed_callers).toEqual(["direct"]);
    expect(calls[1]!.params.messages[0].content).toContain(ID_URL);

    expect(memo.citations.map((c) => c.citation)).toEqual(["Industrial Disputes Act, 1947, s.25F", "Payment of Gratuity Act, 1972, s.4"]);
    expect(memo.citations.map((c) => c.url)).toEqual([ID_URL, GR_URL]);
    expect(memo.citations.every((c) => c.last_verified_on === "2026-12-14")).toBe(true);
    expect(memo.citations[0]!.issuer).toBe("indiacode.nic.in");
    expect(memo.citations[1]!.effective_from).toBe("1972-09-16");
    const points = memo.sections.flatMap((s) => s.points.map((p) => p.text));
    expect(points).not.toContain("An invented rule from an unknown source.");
    expect(points).not.toContain("Uncited claim.");
    expect(memo.gaps).toEqual(["Germany"]);
    expect(memo.changing_law_flags[0]!.message).toMatch(/Industrial Relations Code/);
    expect(memo.text).not.toContain("Made-up Act");
  });

  it("resumes a paused server-tool turn by sending the paused content back", async () => {
    const { client, calls } = fakeClient({ create: [searchTurn("pause_turn"), { stop_reason: "end_turn", content: [{ type: "text", text: "Done.", citations: null }] }], parse: { stop_reason: "end_turn", parsed_output: draft } });
    await new WebResearchProvider(true, { client, now }).memo({ question: "Notice for retrenchment in India?", jurisdictions: ["India"], topics: [] });
    const creates = calls.filter((c) => c.kind === "create");
    expect(creates).toHaveLength(2);
    expect(creates[1]!.params.messages.at(-1).role).toBe("assistant");
  });

  it("does not call Claude for jurisdictions without an official source list", async () => {
    const { client, calls } = fakeClient({ create: [] });
    const memo = await new WebResearchProvider(true, { client, now }).memo({ question: "Employment termination rules?", jurisdictions: ["Atlantis"], topics: [] });
    expect(calls).toHaveLength(0);
    expect(memo.citations).toEqual([]);
    expect(memo.gaps).toEqual(["Atlantis"]);
    expect(domainsFor("Atlantis")).toBeNull();
  });

  it("returns a low-confidence memo when the search finds nothing", async () => {
    const { client } = fakeClient({ create: [{ stop_reason: "end_turn", content: [{ type: "web_search_tool_result", tool_use_id: "s", content: { type: "web_search_tool_result_error", error_code: "unavailable" } }] }] });
    const memo = await new WebResearchProvider(true, { client, now }).memo({ question: "Notice for retrenchment in India?", jurisdictions: ["India"], topics: [] });
    expect(memo.citations).toEqual([]);
    expect(memo.confidence).toBe("low");
  });
});

describe("ResearchService with the live provider", () => {
  it("labels live research and marks it verified only when sources were cited", async () => {
    const { client } = fakeClient({ create: [searchTurn()], parse: { stop_reason: "end_turn", parsed_output: draft } });
    const svc = new ResearchService([new WebResearchProvider(true, { client, now }), new SampleLibraryProvider(now, RICH_SOURCES)], now);
    const out = await svc.research({ question: "Notice and severance for retrenching an engineer?", jurisdictions: ["India"], legal_area: "employment" });
    expect(out.provenance).toMatchObject({ engine: "claude", verified: true });
    expect(out.provenance.label).toMatch(/official sources, retrieved 2026-12-14/);
    expect(out.applicable_laws.every((l) => l.url?.startsWith("https://"))).toBe(true);
    expect(out.limitations.join(" ")).toMatch(/not reviewed the analysis/);
  });

  it("falls back to the sample library when live research fails, and says so", async () => {
    const { client } = fakeClient({ create: [new Error("401 invalid x-api-key")] });
    const svc = new ResearchService([new WebResearchProvider(true, { client, now }), new SampleLibraryProvider(now, RICH_SOURCES)], now);
    const out = await svc.research({ question: "Notice and severance for retrenching an engineer?", jurisdictions: ["India"], legal_area: "employment" });
    expect(out.provider_error).toBe("401 invalid x-api-key");
    expect(out.provenance.engine).toBe("sample-data");
    expect(out.limitations[0]).toMatch(/Live research failed \(401 invalid x-api-key\)/);
  });

  it("is switched on by Anthropic credentials and off by GLD_RESEARCH=sample", () => {
    const live = createPlatform({ now, env: { ANTHROPIC_API_KEY: "test-key" } });
    expect(live.research.active().kind).toBe("live");
    expect(live.integrations().find((i) => i.id === "research-live")!.status).toBe("connected");
    live.close();
    const forced = createPlatform({ now, env: { ANTHROPIC_API_KEY: "test-key", GLD_RESEARCH: "sample" } });
    expect(forced.research.active().kind).toBe("sample");
    forced.close();
    const none = createPlatform({ now, env: {} });
    expect(none.research.active().kind).toBe("sample");
    none.close();
  });
});
