import { describe, expect, it } from "vitest";
import { createPlatform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";

describe("re-seeding sample attorneys", () => {
  it("adds practice areas newly given to a sample profile, in the profile and in matching", async () => {
    const p = createPlatform({ claude: null, research: null });
    try {
      seedNetwork(p);
      // As on a server seeded before Atty. Santos took disputes work.
      const s = p.matching.profiles.get("att-santos")!;
      p.matching.profiles.put({ ...s, practice_areas: ["employment", "data_privacy", "contracts"] as never, headline: "Old headline" });
      const rec = p.matching.directory.records.get("att-santos")!;
      p.matching.directory.records.put({ ...rec, legal_areas: rec.legal_areas.filter((a) => a !== "litigation_regulatory") });
      expect((await p.matching.recommend({ country: "Philippines", legal_area: "disputes" })).map((r) => r.attorney_id)).not.toContain("att-santos");

      seedNetwork(p);
      const after = p.matching.profiles.get("att-santos")!;
      expect(after.practice_areas).toEqual(["employment", "data_privacy", "contracts", "disputes"]);
      expect(after.headline).toMatch(/disputes/);
      expect((await p.matching.recommend({ country: "Philippines", legal_area: "disputes" })).map((r) => r.attorney_id)).toContain("att-santos");
      // A profile whose areas already match is left alone.
      expect(p.matching.profiles.get("att-reyes")!.practice_areas).toEqual(["employment", "contracts"]);
    } finally {
      p.close();
    }
  });

  it("repairs a matching record that lacks an area the profile already has", async () => {
    const p = createPlatform({ claude: null, research: null });
    try {
      seedNetwork(p);
      const rec = p.matching.directory.records.get("att-santos")!;
      p.matching.directory.records.put({ ...rec, legal_areas: rec.legal_areas.filter((a) => a !== "litigation_regulatory") });
      seedNetwork(p);
      expect((await p.matching.recommend({ country: "Philippines", legal_area: "disputes" })).map((r) => r.attorney_id)).toContain("att-santos");
    } finally {
      p.close();
    }
  });
});
