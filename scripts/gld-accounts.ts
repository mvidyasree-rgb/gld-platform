// Account administration for a GLD deployment (there are no demo users in production).
//
//   npm run accounts -- customer --org "Acme Ltd" --country India --email a@acme.com --name "A. Person"
//   npm run accounts -- attorney --email m@firm.com --name "Adv. M. K" --countries India --areas employment,contracts \
//                                --credential "Enrolled, Bar Council of Karnataka" --year 2009
//   npm run accounts -- admin --email ops@company.com --name "Ops Lead"
//   npm run accounts -- password --email a@acme.com
//
// Uses the same GLD_DB and GLD_DATA_KEY / GLD_URL_SECRET as the server. A one-time password is
// generated and printed (or taken from GLD_NEW_PASSWORD). New attorneys start unverified: an admin
// verifies them in Attorneys before they are matched.
import { randomBytes, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { createPlatform } from "../src/gld/platform.js";
import { hashPassword } from "../src/gld/auth.js";
import { GLD_LEGAL_AREAS } from "../src/gld/model.js";
import { systemCtx } from "../src/gld/core.js";

const [command, ...rest] = process.argv.slice(2);
const { values: o } = parseArgs({
  args: rest,
  options: {
    email: { type: "string" }, name: { type: "string" }, org: { type: "string" }, country: { type: "string" },
    countries: { type: "string" }, areas: { type: "string" }, credential: { type: "string" }, year: { type: "string" },
    headline: { type: "string" }, title: { type: "string" },
  },
});

function need(key: keyof typeof o): string {
  const v = o[key]?.trim();
  if (!v) fail(`Missing --${key}.`);
  return v;
}
function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

if (!command || !["customer", "attorney", "admin", "password"].includes(command)) fail("Usage: accounts <customer|attorney|admin|password> --email ... (see scripts/gld-accounts.ts)");
if (process.env.GLD_MODE === "production" && !(process.env.GLD_DATA_KEY && process.env.GLD_URL_SECRET)) fail("Set GLD_DATA_KEY and GLD_URL_SECRET (the server's keys).");

const p = createPlatform({ dbFile: process.env.GLD_DB ?? "data/gld.sqlite" });
const password = process.env.GLD_NEW_PASSWORD ?? randomBytes(12).toString("base64url");
if (password.length < 12) fail("GLD_NEW_PASSWORD must be at least 12 characters.");
const email = need("email").toLowerCase();
const now = new Date().toISOString();

try {
  if (command === "password") {
    const user = p.auth.users.list({ ref: email })[0] ?? fail(`No user ${email}.`);
    p.auth.users.put({ ...user, password_hash: hashPassword(password) });
    for (const s of p.auth.sessions.list({ owner_id: user.id })) p.auth.sessions.delete(s.id);
  } else if (p.auth.findByEmail(email)) {
    // Checked first, so a duplicate never leaves an organisation or a lawyer profile behind.
    fail(`An account with ${email} already exists. Use the password command to reset it.`);
  } else if (command === "admin") {
    p.auth.createUser({ email, name: need("name"), role: "admin", org_id: null, org_role: null, attorney_id: null, title: o.title ?? "GLD Operations", password });
  } else if (command === "customer") {
    const name = need("org");
    const id = `org-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}-${randomBytes(3).toString("hex")}`;
    p.orgs.put({ id, name, type: "business", country: need("country"), entities: [name], sample: false, created_at: now });
    p.subscriptions.put({ id: `sub-${id}`, org_id: id, plan: "business_essentials", status: "trialing", seats: 5, price_minor: 0, currency: "USD", interval: "month", started_at: now, renews_at: new Date(Date.now() + 30 * 86_400_000).toISOString() });
    p.auth.createUser({ email, name: need("name"), role: "customer", org_id: id, org_role: "owner", attorney_id: null, title: o.title ?? null, password });
    console.log(`Organisation ${name} (${id}) created.`);
  } else {
    const areas = need("areas").split(",").map((a) => a.trim());
    const bad = areas.filter((a) => !(GLD_LEGAL_AREAS as readonly string[]).includes(a));
    if (bad.length) fail(`Unknown practice area(s): ${bad.join(", ")}. Use: ${GLD_LEGAL_AREAS.join(", ")}.`);
    const countries = need("countries").split(",").map((c) => c.trim());
    const id = `att-${randomUUID().slice(0, 8)}`;
    const name = need("name");
    p.matching.addProfile(systemCtx, {
      id, name, email, headline: o.headline ?? "", countries, practice_areas: areas as never,
      credentials: o.credential ? [{ kind: "bar_admission", jurisdiction: countries[0]!, detail: o.credential, year: Number(o.year) || new Date().getFullYear() }] : [],
    });
    p.auth.createUser({ email, name, role: "attorney", org_id: null, org_role: null, attorney_id: id, title: null, password });
    console.log(`Attorney profile ${id} created (pending verification by an admin).`);
  }
  console.log(`${command === "password" ? "New password" : "Account"} for ${email}: ${password}`);
  console.log("Share it securely; it is not shown again.");
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  p.close();
}
