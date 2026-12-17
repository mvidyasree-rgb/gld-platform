// AccountService v1: admin-created accounts, password change and password reset.
//
// - There is no self-service sign-up. Only a signed-in PYNK Admin creates accounts
//   (createUserByAdmin): a customer (owner of a new organisation on a 14-day trial), an attorney
//   (profile "pending", not matched until an admin verifies it) or another PYNK Admin. No second
//   approval is needed; every creation is audited.
// - Each gets a temporary password, returned once, that must be changed at first sign-in within
//   7 days (then only an admin reset link helps); only its hash is stored. With no email provider,
//   the admin shares it.
// - Forgot password never reveals whether an email has an account. With no email provider
//   connected, the request goes to admins, who issue a one-time link (1 hour) and pass it on.
//   Only a hash of each reset token is stored, and a token works once.

import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { PasswordSchema, TEMP_PASSWORD_DAYS, temporaryPassword, tokenHash, type AuthService } from "../auth.js";
import { GldError, parse, requireRole, requireUser, systemCtx, type AuditService, type Ctx, type ServiceContract } from "../core.js";
import type { GldDatabase, Repo } from "../db.js";
import { GLD_LEGAL_AREAS, type Organisation, type PublicUser, type Subscription } from "../model.js";
import type { AttorneyMatchingService } from "./attorneys.js";
import type { NotificationService } from "./notifications.js";

export const ACCOUNTS_VERSION = "accounts@1.0.0";
const RESET_MINUTES = 60;
const TRIAL_DAYS = 14;

export interface PasswordReset {
  /** sha256 of the token. */
  id: string;
  user_id: string;
  created_by: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
}
export interface ResetRequest {
  id: string;
  email: string;
  user_id: string | null;
  status: "open" | "link_issued" | "completed" | "dismissed";
  created_at: string;
  handled_by: string | null;
  handled_at: string | null;
}

const email = z.email("Enter a valid email address.").max(200).transform((e) => e.trim().toLowerCase());
const name = z.string().trim().min(2, "Enter your name.").max(200);

/** A lawyer's profile details, for a new profile. */
const LawyerProfileFields = z.object({
  headline: z.string().trim().max(300).default(""),
  countries: z.array(z.string().trim().min(2).max(100)).min(1, "Add at least one jurisdiction.").max(20),
  practice_areas: z.array(z.enum(GLD_LEGAL_AREAS)).min(1, "Choose at least one practice area."),
  bar_admission: z.string().trim().min(3, "Describe the bar admission.").max(300),
  year_admitted: z.number().int().min(1950).max(2100),
}).shape;
const NewLawyerProfileSchema = z.object(LawyerProfileFields);
/** A PYNK Admin creating a login. The fields depend on the account type; no password is sent. */
const AdminOrgFields = { organisation: z.string().trim().min(2, "Enter the organisation's name.").max(200), country: z.string().trim().min(2, "Choose a country.").max(100), title: z.string().trim().max(200).optional() };
export const AdminCreateUserSchema = z.discriminatedUnion("account_type", [
  z.object({ account_type: z.literal("customer"), name, email, ...AdminOrgFields }).strict(),
  // The profile fields are needed only when no lawyer profile has this email yet; for an existing
  // profile-only lawyer the login is linked to that profile and these fields are ignored.
  z.object({ account_type: z.literal("attorney"), name, email, ...NewLawyerProfileSchema.partial().shape }).strict(),
  z.object({ account_type: z.literal("admin"), name, email, title: z.string().trim().max(200).optional() }).strict(),
], { error: "Choose an account type: customer, attorney or admin." });
export type AdminCreatedUser = {
  user: PublicUser;
  username: string;
  temporary_password: string;
  organisation: Organisation | null;
  /** Set when the login was linked to a lawyer profile that already existed (left unchanged). */
  linked_profile: { id: string; name: string; verification: string } | null;
};

const ChangePasswordSchema = z.object({ current_password: z.string().min(1).max(200), new_password: PasswordSchema }).strict();
const ResetSchema = z.object({ token: z.string().min(20).max(200), password: PasswordSchema }).strict();

