import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlatform, type Platform } from "../src/gld/platform.js";
import { createGldServer } from "../src/gld/server.js";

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

describe("self-service accounts", () => {
  let clock = new Date("2026-12-14T09:00:00Z");
  let p: Platform;
  let server: Server;
  let base: string;
  const admin = () => { const c = new Client(base); return c.login("admin@gld.example", ADMIN_PW).then((s) => { expect(s).toBe(200); return c; }); };

  beforeAll(async () => {
    p = createPlatform({ now: () => clock, claude: null, research: null });
    p.auth.createUser({ email: "admin@gld.example", name: "GLD Admin", role: "admin", org_id: null, org_role: null, attorney_id: null, title: null, password: ADMIN_PW });
    ({ server, base } = await start(p));
  });
  afterAll(async () => {
    await new Promise((r) => server.close(r));
    p.close();
  });

  it("publishes the sign-up settings without sign-in", async () => {
    expect((await new Client(base).get("/auth/config")).body).toEqual({ signup: true, email_connected: false, password_min: 12 });
  });

  it("lets a business sign up as the owner of a new organisation on a trial", async () => {
    const c = new Client(base);
    const r = await c.post("/auth/signup/business", BUSINESS);
    expect(r.status).toBe(201);
    expect(c.cookie).toMatch(/^gld_session=/);
    const me = (await c.get("/me")).body;
    expect(me.user).toMatchObject({ email: BUSINESS.email, role: "customer", org_role: "owner", title: "Head of HR" });
    expect(me.user.password_hash).toBeUndefined();
    expect(me.organisation).toMatchObject({ name: "Kestrel Robotics", country: "India", type: "business", sample: false });
    expect(p.subscriptions.list({ org_id: me.organisation.id })[0]).toMatchObject({ status: "trialing" });
    // A real workspace: the new owner can open a matter straight away.
    expect((await c.post("/matters", { description: "Our contractor says we owe them notice pay after ending their contract early." })).status).toBe(201);
    // Admins hear about it and it is audited.
    expect(p.audit.list({}).some((l) => l.action === "account.signed_up")).toBe(true);
    const a = await admin();
    expect((await a.get("/notifications")).body.some((n: any) => n.kind === "account.signed_up")).toBe(true);
  });

  it("rejects duplicate emails, weak passwords and attempts to pick a role", async () => {
    const c = new Client(base);
    expect((await c.post("/auth/signup/business", { ...BUSINESS, email: "MEERA@kestrel.example" })).status).toBe(409);
    const weak = await c.post("/auth/signup/business", { ...BUSINESS, email: "new@kestrel.example", password: "short" });
    expect(weak.status).toBe(400);
    expect(JSON.stringify(weak.body)).toContain("12 characters");
    expect((await c.post("/auth/signup/business", { ...BUSINESS, email: "x@kestrel.example", role: "admin" })).status).toBe(400);
    expect(p.auth.findByEmail("x@kestrel.example")).toBeUndefined();
  });

  it("takes attorney applications as pending and never matches them until verified", async () => {
    const c = new Client(base);
    const r = await c.post("/auth/signup/attorney", ATTORNEY);
    expect(r.status).toBe(201);
    const me = (await c.get("/me")).body;
    expect(me.user.role).toBe("attorney");
    const profile = p.matching.profiles.get(me.user.attorney_id)!;
    expect(profile.verification.status).toBe("pending");
    expect(profile.credentials[0]).toMatchObject({ kind: "bar_admission", detail: "Bar Council of Delhi", year: 2012 });
    expect((await p.matching.directory.list()).some((a) => a.id === profile.id && a.active)).toBe(false);
  });

  it("limits sign-ups per network address", async () => {
    // Five sign-up calls have come from 127.0.0.1 in this hour (including the failed ones).
    const r = await new Client(base).post("/auth/signup/business", { ...BUSINESS, email: "sixth@kestrel.example" });
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/Too many requests/);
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

  it("can close sign-up", async () => {
    const q = createPlatform({ claude: null, research: null });
    const s = await start(q, false);
    try {
      const c = new Client(s.base);
      expect((await c.get("/auth/config")).body.signup).toBe(false);
      expect((await c.post("/auth/signup/business", { ...BUSINESS, email: "closed@kestrel.example" })).status).toBe(403);
      expect((await c.post("/auth/signup/attorney", { ...ATTORNEY, email: "closed@law.example" })).status).toBe(403);
    } finally {
      await new Promise((r) => s.server.close(r));
      q.close();
    }
  });
});
