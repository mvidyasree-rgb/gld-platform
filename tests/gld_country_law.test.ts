import { describe, expect, it } from "vitest";
import { checkMinimumWage, COUNTRY_LAW, parsePay } from "../src/gld/services/country_law.js";
import { hiringChecklist, hiringShortAnswer, sampleContract } from "../src/gld/services/hiring.js";
import { SCENARIOS } from "../src/gld/services/scenarios.js";
import { GLD_COUNTRIES } from "../src/gld/model.js";
import { extractIntake } from "../src/triage/intake_extract.js";

describe("pay parsing", () => {
  it.each([
    ["PHP 500/day", 500, "PHP", "day"],
    ["₱18,000 a month", 18_000, "PHP", "month"],
    ["RM1,700 per month", 1_700, "MYR", "month"],
    ["THB 350 daily", 350, "THB", "day"],
    ["VND 5.3 million/month", 5_300_000, "VND", "month"],
    ["¥1,000/hour", 1_000, "JPY", "hour"],
    ["INR 4,50,000 per year", 450_000, "INR", "year"],
    ["S$1,500 monthly", 1_500, "SGD", "month"],
  ])("%s", (text, amount, currency, per) => {
    expect(parsePay(text)).toEqual({ amount, currency, per });
  });
});

describe("minimum wage check", () => {
  it("flags PHP 500/day against the Metro Manila wage order", () => {
    const r = checkMinimumWage("Philippines", "PHP 500/day", "Metro Manila (NCR)")!;
    expect(r.verdict).toBe("below");
    expect(r.detail).toContain("PHP 755 a day");
    expect(r.basis).toContain("NCR-28");
  });
  it("flags PHP 500/day even when the place of work isn't known (below every listed region)", () => {
    expect(checkMinimumWage("Philippines", "PHP 500/day", null)!.verdict).toBe("below");
  });
  it("converts a monthly salary to the daily rate", () => {
    expect(checkMinimumWage("Philippines", "PHP 18,000 per month", "Metro Manila (NCR)")!.verdict).toBe("below");
    expect(checkMinimumWage("Philippines", "PHP 30,000 per month", "Metro Manila (NCR)")!.verdict).toBe("ok");
  });
  it("checks each country's floor", () => {
    expect(checkMinimumWage("Malaysia", "RM1,500 per month", null)!.verdict).toBe("below");
    expect(checkMinimumWage("Malaysia", "RM1,800 per month", null)!.verdict).toBe("ok");
    expect(checkMinimumWage("Thailand", "THB 350 per day", "Bangkok")!.verdict).toBe("below");
    expect(checkMinimumWage("Thailand", "THB 330 per day", "Chiang Mai")!.verdict).toBe("below");
    expect(checkMinimumWage("Vietnam", "VND 4,000,000 per month", "Ho Chi Minh City")!.verdict).toBe("below");
    expect(checkMinimumWage("Japan", "JPY 1,100 per hour", "Tokyo")!.verdict).toBe("below");
    expect(checkMinimumWage("Japan", "JPY 1,300 per hour", "Tokyo")!.verdict).toBe("ok");
  });
  it("doesn't invent a figure where there is no single minimum wage", () => {
    expect(checkMinimumWage("India", "INR 9,000 per month", null)!.verdict).toBe("unknown");
    expect(checkMinimumWage("Singapore", "SGD 5,000 per month", null)!.verdict).toBe("unknown");
    expect(checkMinimumWage("Singapore", "SGD 1,500 per month", null)!.verdict).toBe("maybe");
  });
  it("asks to convert pay in another currency", () => {
    const r = checkMinimumWage("Philippines", "USD 300 per month", "Metro Manila (NCR)")!;
    expect(r.verdict).toBe("unknown");
    expect(r.detail).toMatch(/Convert it to PHP/);
  });
});

