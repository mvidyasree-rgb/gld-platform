// PYNK Admin "Create user": customer, lawyer and admin logins created from the admin portal with a
// temporary password that is shown once and must be changed at first sign-in. Fictional data only.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { temporaryPassword } from "../src/gld/auth.js";
import { systemCtx } from "../src/gld/core.js";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { createTestCustomer, createTestLawyer } from "./helpers/accounts.js";

const ADMIN_PW = "admin-password-for-tests";
const NEW_PW = "my own new long password";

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
    return { status: res.status, body: (await res.json()) as any, cache: res.headers.get("cache-control") };
  }
  get = (p: string) => this.call("GET", p);
  post = (p: string, b?: unknown) => this.call("POST", p, b);
  login = async (email: string, password: string) => (await this.post("/auth/login", { email, password })).status;
}

const CUSTOMER = { account_type: "customer", name: "Tan Mei Ling", email: "meiling@harbourline.example", organisation: "Harbourline Logistics Pte Ltd", country: "Singapore", title: "HR Manager" };
const LAWYER = { account_type: "attorney", name: "Daniel Koh", email: "daniel.koh@counsel.example", countries: ["Singapore"], practice_areas: ["employment"], bar_admission: "Advocate & Solicitor, Supreme Court of Singapore", year_admitted: 2014, headline: "Employment, Singapore" };
const ADMIN = { account_type: "admin", name: "Priya Nair", email: "priya.ops@pynk.example", title: "PYNK Operations" };