export const ACCOUNTS_CONTRACT: ServiceContract = {
  name: "AccountService",
  version: ACCOUNTS_VERSION,
  description: "Admin-created customer, attorney and admin accounts (no self-service sign-up), password change, and admin-issued one-time password resets.",
  operations: {
    changePassword: { input: ChangePasswordSchema as never, output: "{ ok }" },
    resetPassword: { input: ResetSchema as never, output: "{ ok }" },
    createUserByAdmin: { input: AdminCreateUserSchema as never, output: "{ user, username, temporary_password, organisation, linked_profile }" },
  },
};

export class AccountService {
  readonly contract = ACCOUNTS_CONTRACT;
  readonly resets: Repo<PasswordReset>;
  readonly requests: Repo<ResetRequest>;
  readonly #db: GldDatabase;

  constructor(
    db: GldDatabase,
    private readonly deps: { auth: AuthService; orgs: Repo<Organisation>; subscriptions: Repo<Subscription>; matching: AttorneyMatchingService; audit: AuditService; notifications: NotificationService; now: () => Date },
  ) {
    this.#db = db;
    this.resets = db.table<PasswordReset>("password_resets", (r) => ({ owner_id: r.user_id }));
    this.requests = db.table<ResetRequest>("reset_requests", (r) => ({ status: r.status, owner_id: r.user_id }));
  }

