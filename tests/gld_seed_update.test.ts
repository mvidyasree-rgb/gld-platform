import { describe, expect, it } from "vitest";
import { createPlatform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";

describe("re-seeding sample attorneys", () => {
  it("adds practice areas newly given to a sample profile, keeping the existing ones", () => {
    const p = createPlatform({ claude: null, research: null });
    try {
      seedNetwork(p);
      const s = p.matching.profiles.get("att-santos")!;
      p.matching.profiles.put({ ...s, practice_areas: ["employment", "data_privacy", "contracts"] as never, headline: "Old headline" });
      seedNetwork(p);
      const after = p.matching.profiles.get("att-santos")!;
      expect(after.practice_areas).toEqual(["employment", "data_privacy", "contracts", "disputes"]);
      expect(after.headline).toMatch(/disputes/);
      // A profile whose areas already match is left alone.
      expect(p.matching.profiles.get("att-reyes")!.practice_areas).toEqual(["employment", "contracts"]);
    } finally {
      p.close();
    }
  });
});
