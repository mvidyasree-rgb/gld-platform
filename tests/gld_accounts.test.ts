import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";
import { createTestCustomer } from "./helpers/accounts.js";

const ADMIN_PW = "admin-password-for-tests";
const BUSINESS = { organisation: "Kestrel Robotics", country: "India", name: "Meera Rao", title: "Head of HR", email: "meera@kestrel.example", password: "a long test password" };
const ATTORNEY = { name: "Adv. Test Counsel", email: "counsel@law.example", password: "another long password", countries: ["India"], practice_areas: ["employment"], bar_admission: "Bar Council of Delhi", year_admitted: 2012, headline: "Employment disputes" };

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
    return { status: res.status, body: (await res.json()) as any };
  }
  get = (p: string) => this.call("GET", p);
  post = (p: string, b?: unknown) => this.call("POST", p, b);
  async login(email: string, password: string) {
    const r = await this.post("/auth/login", { email, password });
    return r.status;
  }
}

async function start(p: Platform, signup = true) {
  const server = createGldServer({ platform: p, demo: false, bench: false, signup });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe("accounts: no self-service sign-up, password change and reset", () => {
  let clock = new Date("2026-12-14T09:00:00Z");
  let p: Platform;
  let server: Server;
  let base: string;
  const admin = () => { const c = new Client(base); return c.login("admin@gld.example", ADMIN_PW).then((s) => { expect(s).toBe(200); return c; }); };

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    p.auth.createUser({ email: "admin@gld.example", name: "GLD Admin", role: "admin", org_id: null, org_role: null, attorney_id: null, title: null, password: ADMIN_PW });
    // The customer the password tests use, created directly (as the CLI or an admin would).
    const { password: _pw, ...business } = BUSINESS;
    createTestCustomer(p, { ...business, password: BUSINESS.password });
    ({ server, base } = await start(p)); // still passes the legacy signup: true option
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("publishes the sign-in settings: sign-up is always off", async () => {
    expect((await new Client(base).get("/auth/config")).body).toEqual({ signup: false, email_connected: false, password_min: 12 });
  });

  it("refuses self-service sign-up for businesses and lawyers, signed in or not, and creates nothing", async () => {
    const users = p.auth.listUsers().length, orgs = p.orgs.list().length, profiles = p.matching.profiles.list().length;
    const customer = new Client(base);
    expect(await customer.login(BUSINESS.email, BUSINESS.password)).toBe(200);
    const lawyer = new Client(base);
    const lawyerId = (await (await admin()).post("/admin/users", { account_type: "attorney", name: "Adv. Existing", email: "existing@law.example", countries: ["India"], practice_areas: ["employment"], bar_admission: "Bar Council of Delhi", year_admitted: 2010 })).body;
    expect(await lawyer.login("existing@law.example", lawyerId.temporary_password)).toBe(200);
    const after = { users: p.auth.listUsers().length, orgs: p.orgs.list().length, profiles: p.matching.profiles.list().length };
    for (const c of [new Client(base), customer, lawyer]) {
      for (const [path, body] of [["/auth/signup/business", { ...BUSINESS, email: "new@kestrel.example" }], ["/auth/signup/attorney", { ...ATTORNEY, email: "new@law.example" }], ["/auth/signup/business", { ...BUSINESS, email: "x@kestrel.example", role: "admin" }]] as const) {
        const r = await c.post(path, body);
        expect(r.status).toBe(403);
        expect(r.body.error).toBe("Accounts are created by a PYNK Admin. Ask your Pynk Counsel administrator for access.");
      }
    }
    for (const e of ["new@kestrel.example", "new@law.example", "x@kestrel.example"]) expect(p.auth.findByEmail(e)).toBeUndefined();
    expect({ users: p.auth.listUsers().length, orgs: p.orgs.list().length, profiles: p.matching.profiles.list().length }).toEqual(after);
    expect(after).toEqual({ users: users + 1, orgs, profiles: profiles + 1 }); // only the admin-created lawyer
    // The sign-in page offers no sign-up or application links.
    const core = await (await fetch(`${base}/assets/core.js`)).text();
    expect(core).not.toContain("/auth/signup");
    expect(core).not.toContain("Create a business account");
    expect(core).not.toContain("Apply to join as an attorney");
    expect(core).toContain("Your Pynk Counsel administrator can create an account for you.");
  });

  it("creates lawyers only through an admin: pending, and never matched until verified", async () => {
    const a = await admin();
    const r = await a.post("/admin/users", { account_type: "attorney", ...(({ password: _p, ...x }) => x)(ATTORNEY) });
    expect(r.status).toBe(201);
    const profile = p.matching.profiles.get(r.body.user.attorney_id)!;
    expect(profile.verification.status).toBe("pending");
    expect(profile.credentials[0]).toMatchObject({ kind: "bar_admission", detail: "Bar Council of Delhi", year: 2012 });
    expect((await p.matching.directory.list()).some((x) => x.id === profile.id && x.active)).toBe(false);
  });

  it("changes a password only with the current one, and signs out other sessions", async () => {
    const here = new Client(base);
    const elsewhere = new Client(base);
    expect(await here.login(BUSINESS.email, BUSINESS.password)).toBe(200);
    expect(await elsewhere.login(BUSINESS.email, BUSINESS.password)).toBe(200);
    expect((await here.post("/me/password", { current_password: "not it at all", new_password: "a brand new password" })).status).toBe(400);
    expect((await here.post("/me/password", { current_password: BUSINESS.password, new_password: BUSINESS.email })).status).toBe(400);
    expect((await here.post("/me/password", { current_password: BUSINESS.password, new_password: "a brand new password" })).status).toBe(200);
    expect((await here.get("/me")).status).toBe(200);
    expect((await elsewhere.get("/me")).status).toBe(401);
    expect(await new Client(base).login(BUSINESS.email, BUSINESS.password)).toBe(401);
    expect(await new Client(base).login(BUSINESS.email, "a brand new password")).toBe(200);
    BUSINESS.password = "a brand new password";
  });

  it("answers forgot-password the same way whether or not the account exists", async () => {
    const anon = new Client(base);
    const known = await anon.post("/auth/forgot", { email: BUSINESS.email });
    const unknown = await anon.post("/auth/forgot", { email: "nobody@nowhere.example" });
    expect(known).toEqual(unknown);
    expect(known).toEqual({ status: 200, body: { ok: true } });
    await anon.post("/auth/forgot", { email: BUSINESS.email }); // a repeat doesn't pile up requests
    const list = (await (await admin()).get("/admin/users")).body;
    expect(list.requests).toHaveLength(1);
    expect(list.requests[0]).toMatchObject({ email: BUSINESS.email, status: "open" });
    expect(list.users.every((u: any) => u.password_hash === undefined)).toBe(true);
  });

  it("resets a password with an admin's one-time link, once, within the hour", async () => {
    const owner = new Client(base);
    expect(await owner.login(BUSINESS.email, BUSINESS.password)).toBe(200);
    const a = await admin();
    const userId = p.auth.findByEmail(BUSINESS.email)!.id;

    // Customers can't issue links or see the user list.
    expect((await owner.post(`/admin/users/${userId}/reset-link`)).status).toBe(403);
    expect((await owner.get("/admin/users")).status).toBe(403);

    const first = (await a.post(`/admin/users/${userId}/reset-link`)).body;
    const link = await a.post(`/admin/users/${userId}/reset-link`);
    expect(link.status).toBe(201);
    expect(link.body.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    // Only a hash is stored, and the newer link replaces the older one.
    expect(JSON.stringify(p.accounts.resets.list())).not.toContain(link.body.token);
    expect((await new Client(base).post("/auth/reset", { token: first.token, password: "the reset password" })).status).toBe(400);
    expect((await a.get("/admin/users")).body.requests[0].status).toBe("link_issued");

    const reset = await new Client(base).post("/auth/reset", { token: link.body.token, password: "the reset password" });
    expect(reset).toEqual({ status: 200, body: { ok: true } });
    expect((await owner.get("/me")).status).toBe(401); // signed out everywhere
    expect(await new Client(base).login(BUSINESS.email, "the reset password")).toBe(200);
    expect((await new Client(base).post("/auth/reset", { token: link.body.token, password: "yet another password" })).status).toBe(400);
    expect((await a.get("/admin/users")).body.requests[0].status).toBe("completed");
    expect(p.audit.list({}).map((l) => l.action)).toEqual(expect.arrayContaining(["account.reset_requested", "account.reset_link_issued", "account.password_reset"]));

    // Links expire after an hour.
    const late = (await a.post(`/admin/users/${userId}/reset-link`)).body;
    clock = new Date(clock.getTime() + 61 * 60_000);
    expect((await new Client(base).post("/auth/reset", { token: late.token, password: "too late password" })).status).toBe(400);
  });

  it("keeps sign-up closed whatever the legacy server option says", async () => {
    for (const signup of [true, false]) {
      const q = createPlatform({ claude: null, research: null });
      const s = await start(q, signup);
      try {
        const c = new Client(s.base);
        expect((await c.get("/auth/config")).body.signup).toBe(false);
        expect((await c.post("/auth/signup/business", { ...BUSINESS, email: "closed@kestrel.example" })).status).toBe(403);
        expect((await c.post("/auth/signup/attorney", { ...ATTORNEY, email: "closed@law.example" })).status).toBe(403);
        expect(q.auth.listUsers()).toHaveLength(0);
      } finally {
        await new Promise((r) => s.server.close(r));
        q.close();
      }
    }
  });
});
