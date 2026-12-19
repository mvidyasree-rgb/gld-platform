import { describe, expect, it } from "vitest";
import { checkNoteText, checkNotes, missingNumbers, numbersIn } from "../src/gld/services/notes_check.js";
import { CHECKED_NOTES } from "../src/gld/services/country_notes_checked.js";
import type { SourceFetcher } from "../src/gld/services/source_watch.js";

const page = (body: string, status = 200): Awaited<ReturnType<SourceFetcher>> => ({
  status, url: "https://example.gov/x", contentType: "text/html", body: Buffer.from(`<html><body><main>${body}</main></body></html>`),
});
const filler = " Other text on the official page about the law and how to use it, which runs long enough to be read.".repeat(3);

describe("numbers in a page", () => {
  it("reads digits and number words", () => {
    const n = numbersIn("Ten thousand dollars; five hundred residents; twenty-one days; €1,286 or 8,25 %; 26.44 an hour; thirty calendar days");
    for (const x of [10000, 500, 21, 1286, 8.25, 26.44, 30]) expect(n.has(x)).toBe(true);
  });

  it("reads separators, other languages' number words and German compounds", () => {
    const n = numbersIn("1 897,35 € par mois; 102.000 euro; acht Stunden; nach vierwöchiger Dauer; quince mil euros; cinq ans");
    for (const x of [1897.35, 102000, 8, 4, 15000, 5]) expect(n.has(x)).toBe(true);
  });

  it("doesn't treat section numbers and dates in a note as figures", () => {
    const page = numbersIn("drei Jahre");
    expect(missingNumbers("3 years; start set by BGB § 199 and KSchG § 23(1); section 66AAB; RCW 4.16.040(2); 1 July to 31 December", page)).toEqual([]);
    expect(missingNumbers("3 years, or 5 in some cases", page)).toEqual(["5"]);
  });

  it("lists the note's numbers the page lacks, ignoring years", () => {
    expect(missingNumbers("Up to $10,000 since 2026, or $5,000 for others; 9% interest", numbersIn("ten thousand dollars ... five thousand dollars"))).toEqual(["9"]);
  });
});

describe("checking one note", () => {
  const note = { quote: "within 21 days after being served with the summons", detail: "United States: answer within 21 days." };
  it("passes when the quote and numbers are there, with different spacing, quotes and line-broken words", () => {
    expect(checkNoteText(note, "A defendant must serve an answer: (i) within  21 days after being served with the sum- mons and complaint")).toEqual({ status: "ok", missing_numbers: [] });
    expect(checkNoteText({ quote: "the employer’s “notice”", detail: "x" }, "The employer's \"notice\" period").status).toBe("ok");
  });
  it("reports a quote that has gone, and a figure that isn't on the page", () => {
    expect(checkNoteText(note, "A defendant must serve an answer within 30 days").status).toBe("changed");
    expect(checkNoteText({ quote: "within 21 days after being served", detail: "Within 21 days, or 60 if waived." }, "within 21 days after being served")).toEqual({ status: "review", missing_numbers: ["60"] });
  });
});

describe("checking every note", () => {
  it("fetches each page once and reports ok, changed, blocked and unreadable pages", async () => {
    const uk = CHECKED_NOTES["United Kingdom"]!.notes;
    const calls = new Map<string, number>();
    const blocked = uk[1]!.source.url, script = uk[2]!.source.url, gone = uk[3]!.source.url;
    const fetcher: SourceFetcher = async (url) => {
      calls.set(url, (calls.get(url) ?? 0) + 1);
      if (url === blocked) return page("Forbidden", 403);
      if (url === script) return page("Loading…");
      if (url === gone) return page(`This guidance has been withdrawn.${filler}`);
      // Every other page carries all the quotes and details of the notes that cite it.
      const cited = uk.filter((n) => n.source.url === url);
      return page(cited.map((n) => `${n.quote}. ${n.detail}`).join(" ") + filler);
    };
    const r = await checkNotes({ countries: ["United Kingdom"], fetcher });
    expect(r).toHaveLength(uk.length);
    expect([...calls.values()].every((c) => c === 1)).toBe(true);
    const statusOf = (url: string) => [...new Set(r.filter((x) => x.url === url).map((x) => x.status))];
    expect(statusOf(blocked)).toEqual(["unreachable"]);
    expect(r.find((x) => x.url === blocked)!.reason).toBe("HTTP 403");
    expect(statusOf(script)).toEqual(["unreadable"]);
    expect(statusOf(gone)).toEqual(["changed"]);
    const others = r.filter((x) => ![blocked, script, gone].includes(x.url));
    expect(others.length).toBeGreaterThan(5);
    expect(others.every((x) => x.status === "ok")).toBe(true);
  });
});