describe("PYNK Admin: create user", () => {
  const clock = new Date("2026-12-17T09:00:00Z");
  let p: Platform;
  let server: Server;
  let base: string;
  const admin = async () => { const c = new Client(base); expect(await c.login("admin@gld.example", ADMIN_PW)).toBe(200); return c; };

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    p.auth.createUser({ email: "admin@gld.example", name: "GLD Admin", role: "admin", org_id: null, org_role: null, attorney_id: null, title: null, password: ADMIN_PW });
    server = createGldServer({ platform: p, demo: false, bench: false, signup: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("generates strong, random temporary passwords", () => {
    const a = temporaryPassword(), b = temporaryPassword();
    expect(a).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(a).not.toBe(b);
  });

  it("creates a customer login linked to a new organisation on a trial", async () => {
    const c = await admin();
    const r = await c.post("/admin/users", CUSTOMER);
    expect(r.status).toBe(201);
    expect(r.cache).toBe("no-store");
    expect(r.body.username).toBe(CUSTOMER.email);
    expect(r.body.temporary_password).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(r.body.user).toMatchObject({ role: "customer", org_role: "owner", attorney_id: null, title: "HR Manager", must_change_password: true });
    expect(r.body.user.password_hash).toBeUndefined();
    const org = p.orgs.get(r.body.user.org_id)!;
    expect(org).toMatchObject({ name: CUSTOMER.organisation, country: "Singapore", type: "business", sample: false });
    expect(r.body.organisation.id).toBe(org.id);
    expect(p.subscriptions.list({ org_id: org.id })[0]).toMatchObject({ status: "trialing", plan: "business_essentials" });
    expect(p.audit.list({ target_id: r.body.user.id }).some((l) => l.action === "account.created_by_admin")).toBe(true);
  });

  it("creates a lawyer login with a linked profile that stays pending until verified", async () => {
    const c = await admin();
    const r = await c.post("/admin/users", LAWYER);
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ role: "attorney", org_id: null, must_change_password: true });
    const id = r.body.user.attorney_id as string;
    expect(id).toMatch(/^att-/);
    const profile = p.matching.profiles.get(id)!;
    expect(profile).toMatchObject({ name: LAWYER.name, email: LAWYER.email, countries: ["Singapore"], practice_areas: ["employment"], sample: false });
    expect(profile.verification.status).toBe("pending");
    expect(p.auth.userForAttorney(id)?.email).toBe(LAWYER.email);
    // Pending profiles are never matched.
    expect((await p.matching.recommend({ country: "Singapore", legal_area: "employment" })).map((x) => x.attorney_id)).not.toContain(id);
    // Existing verification still works on it.
    expect((await c.post(`/admin/attorneys/${id}/verify`, { decision: "verified", note: "Checked the roll." })).status).toBe(200);
    expect(p.matching.profiles.get(id)!.verification.status).toBe("verified");
    expect((await p.matching.recommend({ country: "Singapore", legal_area: "employment" })).map((x) => x.attorney_id)).toContain(id);
  });

  it("creates another PYNK Admin with no organisation", async () => {
    const c = await admin();
    const r = await c.post("/admin/users", ADMIN);
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ role: "admin", org_id: null, org_role: null, attorney_id: null, title: "PYNK Operations", must_change_password: true });
    expect(r.body.organisation).toBeNull();
  });

  it("rejects duplicate emails, in any letter case", async () => {
    const c = await admin();
    for (const email of ["admin@gld.example", "MEILING@harbourline.example", "daniel.koh@counsel.example"]) {
      const r = await c.post("/admin/users", { ...ADMIN, email });
      expect(r.status).toBe(409);
      expect(r.body.error).toBe(`A user with ${email.toLowerCase()} already exists. No account was created. To give them a new password, use Reset password on their row in Users & access.`);
    }
    expect(p.auth.listUsers({ role: "admin" })).toHaveLength(2);
  });

  it("validates the fields for each account type", async () => {
    const c = await admin();
    const bad = [
      { ...CUSTOMER, email: "not-an-email" },
      { ...CUSTOMER, email: "x1@new.example", organisation: "" },
      { ...CUSTOMER, email: "x2@new.example", country: "" },
      { ...LAWYER, email: "x3@new.example", practice_areas: [] },
      { ...LAWYER, email: "x4@new.example", countries: [] },
      { ...LAWYER, email: "x5@new.example", bar_admission: "" },
      { ...ADMIN, email: "x6@new.example", name: "" },
      { ...ADMIN, email: "x7@new.example", account_type: "superuser" },
      { ...ADMIN, email: "x8@new.example", password: "chosen by the admin" }, // the password is always generated
      { ...ADMIN, email: "x9@new.example", role: "admin" },
      { account_type: "attorney", name: "No Profile Yet", email: "x10@new.example" }, // no profile to link: its details are required
    ];
    for (const body of bad) expect((await c.post("/admin/users", body)).status, JSON.stringify(body)).toBe(400);
    for (let i = 1; i <= 10; i++) expect(p.auth.findByEmail(`x${i}@new.example`)).toBeUndefined();
    expect(p.matching.profiles.list().some((a) => a.email === "x10@new.example")).toBe(false);
    expect((await c.post("/admin/users", { account_type: "attorney", name: "No Profile Yet", email: "x10@new.example", countries: ["Singapore"] })).body.error).toBe("No lawyer profile uses x10@new.example yet, so a new one will be created: add the practice areas, bar admission, year admitted.");
  });

  it("is only available to signed-in PYNK Admins", async () => {
    const anon = new Client(base);
    expect((await anon.post("/admin/users", { ...CUSTOMER, email: "anon@new.example" })).status).toBe(401);
    // Existing customer and lawyer accounts (created directly, as the CLI does).
    const customer = new Client(base);
    createTestCustomer(p, { organisation: "Self Serve Ltd", country: "India", name: "Asha Iyer", email: "asha@selfserve.example", password: "a long test password" });
    expect(await customer.login("asha@selfserve.example", "a long test password")).toBe(200);
    const lawyer = new Client(base);
    createTestLawyer(p, { name: "Adv. Self Applied", email: "self@law.example", password: "another long password", countries: ["India"], practice_areas: ["employment"], bar_admission: "Bar Council of Delhi", year_admitted: 2015 });
    expect(await lawyer.login("self@law.example", "another long password")).toBe(200);
    for (const c of [customer, lawyer]) {
      for (const body of [{ ...ADMIN, email: "esc-admin@new.example" }, { ...LAWYER, email: "esc-lawyer@new.example" }, { ...CUSTOMER, email: "esc-cust@new.example" }]) {
        expect((await c.post("/admin/users", body)).status).toBe(403);
      }
    }
    for (const e of ["anon@new.example", "esc-admin@new.example", "esc-lawyer@new.example", "esc-cust@new.example"]) expect(p.auth.findByEmail(e)).toBeUndefined();
  });

  it("shows the temporary password only once and stores only its hash", async () => {
    const c = await admin();
    const r = await c.post("/admin/users", { ...ADMIN, name: "Once Only", email: "once@pynk.example" });
    const pw = r.body.temporary_password as string;
    const stored = p.auth.users.get(r.body.user.id)!;
    expect(stored.password_hash).toMatch(/^scrypt\$/);
    expect(JSON.stringify(stored)).not.toContain(pw);
    const list = await c.get("/admin/users");
    expect(JSON.stringify(list.body)).not.toContain(pw);
    expect(JSON.stringify(list.body)).not.toContain("password_hash");
    expect(list.body.users.find((u: { email: string }) => u.email === "once@pynk.example").must_change_password).toBe(true);
    expect(JSON.stringify(p.audit.list({ target_id: r.body.user.id }))).not.toContain(pw);
    // Nothing else returns it again: there is no endpoint to read a user's password.
    expect((await c.get(`/admin/users/${r.body.user.id}`)).status).toBe(404);
  });

  it("makes the user change the temporary password at first sign-in", async () => {
    const c = await admin();
    const r = await c.post("/admin/users", { ...CUSTOMER, name: "First Login", email: "first@harbour.example", organisation: "First Login Pte Ltd" });
    const temp = r.body.temporary_password as string;
    const u = new Client(base);
    expect(await u.login("first@harbour.example", temp)).toBe(200);
    const me = await u.get("/me");
    expect(me.status).toBe(200);
    expect(me.body.user.must_change_password).toBe(true);
    // Everything else is refused until the password is changed.
    for (const path of ["/notifications", "/matters"]) {
      const blocked = await u.get(path);
      expect(blocked.status).toBe(403);
      expect(blocked.body.error).toBe("Change your temporary password to continue.");
    }
    expect((await u.post("/matters", { description: "We want to hire an employee in Singapore." })).status).toBe(403);
    // The normal password change, with the temporary password as the current one.
    expect((await u.post("/me/password", { current_password: "wrong temporary password", new_password: NEW_PW })).status).toBe(400);
    expect((await u.post("/me/password", { current_password: temp, new_password: NEW_PW })).status).toBe(200);
    expect((await u.get("/me")).body.user.must_change_password).toBeUndefined();
    expect((await u.get("/notifications")).status).toBe(200);
    expect(p.auth.users.get(r.body.user.id)!.must_change_password).toBeUndefined();
    // Old temporary password no longer works; the new one does.
    expect(await new Client(base).login("first@harbour.example", temp)).toBe(401);
    expect(await new Client(base).login("first@harbour.example", NEW_PW)).toBe(200);
  });

  it("a one-time reset link also replaces a temporary password", async () => {
    const c = await admin();
    const r = await c.post("/admin/users", { ...LAWYER, name: "Reset Path", email: "reset.path@counsel.example" });
    const link = await c.post(`/admin/users/${r.body.user.id}/reset-link`);
    expect(link.status).toBe(201);
    expect((await new Client(base).post("/auth/reset", { token: link.body.token, password: NEW_PW })).status).toBe(200);
    const u = new Client(base);
    expect(await u.login("reset.path@counsel.example", NEW_PW)).toBe(200);
    expect((await u.get("/me")).body.user.must_change_password).toBeUndefined();
    expect((await u.get("/attorney/profile")).status).toBe(200);
  });

  it("existing sign-in, self-service accounts and the existing admin are unaffected", async () => {
    const c = await admin();
    expect((await c.get("/admin/users")).status).toBe(200);
    expect((await c.get("/notifications")).status).toBe(200);
    // Accounts created with a chosen password (CLI, earlier sign-ups) are never asked to change it.
    for (const email of ["asha@selfserve.example", "self@law.example"]) expect(p.auth.findByEmail(email)!.must_change_password).toBeUndefined();
    const s = new Client(base);
    expect(await s.login("asha@selfserve.example", "a long test password")).toBe(200);
    expect((await s.get("/notifications")).status).toBe(200);
    // A self-applied lawyer still starts pending.
    const self = p.auth.findByEmail("self@law.example")!;
    expect(p.matching.profiles.get(self.attorney_id!)!.verification.status).toBe("pending");
  });
});