  #iso(offsetMs = 0) {
    return new Date(this.deps.now().getTime() + offsetMs).toISOString();
  }
  #assertNewEmail(address: string) {
    if (this.deps.auth.findByEmail(address)) throw new GldError("conflict", `A user with ${address} already exists. No account was created. To give them a new password, use Reset password on their row in Users & access.`);
  }
  #checkPassword(password: string, address: string) {
    if (password.trim().toLowerCase() === address) throw new GldError("validation", "Your password can't be your email address.");
  }
  /** A business organisation with its 14-day trial, for an admin-created customer. */
  #createOrganisation(name: string, country: string): Organisation {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "org";
    const org: Organisation = { id: `org-${slug}-${randomBytes(3).toString("hex")}`, name, type: "business", country, entities: [name], sample: false, created_at: this.#iso() };
    this.deps.orgs.put(org);
    this.deps.subscriptions.put({ id: `sub-${org.id}`, org_id: org.id, plan: "business_essentials", status: "trialing", seats: 5, price_minor: 0, currency: "USD", interval: "month", started_at: this.#iso(), renews_at: this.#iso(TRIAL_DAYS * 86_400_000) });
    return org;
  }
  /**
   * The lawyer profile with this email that a new login may be linked to, or null when there is none.
   * A profile that already has a login (under any email), or an email shared by more than one profile,
   * is refused: nothing is created and the profile is left as it is.
   */
  #linkableAttorneyProfile(address: string) {
    const matches = this.deps.matching.profiles.list().filter((p) => p.email.toLowerCase() === address);
    if (!matches.length) return null;
    if (matches.length > 1) {
      throw new GldError("conflict", `More than one lawyer profile uses ${address} (${matches.map((p) => p.id).join(", ")}). No account was created. Review these profiles in Attorneys first.`);
    }
    const existing = matches[0]!;
    const login = this.deps.auth.userForAttorney(existing.id);
    if (login) {
      throw new GldError("conflict", `The lawyer profile for ${address} (${existing.name}, ${existing.id}) is already linked to the login ${login.email}. No account was created and the profile was not changed. Use Reset password for that login instead.`);
    }
    return existing;
  }
  /** A pending (unverified) attorney profile for an admin-created lawyer. */
  #createAttorneyProfile(d: { name: string; email: string; headline: string; countries: string[]; practice_areas: (typeof GLD_LEGAL_AREAS)[number][]; bar_admission: string; year_admitted: number }): string {
    const id = `att-${randomUUID().slice(0, 8)}`;
    this.deps.matching.addProfile(systemCtx, { id, name: d.name, email: d.email, headline: d.headline, countries: d.countries, practice_areas: d.practice_areas, credentials: [{ kind: "bar_admission", jurisdiction: d.countries[0]!, detail: d.bar_admission, year: d.year_admitted }] });
    return id;
  }
  async #tellAdmins(kind: string, title: string, body: string, link: string) {
    for (const admin of this.deps.auth.listUsers({ role: "admin" })) await this.deps.notifications.notify({ user_id: admin.id, org_id: null, kind, title, body, link });
  }

  /**
   * PYNK Admin only: creates a customer (with its organisation), attorney or admin login. A lawyer
   * whose email already has a profile (e.g. one added under Attorneys without a login) gets a login
   * linked to that profile, which is kept exactly as it is (verification included); otherwise a new
   * pending profile is made. A temporary password is generated and returned once; only its hash is
   * stored, and the user must change it at first sign-in. Nothing is emailed: the admin shares it.
   * All records are written in one transaction, so a failure leaves nothing behind.
   */
  createUserByAdmin(ctx: Ctx, input: unknown): AdminCreatedUser {
    requireRole(ctx, "admin");
    const d = parse(AdminCreateUserSchema, input, "new user");
    this.#assertNewEmail(d.email); // unique across every login, whatever its role
    const password = temporaryPassword();
    const base = { email: d.email, name: d.name, password, must_change_password: true, temporary_password_expires_at: this.#iso(TEMP_PASSWORD_DAYS * 86_400_000) } as const;
    return this.#db.transaction(() => {
      let organisation: Organisation | null = null;
      let linked: AdminCreatedUser["linked_profile"] = null;
      let user: PublicUser;
      let what: string;
      if (d.account_type === "customer") {
        organisation = this.#createOrganisation(d.organisation, d.country);
        user = this.deps.auth.createUser({ ...base, role: "customer", org_id: organisation.id, org_role: "owner", attorney_id: null, title: d.title || null });
        what = `Customer account for ${organisation.name} (${organisation.country})`;
      } else if (d.account_type === "attorney") {
        const existing = this.#linkableAttorneyProfile(d.email);
        if (existing) {
          user = this.deps.auth.createUser({ ...base, role: "attorney", org_id: null, org_role: null, attorney_id: existing.id, title: null });
          linked = { id: existing.id, name: existing.name, verification: existing.verification.status };
          what = `Attorney account linked to the existing profile ${existing.name} (${existing.id}; verification ${existing.verification.status}, unchanged)`;
        } else {
          const { account_type: _t, name: _n, email: _e, ...fields } = d;
          const missing = ([["countries", "jurisdictions"], ["practice_areas", "practice areas"], ["bar_admission", "bar admission"], ["year_admitted", "year admitted"]] as const).filter(([k]) => fields[k] === undefined).map(([, label]) => label);
          if (missing.length) throw new GldError("validation", `No lawyer profile uses ${d.email} yet, so a new one will be created: add the ${missing.join(", ")}.`);
          const profile = parse(NewLawyerProfileSchema, fields, "new user");
          const id = this.#createAttorneyProfile({ name: d.name, email: d.email, ...profile });
          user = this.deps.auth.createUser({ ...base, role: "attorney", org_id: null, org_role: null, attorney_id: id, title: null });
          what = "Attorney account (new profile, pending verification)";
        }
      } else {
        user = this.deps.auth.createUser({ ...base, role: "admin", org_id: null, org_role: null, attorney_id: null, title: d.title || null });
        what = "PYNK Admin account";
      }
      this.deps.audit.record(ctx, "account.created_by_admin", { type: "user", id: user.id, label: user.email }, `${what} created with a temporary password (to be changed at first sign-in).`, user.org_id);
      return { user, username: user.email, temporary_password: password, organisation, linked_profile: linked };
    });
  }

  changePassword(ctx: Ctx, input: unknown, currentToken: string | undefined): { ok: true } {
    const user = requireUser(ctx);
    const d = parse(ChangePasswordSchema, input, "password change");
    if (!this.deps.auth.checkPassword(user.id, d.current_password)) throw new GldError("validation", "Your current password is incorrect.");
    if (d.new_password === d.current_password) throw new GldError("validation", "Choose a password you haven't just used.");
    this.#checkPassword(d.new_password, user.email);
    this.deps.auth.setPassword(user.id, d.new_password, currentToken);
    this.deps.audit.record(ctx, "account.password_changed", { type: "user", id: user.id, label: user.email }, "Password changed; other sessions signed out.", user.org_id);
    return { ok: true };
  }

  /** Always succeeds with the same reply, so it can't be used to find accounts. */
  async requestReset(input: unknown): Promise<{ ok: true }> {
    const parsed = z.object({ email }).strict().safeParse(input);
    if (!parsed.success) throw new GldError("validation", "Enter a valid email address.");
    const user = this.deps.auth.findByEmail(parsed.data.email);
    // One open request per account is enough; repeats are ignored silently.
    if (user && !this.requests.list({ owner_id: user.id, status: "open" }).length) {
      const req: ResetRequest = { id: randomUUID(), email: user.email, user_id: user.id, status: "open", created_at: this.#iso(), handled_by: null, handled_at: null };
      this.requests.put(req);
      this.deps.audit.record({ user }, "account.reset_requested", { type: "user", id: user.id, label: user.email }, "Password reset requested from the sign-in page.", user.org_id);
      await this.#tellAdmins("account.reset_requested", "Password reset requested", `${user.name} (${user.email}) asked to reset their password.`, "#/users");
    }
    return { ok: true };
  }

  /** Admin: a one-time reset link for a user. Returns the token once; only its hash is stored. */
  issueResetLink(ctx: Ctx, userId: string): { token: string; expires_at: string; user: PublicUser } {
    requireRole(ctx, "admin");
    const user = this.deps.auth.getUser(userId);
    if (!user) throw new GldError("not_found", "User not found.");
    for (const r of this.resets.list({ owner_id: user.id })) if (!r.used_at) this.resets.delete(r.id); // older links stop working
    const token = randomBytes(32).toString("base64url");
    const expires_at = this.#iso(RESET_MINUTES * 60_000);
    this.resets.put({ id: tokenHash(token), user_id: user.id, created_by: ctx.user!.id, created_at: this.#iso(), expires_at, used_at: null });
    for (const r of this.requests.list({ owner_id: user.id, status: "open" })) this.requests.put({ ...r, status: "link_issued", handled_by: ctx.user!.id, handled_at: this.#iso() });
    this.deps.audit.record(ctx, "account.reset_link_issued", { type: "user", id: user.id, label: user.email }, `One-time reset link issued (valid ${RESET_MINUTES} minutes).`, user.org_id);
    return { token, expires_at, user };
  }

  dismissRequest(ctx: Ctx, id: string): ResetRequest {
    requireRole(ctx, "admin");
    const r = this.requests.get(id);
    if (!r) throw new GldError("not_found", "Request not found.");
    return this.requests.put({ ...r, status: "dismissed", handled_by: ctx.user!.id, handled_at: this.#iso() });
  }

  listRequests(ctx: Ctx): (ResetRequest & { user: PublicUser | null })[] {
    requireRole(ctx, "admin");
    return this.requests
      .list()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 100)
      .map((r) => ({ ...r, user: r.user_id ? (this.deps.auth.getUser(r.user_id) ?? null) : null }));
  }

  /** Uses a reset token: sets the password, signs out everywhere, and burns the token. */
  resetPassword(input: unknown): { ok: true } {
    const d = parse(ResetSchema, input, "password reset");
    const reset = this.resets.get(tokenHash(d.token));
    const invalid = new GldError("validation", "This reset link is invalid or has expired. Ask for a new one.");
    if (!reset || reset.used_at || Date.parse(reset.expires_at) <= this.deps.now().getTime()) throw invalid;
    const user = this.deps.auth.getUser(reset.user_id);
    if (!user) throw invalid;
    this.#checkPassword(d.password, user.email);
    this.deps.auth.setPassword(user.id, d.password);
    this.resets.put({ ...reset, used_at: this.#iso() });
    for (const r of this.requests.list({ owner_id: user.id, status: "link_issued" })) this.requests.put({ ...r, status: "completed" });
    this.deps.audit.record({ user }, "account.password_reset", { type: "user", id: user.id, label: user.email }, "Password reset with a one-time link; all sessions signed out.", user.org_id);
    return { ok: true };
  }
}
