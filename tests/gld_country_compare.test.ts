import { describe, expect, it } from "vitest";
import { COUNTRY_LAW, NOT_IN_NOTES, compareCountries } from "../src/gld/services/country_law.js";
import { CHECKED_COMPARE, ROW_TOPICS, type CompareRow } from "../src/gld/services/country_compare_checked.js";
import { CHECKED_NOTES } from "../src/gld/services/country_notes_checked.js";

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const numbers = (s: string) => new Set([
  ...(s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, ""))),
  ...(s.toLowerCase().match(/\b[a-z]+\b/g) ?? []).filter((w) => w in WORDS).map((w) => WORDS[w]!),
]);

describe("compare cells for countries with checked notes", () => {
  it("has a row set for each of them, and none for countries with a full profile", () => {
    expect(Object.keys(CHECKED_COMPARE).sort()).toEqual(Object.keys(CHECKED_NOTES).sort());
    for (const c of Object.keys(CHECKED_COMPARE)) expect(COUNTRY_LAW[c]).toBeUndefined();
  });

  it("restates only the checked notes: each filled cell has a note behind it and no number the note lacks", () => {
    const problems: string[] = [];
    for (const [country, cells] of Object.entries(CHECKED_COMPARE)) {
      for (const [row, cell] of Object.entries(cells) as [CompareRow, string | null][]) {
        const notes = CHECKED_NOTES[country]!.notes.filter((n) => ROW_TOPICS[row].includes(n.topic));
        if (cell === null) continue;
        if (!notes.length) { problems.push(`${country}/${row}: no checked note for this row`); continue; }
        const known = numbers(notes.map((n) => `${n.detail} ${n.basis ?? ""}`).join(" "));
        const extra = [...numbers(cell)].filter((n) => !known.has(n));
        if (extra.length) problems.push(`${country}/${row}: ${extra.join(", ")} not in the notes`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("puts them in the table beside the profiled countries, with sources and scope", () => {
    const c = compareCountries(["Japan", "United States", "Germany", "Atlantis"]);
    expect(c.countries).toEqual(["Japan", "United States", "Germany"]);
    for (const s of c.sections) for (const r of s.rows) expect(r.values).toHaveLength(3);
    const wage = c.sections[0]!.rows.find((r) => r.label === "Minimum wage")!;
    expect(wage.values[1]).toContain("$7.25");
    expect(wage.values[2]).toContain("€13.90");
    const small = c.sections[2]!.rows.find((r) => r.label === "Small claims")!;
    expect(small.values[1]).toContain("Texas: $20,000");
    const interest = c.sections[2]!.rows.find((r) => r.label === "Late-payment interest")!;
    expect(interest.values[1]).toContain("Washington: 12%");
    const au = compareCountries(["Australia"]).sections[0]!.rows.find((r) => r.label === "Foreign employee")!;
    expect(au.values[0]).toBe(NOT_IN_NOTES);
    const us = c.sources.find((s) => s.country === "United States")!;
    expect(us.scope).toMatch(/states differ/i);
    expect(us.sources.length).toBeGreaterThan(3);
    expect(us.sources.every((s) => s.url.startsWith("https://"))).toBe(true);
    expect(c.sources.find((s) => s.country === "Japan")!.scope).toBeNull();
    expect(c.note).toMatch(/checked between \d{4}-\d{2}-\d{2} and 2026-12-18/);
  });
});