describe("hiring uses the country's law", () => {
  const contractor = { worker_type: "Independent contractor / freelancer", engaging_entity: "Our company registered in the Philippines", work_location: "Metro Manila (NCR)", pay: "PHP 500/day", control: "We set hours and supervise the work", equipment: "We do" };
  it("a freelancer paid below the minimum wage is a misclassification signal", () => {
    const list = hiringChecklist("Philippines", contractor);
    const wage = list.find((c) => c.topic === "Pay compared with the minimum wage")!;
    expect(wage.status).toBe("risk");
    expect(wage.detail).toContain("PHP 755");
    expect(list.find((c) => c.topic === "Worker classification")!.detail).toMatch(/provide the equipment.*paid by the day/);
    expect(hiringShortAnswer("Philippines", contractor)).toMatch(/PHP 500\/day is below the minimum wage/);
  });
  it("an employee paid below the minimum wage gets a risk item and no unlawful salary in the contract", () => {
    const a = { ...contractor, worker_type: "Employee" };
    expect(hiringChecklist("Philippines", a).find((c) => c.topic === "Minimum wage")!.status).toBe("risk");
    expect(sampleContract("Philippines", a).text).toContain("[salary of at least PHP 755 a day");
    expect(hiringShortAnswer("Philippines", a)).toMatch(/must be raised/);
  });
  it.each(["Singapore", "Malaysia", "Thailand", "Vietnam", "Japan", "India"])("%s employee checklist and contract use local law", (country) => {
    const law = COUNTRY_LAW[country]!;
    const a = { worker_type: "Employee", engaging_entity: `Our company registered in ${country}`, pay: law.payExample };
    const list = hiringChecklist(country, a);
    for (const p of law.employee) expect(list.map((c) => c.topic)).toContain(p.topic);
    const text = sampleContract(country, a).text;
    expect(text).toContain(law.contract.leave.slice(0, 40));
    expect(text).not.toMatch(/undefined|NaN|\[object/);
  });
});

describe("the other scenarios use the country's law", () => {
  const sc = (id: string) => SCENARIOS[id]!;
  it("Japan: 30 days' notice to end a long freelance engagement", () => {
    const r = sc("contractor_exit").result("Japan", { written_contract: "Yes, signed", termination_terms: "Either party may end it with notice", engagement_length: "1–3 years", reason: "Performance" }, { description: "" });
    expect(r.checklist.map((c) => c.topic)).toContain("30 days' notice under the Freelance Act");
    expect(r.drafts[0]!.text).toMatch(/not less than 30 days/);
  });
  it.each([["Singapore", "Letter of Demand"], ["Malaysia", "Letter of Demand"], ["Thailand", "Demand Letter"], ["Vietnam", "Formal Demand for Payment"], ["Japan", "Notice of Demand for Payment"]])("%s demand letter", (country, title) => {
    const r = sc("send_notice").result(country, { amount: "100,000", deadline: "7 days" }, { description: "" });
    expect(r.drafts[0]!.title).toBe(title);
    expect(r.checklist.length).toBeGreaterThan(3);
  });
  it("Thailand warns about the 2-year limitation period", () => {
    const r = sc("unpaid_invoice").result("Thailand", { amount: "THB 250,000" }, { description: "" });
    expect(r.checklist.some((c) => /2 years/.test(c.detail) && c.status === "risk")).toBe(true);
  });
  it("court deadlines for a notice received", () => {
    const r = sc("notice_received").result("Thailand", { sender_type: "A court or tribunal (summons or claim)" }, { description: "" });
    expect(r.checklist.find((c) => /strict deadline/.test(c.topic))!.detail).toMatch(/15 days/);
  });
});

describe("countries", () => {
  it("supports the new countries and detects them in text", () => {
    for (const c of ["Malaysia", "Thailand", "Vietnam", "Japan"]) expect(GLD_COUNTRIES).toContain(c);
    expect(extractIntake({ text: "We need to hire a developer in Kuala Lumpur" }).country).toBe("Malaysia");
    expect(extractIntake({ text: "Our customer in Bangkok won't pay" }).country).toBe("Thailand");
    expect(extractIntake({ text: "A freelancer in Ho Chi Minh City" }).country).toBe("Vietnam");
    expect(extractIntake({ text: "We want to engage a designer in Tokyo" }).country).toBe("Japan");
  });
});

import { attachSources, checkFigures, compareCountries, dropWrongFigures } from "../src/gld/services/country_law.js";

describe("sources and checked dates", () => {
  it("links each checklist item to a source for covered countries", () => {
    const items = attachSources("Philippines", hiringChecklist("Philippines", { worker_type: "Employee", work_location: "Metro Manila (NCR)", pay: "PHP 500/day", personal_data: "Yes" }));
    expect(items.every((c) => c.source?.url.startsWith("https://") && c.checked_on)).toBe(true);
    expect(items.find((c) => c.topic === "Minimum wage")!.source!.url).toContain("ncr-wage-hike");
    expect(items.find((c) => c.topic === "Data privacy")!.source!.url).toContain("privacy.gov.ph");
  });
  it("leaves other countries unchanged", () => {
    const items = [{ topic: "X", detail: "Y", status: "check", basis: null }];
    expect(attachSources("Germany", items)).toEqual(items);
  });
});

describe("country comparison", () => {
  it("compares the chosen countries side by side", () => {
    const c = compareCountries(["Philippines", "Japan", "Atlantis"]);
    expect(c.countries).toEqual(["Philippines", "Japan"]);
    const wage = c.sections[0]!.rows.find((r) => r.label === "Minimum wage")!;
    expect(wage.values[0]).toContain("PHP 755");
    expect(wage.values[1]).toContain("JPY 1,085–1,280");
    for (const s of c.sections) for (const r of s.rows) expect(r.values).toHaveLength(2);
    expect(c.sources.every((s) => s.sources.length > 0)).toBe(true);
  });
});

describe("AI figure check", () => {
  it("catches an out-of-date minimum wage", () => {
    const w = checkFigures("Philippines", "The Metro Manila minimum wage is PHP 570–645/day (2024).");
    expect(w).toHaveLength(1);
    expect(w[0]!.expected).toContain("PHP 755");
  });
  it("accepts the checked figures and other regions' rates", () => {
    expect(checkFigures("Philippines", "The minimum wage in Metro Manila is PHP 755 a day.")).toEqual([]);
    expect(checkFigures("Philippines", "In Davao the minimum wage is PHP 540 a day.")).toEqual([]);
    expect(checkFigures("Japan", "Osaka's minimum wage is ¥1,177 an hour.")).toEqual([]);
    expect(checkFigures("Japan", "The minimum wage is ¥900 an hour.")).toHaveLength(1);
  });
  it("ignores the pay the customer entered", () => {
    expect(checkFigures("Malaysia", "Your pay of RM1,500 is below the minimum wage of RM1,700.", [1500])).toEqual([]);
  });
  it("drops a wrong sentence from a question hint", () => {
    expect(dropWrongFigures("Philippines", "Wage orders change. The NCR minimum wage is PHP 610 a day. Ask where they work.")).toBe("Wage orders change. Ask where they work.");
  });
});