describe("PYNK Admin: temporary password expiry and duplicate lawyer profiles", () => {
  const DAY = 86_400_000;
  let clock = new Date("2026-12-17T09:00:00Z");
  const advance = (ms: number) => { clock = new Date(clock.getTime() + ms); };
  let p: Platform;
  let server: Server;
  let base: string;
  const admin = async () => { const c = new Client(base); expect(await c.login("admin@gld.example", ADMIN_PW)).toBe(200); return c; };

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    p.auth.createUser({ email: "admin@gld.example", name: "GLD Admin", role: "admin", org_id: null, org_role: null, attorney_id: null, title: null, password: ADMIN_PW });
    server = createGldServer({ platform: p, demo: false, bench: false, signup: true });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("expires an unchanged temporary password after 7 days; an admin reset link restores access", async () => {
    const c = await admin();
    const created = clock.getTime();
    const r = await c.post("/admin/users", { ...CUSTOMER, name: "Late Starter", email: "late@harbour.example", organisation: "Late Starter Pte Ltd" });
    expect(r.status).toBe(201);
    expect(Date.parse(r.body.user.temporary_password_expires_at)).toBe(created + 7 * DAY);
    // Also listed for admins (without any password).
    const listed = (await c.get("/admin/users")).body.users.find((u: { email: string }) => u.email === "late@harbour.example");
    expect(listed.temporary_password_expires_at).toBe(r.body.user.temporary_password_expires_at);
    // Still works just before the deadline...
    advance(7 * DAY - 60 * 60_000);
    const u = new Client(base);
    expect(await u.login("late@harbour.example", r.body.temporary_password)).toBe(200);
    expect((await u.get("/me")).status).toBe(200);
    // ...and the open session ends once it passes (well before the 12-hour session limit).
    advance(2 * 60 * 60_000);
    expect((await u.get("/me")).status).toBe(401);
    expect((await u.post("/me/password", { current_password: r.body.temporary_password, new_password: NEW_PW })).status).toBe(401);
    // Signing in again gives a clear message, but only with the right password.
    const expired = await new Client(base).post("/auth/login", { email: "late@harbour.example", password: r.body.temporary_password });
    expect(expired.status).toBe(403);
    expect(expired.body.error).toBe("Your temporary password has expired. Contact your PYNK Admin for a password reset link.");
    const wrong = await new Client(base).post("/auth/login", { email: "late@harbour.example", password: "not the temporary password" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe("Email or password is incorrect.");
    // The admin issues a one-time reset link; the user sets their own password and is back in.
    const a2 = await admin();
    const link = await a2.post(`/admin/users/${r.body.user.id}/reset-link`);
    expect(link.status).toBe(201);
    expect((await new Client(base).post("/auth/reset", { token: link.body.token, password: NEW_PW })).status).toBe(200);
    const stored = p.auth.users.get(r.body.user.id)!;
    expect(stored.must_change_password).toBeUndefined();
    expect(stored.temporary_password_expires_at).toBeUndefined();
    const back = new Client(base);
    expect(await back.login("late@harbour.example", NEW_PW)).toBe(200);
    expect((await back.get("/matters")).status).toBe(200);
    expect(await new Client(base).login("late@harbour.example", r.body.temporary_password)).toBe(401);
  });

  it("does not expire passwords users chose themselves, or accounts not created by an admin", async () => {
    const c = await admin();
    const r = await c.post("/admin/users", { ...ADMIN, name: "Prompt Changer", email: "prompt@pynk.example" });
    const u = new Client(base);
    expect(await u.login("prompt@pynk.example", r.body.temporary_password)).toBe(200);
    expect((await u.post("/me/password", { current_password: r.body.temporary_password, new_password: NEW_PW })).status).toBe(200);
    // Existing customer accounts with chosen passwords (created directly, no temporary flag).
    createTestCustomer(p, { organisation: "Self Serve Pte Ltd", country: "Singapore", name: "Self Serve", email: "self@serve.example", password: "a long test password" });
    p.auth.createUser({ email: "cli@ops.example", name: "CLI Account", role: "customer", org_id: null, org_role: null, attorney_id: null, title: null, password: "cli chosen long password" });
    advance(30 * DAY);
    expect(await new Client(base).login("prompt@pynk.example", NEW_PW)).toBe(200);
    expect(await new Client(base).login("self@serve.example", "a long test password")).toBe(200);
    expect(await new Client(base).login("cli@ops.example", "cli chosen long password")).toBe(200);
    expect(await new Client(base).login("admin@gld.example", ADMIN_PW)).toBe(200);
  });

  it("refuses a lawyer email that already has a login, and still creates new lawyers", async () => {
    const c = await admin();
    // A lawyer who already has a login (e.g. created with the CLI) is refused too.
    createTestLawyer(p, { name: "Adv. Applied", email: "applied@law.example", password: "another long password", countries: ["India"], practice_areas: ["employment"], bar_admission: "Bar Council of Delhi", year_admitted: 2015 });
    expect((await c.post("/admin/users", { ...LAWYER, email: "applied@law.example" })).status).toBe(409);
    // A new email still works.
    expect((await c.post("/admin/users", { ...LAWYER, email: "new.lawyer@counsel.example" })).status).toBe(201);
  });
});

describe("one lawyer profile per email, on every admin-controlled path", () => {
  let p: Platform;
  let server: Server;
  let base: string;
  const admin = async () => { const c = new Client(base); expect(await c.login("admin@gld.example", ADMIN_PW)).toBe(200); return c; };
  const PROFILE = { name: "Wei Tan", countries: ["Singapore"], practice_areas: ["employment"], credentials: [{ kind: "bar_admission", jurisdiction: "Singapore", detail: "Advocate & Solicitor (test)", year: 2012 }] };

  beforeAll(async () => {
    p = createPlatform({ claude: null, research: null });
    p.auth.createUser({ email: "admin@gld.example", name: "GLD Admin", role: "admin", org_id: null, org_role: null, attorney_id: null, title: null, password: ADMIN_PW });
    server = createGldServer({ platform: p, demo: false, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("Add attorney (profile only) refuses an email that already has a profile, in any letter case", async () => {
    const c = await admin();
    expect((await c.post("/admin/attorneys", { id: "att-wei", email: "wei.tan@counsel.example", ...PROFILE })).status).toBe(201);
    const count = p.matching.profiles.list().length;
    const dup = await c.post("/admin/attorneys", { id: "att-wei-2", email: "WEI.TAN@counsel.example", ...PROFILE });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("A lawyer profile already exists for wei.tan@counsel.example: Wei Tan (att-wei, verification pending). No profile was created. Review the existing profile in Attorneys instead of adding another.");
    expect(p.matching.profiles.get("att-wei-2")).toBeUndefined();
    expect(p.matching.profiles.list()).toHaveLength(count);
    // A profile made by Create user (with its login) blocks Add attorney too.
    const created = await c.post("/admin/users", { ...LAWYER, email: "lawyer.login@counsel.example" });
    expect(created.status).toBe(201);
    expect((await c.post("/admin/attorneys", { id: "att-shadow", email: "lawyer.login@counsel.example", ...PROFILE })).status).toBe(409);
    expect(p.matching.profiles.list()).toHaveLength(count + 1);
    // Verification of the original profile still works.
    expect((await c.post("/admin/attorneys/att-wei/verify", { decision: "rejected", note: "Not on the roll." })).status).toBe(200);
    expect(p.matching.profiles.get("att-wei")!.verification.status).toBe("rejected");
  });

  it("only PYNK Admins can add attorney profiles", async () => {
    const customer = new Client(base);
    createTestCustomer(p, { organisation: "Profile Probe Ltd", country: "Singapore", name: "Probe", email: "probe@probe.example", password: "a long test password" });
    expect(await customer.login("probe@probe.example", "a long test password")).toBe(200);
    expect((await customer.post("/admin/attorneys", { id: "att-probe", email: "probe.lawyer@counsel.example", ...PROFILE })).status).toBe(403);
    expect((await new Client(base).post("/admin/attorneys", { id: "att-anon", email: "anon.lawyer@counsel.example", ...PROFILE })).status).toBe(401);
    expect(p.matching.profiles.get("att-probe")).toBeUndefined();
    expect(p.matching.profiles.get("att-anon")).toBeUndefined();
  });

  it("the account CLI refuses duplicates before creating an organisation or profile", () => {
    const dir = mkdtempSync(join(tmpdir(), "gld-cli-"));
    const db = join(dir, "cli.sqlite");
    const cli = (...args: string[]) => spawnSync(process.execPath, [join("node_modules", "tsx", "dist", "cli.mjs"), "scripts/gld-accounts.ts", ...args], { encoding: "utf8", env: { ...process.env, GLD_DB: db, GLD_MODE: "", GLD_NEW_PASSWORD: "cli chosen long password" } });
    try {
      expect(cli("customer", "--org", "Cli Org", "--country", "Singapore", "--email", "cli.user@cli.example", "--name", "Cli User").status).toBe(0);
      expect(cli("attorney", "--email", "cli.law@cli.example", "--name", "Cli Law", "--countries", "Singapore", "--areas", "employment").status).toBe(0);
      // Same login email (any case): refused before anything is created.
      const again = cli("customer", "--org", "Second Org", "--country", "Singapore", "--email", "CLI.USER@cli.example", "--name", "Again");
      expect(again.status).toBe(1);
      expect(again.stderr).toContain("An account with cli.user@cli.example already exists.");
      expect(cli("attorney", "--email", "cli.user@cli.example", "--name", "Again", "--countries", "Singapore", "--areas", "employment").status).toBe(1);
      const q = createPlatform({ dbFile: db, claude: null, research: null });
      try {
        expect(q.orgs.list().map((o) => o.name)).toEqual(["Cli Org"]);
        expect(q.matching.profiles.list().map((a) => a.email)).toEqual(["cli.law@cli.example"]);
        expect(q.auth.listUsers()).toHaveLength(2);
        // A profile-only lawyer (no login) can't be duplicated through the CLI either.
        q.matching.addProfile(systemCtx, { id: "att-only", name: "Profile Only", email: "profile.only@cli.example", countries: ["Singapore"], practice_areas: ["employment"] });
      } finally {
        q.close();
      }
      const dupProfile = cli("attorney", "--email", "Profile.Only@cli.example", "--name", "Profile Only", "--countries", "Singapore", "--areas", "employment");
      expect(dupProfile.status).toBe(1);
      expect(dupProfile.stderr).toContain("A lawyer profile already exists for profile.only@cli.example");
      const r = createPlatform({ dbFile: db, claude: null, research: null });
      try {
        expect(r.matching.profiles.list()).toHaveLength(2);
        expect(r.auth.findByEmail("profile.only@cli.example")).toBeUndefined();
      } finally {
        r.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("Create user → Lawyer for an existing profile-only lawyer: link a login, keep the profile", () => {
  const DAY = 86_400_000;
  const clock = new Date("2026-12-17T09:00:00Z");
  let p: Platform;
  let server: Server;
  let base: string;
  const admin = async () => { const c = new Client(base); expect(await c.login("admin@gld.example", ADMIN_PW)).toBe(200); return c; };
  const adminCtx = () => ({ user: p.auth.findByEmail("admin@gld.example")! });
  const PROFILE = { countries: ["Singapore", "Malaysia"], regions: ["Central"], practice_areas: ["employment", "contracts"], languages: ["English", "Malay"], headline: "Employment and contracts, Singapore", credentials: [{ kind: "bar_admission", jurisdiction: "Singapore", detail: "Advocate & Solicitor, Supreme Court of Singapore (test)", year: 2009 }], max_open_tickets: 5, payout_share_percent: 75 };
  /** Everything that must not change: the profile and its matching-directory record. */
  const snapshot = (id: string) => ({ profile: p.matching.profiles.get(id), record: p.matching.directory.records.get(id) });
  const counts = () => ({ users: p.auth.listUsers().length, profiles: p.matching.profiles.list().length, records: p.matching.directory.records.list().length, orgs: p.orgs.list().length, subscriptions: p.subscriptions.list().length, audit: p.audit.list({}).length });

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    p.auth.createUser({ email: "admin@gld.example", name: "GLD Admin", role: "admin", org_id: null, org_role: null, attorney_id: null, title: null, password: ADMIN_PW });
    server = createGldServer({ platform: p, demo: false, bench: false });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const c = await admin();
    // Profile-only lawyers added under Attorneys, in different verification states.
    for (const [id, name, email] of [["att-grace", "Grace Lim", "grace.lim@counsel.example"], ["att-ravi", "Ravi Nair", "ravi.nair@counsel.example"], ["att-mei", "Mei Ong", "mei.ong@counsel.example"]]) {
      expect((await c.post("/admin/attorneys", { id, name, email, ...PROFILE })).status).toBe(201);
    }
    expect((await c.post("/admin/attorneys/att-ravi/verify", { decision: "verified", note: "On the roll." })).status).toBe(200);
    expect((await c.post("/admin/attorneys/att-mei/verify", { decision: "rejected", note: "Not on the roll." })).status).toBe(200);
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("links a new login to the existing profile (email in any case), with no new profile and the profile unchanged", async () => {
    const c = await admin();
    const before = snapshot("att-grace"), n = counts();
    const r = await c.post("/admin/users", { account_type: "attorney", name: "Grace Lim", email: "Grace.LIM@Counsel.example" });
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ email: "grace.lim@counsel.example", role: "attorney", attorney_id: "att-grace", org_id: null, must_change_password: true });
    expect(Date.parse(r.body.user.temporary_password_expires_at)).toBe(clock.getTime() + 7 * DAY);
    expect(r.body.temporary_password).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(r.body.linked_profile).toEqual({ id: "att-grace", name: "Grace Lim", verification: "pending" });
    expect(r.body.organisation).toBeNull();
    // One new login and one audit entry; no profile, directory record or organisation.
    expect(counts()).toEqual({ ...n, users: n.users + 1, audit: n.audit + 1 });
    expect(snapshot("att-grace")).toEqual(before);
    expect(p.matching.profiles.list().filter((a) => a.email === "grace.lim@counsel.example")).toHaveLength(1);
    expect(p.auth.userForAttorney("att-grace")!.id).toBe(r.body.user.id);
    const log = p.audit.list({ target_id: r.body.user.id }).find((l) => l.action === "account.created_by_admin")!;
    expect(log.detail).toContain("linked to the existing profile Grace Lim (att-grace; verification pending, unchanged)");
    expect(JSON.stringify(p.audit.list({}))).not.toContain(r.body.temporary_password);
    // The lawyer signs in, must replace the temporary password, then sees their existing profile.
    const u = new Client(base);
    expect(await u.login("grace.lim@counsel.example", r.body.temporary_password)).toBe(200);
    expect((await u.get("/attorney/profile")).status).toBe(403);
    expect((await u.post("/me/password", { current_password: r.body.temporary_password, new_password: NEW_PW })).status).toBe(200);
    const mine = await u.get("/attorney/profile");
    expect(mine.status).toBe(200);
    expect(JSON.stringify(mine.body)).toContain("att-grace");
    expect(snapshot("att-grace")).toEqual(before);
  });

  it("keeps a verified or rejected status as it is, and ignores any profile details sent", async () => {
    const c = await admin();
    for (const [id, email, status] of [["att-ravi", "RAVI.NAIR@counsel.example", "verified"], ["att-mei", "mei.ong@COUNSEL.EXAMPLE", "rejected"]] as const) {
      const before = snapshot(id);
      expect(before.profile!.verification.status).toBe(status);
      const r = await c.post("/admin/users", { ...LAWYER, name: "Login Name", email, countries: ["India"], practice_areas: ["tax"], bar_admission: "Something else entirely", year_admitted: 2020, headline: "Different" });
      expect(r.status).toBe(201);
      expect(r.body.user.attorney_id).toBe(id);
      expect(r.body.linked_profile.verification).toBe(status);
      expect(snapshot(id)).toEqual(before); // name, jurisdictions, areas, credentials, verification, directory record
    }
    // The existing verification and rejection workflow still works on a linked profile.
    expect((await c.post("/admin/attorneys/att-mei/verify", { decision: "verified", note: "Re-checked." })).status).toBe(200);
    expect(p.matching.profiles.get("att-mei")!.verification.status).toBe("verified");
    expect((await c.post("/admin/attorneys/att-ravi/verify", { decision: "rejected", note: "Struck off." })).status).toBe(200);
    expect(p.matching.profiles.get("att-ravi")!.verification.status).toBe("rejected");
  });

  it("rejects a profile that is already linked to a login, and changes nothing", async () => {
    const c = await admin();
    expect((await c.post("/admin/attorneys", { id: "att-linked", name: "Linked Lawyer", email: "linked@counsel.example", ...PROFILE })).status).toBe(201);
    // Its login uses a different email (e.g. created before the profile email was corrected).
    p.auth.createUser({ email: "linked.login@counsel.example", name: "Linked Lawyer", role: "attorney", org_id: null, org_role: null, attorney_id: "att-linked", title: null, password: "linked lawyer long password" });
    const before = snapshot("att-linked"), n = counts();
    const r = await c.post("/admin/users", { account_type: "attorney", name: "Second Login", email: "LINKED@counsel.example" });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("The lawyer profile for linked@counsel.example (Linked Lawyer, att-linked) is already linked to the login linked.login@counsel.example. No account was created and the profile was not changed. Use Reset password for that login instead.");
    expect(counts()).toEqual(n);
    expect(snapshot("att-linked")).toEqual(before);
    expect(p.auth.findByEmail("linked@counsel.example")).toBeUndefined();
    // Linking again to Grace (already linked by email) is refused as an existing login.
    const again = await c.post("/admin/users", { account_type: "attorney", name: "Grace Again", email: "grace.lim@counsel.example" });
    expect(again.status).toBe(409);
    expect(counts()).toEqual(n);
  });

  it("refuses an email shared by more than one (older) profile, instead of guessing", async () => {
    const c = await admin();
    // Two profiles with one email can only predate the duplicate check: write them directly.
    for (const id of ["att-old-1", "att-old-2"]) p.matching.profiles.put({ ...p.matching.profiles.get("att-grace")!, id, email: "old.dup@counsel.example" });
    const n = counts();
    const r = await c.post("/admin/users", { account_type: "attorney", name: "Old Dup", email: "old.dup@counsel.example" });
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("More than one lawyer profile uses old.dup@counsel.example (att-old-1, att-old-2). No account was created. Review these profiles in Attorneys first.");
    expect(counts()).toEqual(n);
  });

  it("still creates a new pending profile when no profile has the email", async () => {
    const c = await admin();
    const n = counts();
    const r = await c.post("/admin/users", { ...LAWYER, email: "brand.new@counsel.example" });
    expect(r.status).toBe(201);
    expect(r.body.linked_profile).toBeNull();
    expect(p.matching.profiles.get(r.body.user.attorney_id)!.verification.status).toBe("pending");
    expect(counts()).toMatchObject({ users: n.users + 1, profiles: n.profiles + 1, records: n.records + 1 });
  });

  it("only PYNK Admins can link a login to a profile", async () => {
    expect((await c2()).status).toBe(401);
    async function c2() { return new Client(base).post("/admin/users", { account_type: "attorney", name: "Anon", email: "anon.link@counsel.example" }); }
    createTestCustomer(p, { organisation: "Link Probe Pte Ltd", country: "Singapore", name: "Probe", email: "link.probe@probe.example", password: "a long test password" });
    const customer = new Client(base);
    expect(await customer.login("link.probe@probe.example", "a long test password")).toBe(200);
    const lawyer = new Client(base);
    expect(await lawyer.login("linked.login@counsel.example", "linked lawyer long password")).toBe(200);
    const c = await admin();
    expect((await c.post("/admin/attorneys", { id: "att-target", name: "Target Lawyer", email: "target@counsel.example", ...PROFILE })).status).toBe(201);
    const n = counts();
    for (const who of [customer, lawyer]) expect((await who.post("/admin/users", { account_type: "attorney", name: "Hijack", email: "target@counsel.example" })).status).toBe(403);
    expect(counts()).toEqual(n);
    expect(p.auth.userForAttorney("att-target")).toBeUndefined();
  });

  it("leaves no partial records when any step fails", () => {
    const ctx = adminCtx();
    const fail = () => { throw new Error("simulated storage failure"); };
    const cases: [string, unknown, () => { mockRestore(): void }][] = [
      ["customer: organisation made, then the login fails", { account_type: "customer", name: "Fail Cust", email: "fail.cust@x.example", organisation: "Fail Org", country: "Singapore" }, () => vi.spyOn(p.auth, "createUser").mockImplementationOnce(fail)],
      ["new lawyer: profile made, then the login fails", { ...LAWYER, email: "fail.law@x.example" }, () => vi.spyOn(p.auth, "createUser").mockImplementationOnce(fail)],
      ["linked lawyer: the login fails", { account_type: "attorney", name: "Fail Link", email: "fail.link@counsel.example" }, () => vi.spyOn(p.auth, "createUser").mockImplementationOnce(fail)],
      ["admin: login made, then the audit entry fails", { account_type: "admin", name: "Fail Admin", email: "fail.admin@x.example" }, () => vi.spyOn(p.audit, "record").mockImplementationOnce(fail)],
      ["new lawyer: login made, then the audit entry fails", { ...LAWYER, email: "fail.law2@x.example" }, () => vi.spyOn(p.audit, "record").mockImplementationOnce(fail)],
    ];
    // A profile-only lawyer for the linking case.
    p.matching.addProfile(systemCtx, { id: "att-fail-link", name: "Fail Link", email: "fail.link@counsel.example", ...PROFILE } as never);
    const linkBefore = snapshot("att-fail-link");
    for (const [label, body, arm] of cases) {
      const n = counts();
      const spy = arm();
      try {
        expect(() => p.accounts.createUserByAdmin(ctx, body), label).toThrow("simulated storage failure");
      } finally {
        spy.mockRestore();
      }
      expect(counts(), label).toEqual(n);
      expect(p.auth.findByEmail((body as { email: string }).email), label).toBeUndefined();
    }
    expect(p.orgs.list().some((o) => o.name === "Fail Org")).toBe(false);
    expect(p.matching.profiles.list().some((a) => a.email.startsWith("fail.law"))).toBe(false);
    expect(snapshot("att-fail-link")).toEqual(linkBefore);
    expect(p.auth.userForAttorney("att-fail-link")).toBeUndefined();
    // After the failures, the same requests succeed normally.
    expect(p.accounts.createUserByAdmin(ctx, { account_type: "attorney", name: "Fail Link", email: "fail.link@counsel.example" }).linked_profile?.id).toBe("att-fail-link");
    expect(p.accounts.createUserByAdmin(ctx, { account_type: "customer", name: "Fail Cust", email: "fail.cust@x.example", organisation: "Fail Org", country: "Singapore" }).organisation?.name).toBe("Fail Org");
  });
});
