// UAT test data for a GLD deployment: the sample attorney network (shown to customers as
// "Sample profile") and illustrative rate cards, so the paid attorney journey can be tested end
// to end. Remove it before real clients use GLD.
//
//   npm run uat-data -- add      load attorneys, their logins and rate cards (once)
//   npm run uat-data -- update   top up loaded data: new sample attorneys, regions, missing rate cards
//   npm run uat-data -- status   show what is loaded
//   npm run uat-data -- remove   take the sample attorneys out of matching, delete their logins
//                                and the sample rate cards
//
// Attorney logins share one password, generated and printed (or taken from GLD_NEW_PASSWORD).
// Uses the same GLD_DB and GLD_DATA_KEY / GLD_URL_SECRET as the server.
import { randomBytes } from "node:crypto";
import { systemCtx } from "../src/gld/core.js";
import { createPlatform } from "../src/gld/platform.js";
import { seedNetwork } from "../src/gld/seed.js";

const KEY = "uat_data";
interface UatRecord { added_at: string; attorneys: string[]; rateCards: string[]; users: string[] }

const command = process.argv[2];
if (!command || !["add", "update", "status", "remove"].includes(command)) {
  console.error("Usage: uat-data <add|update|status|remove>");
  process.exit(1);
}
if (process.env.GLD_MODE === "production" && !(process.env.GLD_DATA_KEY && process.env.GLD_URL_SECRET)) {
  console.error("Set GLD_DATA_KEY and GLD_URL_SECRET (the server's keys).");
  process.exit(1);
}

const p = createPlatform({ dbFile: process.env.GLD_DB ?? "data/gld.sqlite" });
const stored = p.db.meta(KEY);
const record: UatRecord | null = stored ? (JSON.parse(stored) as UatRecord) : null;

try {
  if (command === "status") {
    if (!record) console.log("No UAT data loaded.");
    else {
      console.log(`UAT data loaded ${record.added_at}: ${record.attorneys.length} sample attorneys, ${record.users.length} attorney logins, ${record.rateCards.length} rate cards.`);
      for (const id of record.users) {
        const u = p.auth.getUser(id);
        if (u) console.log(`  ${u.email}  (${u.name})`);
      }
    }
  } else if (command === "add") {
    if (record) {
      console.log("UAT data is already loaded. Run `status` to see it, or `remove` first.");
    } else {
      const password = process.env.GLD_NEW_PASSWORD ?? randomBytes(12).toString("base64url");
      if (password.length < 12) throw new Error("GLD_NEW_PASSWORD must be at least 12 characters.");
      const { attorneys, rateCards } = seedNetwork(p);
      const users: string[] = [];
      for (const id of attorneys) {
        const a = p.matching.profiles.get(id)!;
        if (a.verification.status !== "verified" || p.auth.findByEmail(a.email)) continue;
        users.push(p.auth.createUser({ email: a.email, name: a.name, role: "attorney", org_id: null, org_role: null, attorney_id: id, title: null, password }).id);
      }
      const added: UatRecord = { added_at: new Date().toISOString(), attorneys, rateCards, users };
      p.db.setMeta(KEY, JSON.stringify(added));
      p.audit.record(systemCtx, "platform.uat_data_added", { type: "platform", id: KEY }, `UAT data added: ${attorneys.length} sample attorneys, ${users.length} logins, ${rateCards.length} rate cards.`, null);
      console.log(`Added ${attorneys.length} sample attorneys (${users.length} with logins) and ${rateCards.length} rate cards.`);
      for (const id of users) console.log(`  ${p.auth.getUser(id)!.email}`);
      console.log(`Attorney password (all UAT attorney logins): ${password}`);
    }
  } else if (command === "update") {
    // Top up loaded UAT data: new sample attorneys (with logins), regions on older profiles, missing rate cards.
    if (!record) {
      console.log("No UAT data loaded. Run `add` first.");
    } else {
      const password = process.env.GLD_NEW_PASSWORD ?? randomBytes(12).toString("base64url");
      if (password.length < 12) throw new Error("GLD_NEW_PASSWORD must be at least 12 characters.");
      const { attorneys, rateCards } = seedNetwork(p);
      const users: string[] = [];
      for (const id of attorneys) {
        const a = p.matching.profiles.get(id)!;
        if (a.verification.status !== "verified" || p.auth.findByEmail(a.email)) continue;
        users.push(p.auth.createUser({ email: a.email, name: a.name, role: "attorney", org_id: null, org_role: null, attorney_id: id, title: null, password }).id);
      }
      const merged: UatRecord = { ...record, attorneys: [...record.attorneys, ...attorneys], rateCards: [...record.rateCards, ...rateCards], users: [...record.users, ...users] };
      p.db.setMeta(KEY, JSON.stringify(merged));
      p.audit.record(systemCtx, "platform.uat_data_updated", { type: "platform", id: KEY }, `UAT data updated: ${attorneys.length} new sample attorneys, ${users.length} logins, ${rateCards.length} rate cards.`, null);
      console.log(`Added ${attorneys.length} sample attorneys (${users.length} with logins) and ${rateCards.length} rate cards; regions filled in on existing profiles.`);
      for (const id of users) console.log(`  ${p.auth.getUser(id)!.email}`);
      if (users.length && !process.env.GLD_NEW_PASSWORD) console.log(`Attorney password (new UAT attorney logins): ${password}`);
    }
  } else if (command === "remove") {
    if (!record) {
      console.log("No UAT data loaded.");
    } else {
      const now = new Date().toISOString();
      for (const id of record.attorneys) {
        const a = p.matching.profiles.get(id);
        if (a) p.matching.profiles.put({ ...a, verification: { status: "rejected", checked_at: now, checked_by: "uat-data remove", note: "UAT sample profile removed." } });
      }
      for (const id of record.users) {
        for (const s of p.auth.sessions.list({ owner_id: id })) p.auth.sessions.delete(s.id);
        p.auth.users.delete(id);
      }
      for (const id of record.rateCards) p.rates.cards.delete(id);
      p.db.setMeta(KEY, "");
      p.audit.record(systemCtx, "platform.uat_data_removed", { type: "platform", id: KEY }, "UAT data removed: sample attorneys unmatched, their logins and the sample rate cards deleted.", null);
      console.log(`Removed: ${record.attorneys.length} sample attorneys taken out of matching, ${record.users.length} logins and ${record.rateCards.length} rate cards deleted.`);
    }
  }
} finally {
  p.close();
}
