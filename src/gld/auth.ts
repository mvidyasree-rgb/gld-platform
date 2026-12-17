// Email + password sign-in with scrypt hashes and opaque session tokens. Only a hash of
// each token is stored. Roles and organisation membership come from the user record.

import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { GldError, parse, type Ctx } from "./core.js";
import type { GldDatabase, Repo } from "./db.js";
import type { PublicUser, Session, User } from "./model.js";
import { DEMO_PASSWORD } from "./runtime.js";

/** In production the shared demo password is never accepted, whatever account it belongs to. */
const DEMO_PASSWORD_REFUSED = "The demo password is not accepted in production. Ask a PYNK Admin to reset your password.";

const SESSION_HOURS = 12;

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")): string {
  const key = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${key}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, key] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !key) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(key, "hex");
  return expected.length === candidate.length && timingSafeEqual(expected, candidate);
}
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** A random temporary password for an account a PYNK Admin creates: 24 URL-safe characters (144 bits). Shown once, never stored. */
export const temporaryPassword = (): string => randomBytes(18).toString("base64url");
/** Days a temporary password works before the user must ask a PYNK Admin for a reset link. */
export const TEMP_PASSWORD_DAYS = 7;
export const TEMP_PASSWORD_EXPIRED = "Your temporary password has expired. Contact your PYNK Admin for a password reset link.";
/** Password rule for every account: 12+ characters, not the email address. */
export const PasswordSchema = z.string().min(12, "Use at least 12 characters.").max(200, "Use at most 200 characters.");
export const publicUser = ({ password_hash: _p, ...u }: User): PublicUser => u;

const SignInSchema = z.object({ email: z.email().max(200), password: z.string().min(1).max(200) }).strict();

export class AuthService {
  readonly users: Repo<User>;
  readonly sessions: Repo<Session>;
  constructor(
    db: GldDatabase,
    private readonly now: () => Date,
    private readonly options: { production?: boolean } = {},
  ) {
    this.users = db.table<User>("users", (u) => ({ org_id: u.org_id, status: u.role, ref: u.email.toLowerCase(), owner_id: u.attorney_id }));
    this.sessions = db.table<Session>("sessions", (s) => ({ owner_id: s.user_id }));
  }

  createUser(input: Omit<User, "id" | "password_hash" | "created_at"> & { password: string; id?: string }): PublicUser {
    const email = input.email.toLowerCase();
    if (this.options.production && input.password === DEMO_PASSWORD) throw new GldError("validation", "Choose a different password: this one is the public demo password.");
    if (this.users.list({ ref: email }).length) throw new GldError("conflict", `A user with ${email} already exists.`);
    const { password, ...rest } = input;
    const user: User = { ...rest, id: input.id ?? randomUUID(), email, password_hash: hashPassword(password), created_at: this.now().toISOString() };
    return publicUser(this.users.put(user));
  }

  signIn(input: unknown): { token: string; user: PublicUser; expires_at: string } {
    const { email, password } = parse(SignInSchema, input, "sign-in");
    const user = this.users.list({ ref: email.toLowerCase() })[0];
    // Same message whether the email or the password is wrong.
    if (!user || !verifyPassword(password, user.password_hash)) throw new GldError("unauthenticated", "Email or password is incorrect.");
    // Checked after the password is verified, so it reveals nothing about other accounts.
    if (this.options.production && password === DEMO_PASSWORD) throw new GldError("forbidden", DEMO_PASSWORD_REFUSED);
    // Checked only after the password is right, so it tells a guesser nothing.
    if (this.#temporaryExpired(user)) throw new GldError("forbidden", TEMP_PASSWORD_EXPIRED);
    const token = randomBytes(32).toString("base64url");
    const expires_at = new Date(this.now().getTime() + SESSION_HOURS * 3_600_000).toISOString();
    this.sessions.put({ id: tokenHash(token), user_id: user.id, expires_at, created_at: this.now().toISOString() });
    return { token, user: publicUser(user), expires_at };
  }

  /** The signed-in user for a session token, or null. Expired sessions are removed. */
  resolve(token: string | undefined): Ctx {
    if (!token) return { user: null };
    const session = this.sessions.get(tokenHash(token));
    if (!session) return { user: null };
    if (Date.parse(session.expires_at) <= this.now().getTime()) {
      this.sessions.delete(session.id);
      return { user: null };
    }
    const user = this.users.get(session.user_id);
    // A session opened with a temporary password ends when that password expires.
    if (user && this.#temporaryExpired(user)) {
      this.sessions.delete(session.id);
      return { user: null };
    }
    return { user: user ? publicUser(user) : null };
  }

  signOut(token: string | undefined): void {
    if (token) this.sessions.delete(tokenHash(token));
  }

  /** Sets a new password and ends every session except `keepToken` (the caller's own). */
  setPassword(userId: string, password: string, keepToken?: string): void {
    const user = this.users.get(userId);
    if (!user) throw new GldError("not_found", "User not found.");
    if (this.options.production && password === DEMO_PASSWORD) throw new GldError("validation", "Choose a different password: this one is the public demo password.");
    // A password the user chose themselves ends the temporary-password state.
    const { must_change_password: _temporary, temporary_password_expires_at: _expiry, ...rest } = user;
    this.users.put({ ...rest, password_hash: hashPassword(password) });
    const keep = keepToken ? tokenHash(keepToken) : null;
    for (const s of this.sessions.list({ owner_id: userId })) if (s.id !== keep) this.sessions.delete(s.id);
  }

  /** A temporary password (set by a PYNK Admin) that the user did not replace in time. Other accounts never expire. */
  #temporaryExpired(user: User): boolean {
    return !!user.must_change_password && !!user.temporary_password_expires_at && Date.parse(user.temporary_password_expires_at) <= this.now().getTime();
  }

  checkPassword(userId: string, password: string): boolean {
    const user = this.users.get(userId);
    return !!user && verifyPassword(password, user.password_hash);
  }

  findByEmail(email: string): PublicUser | undefined {
    const u = this.users.list({ ref: email.trim().toLowerCase() })[0];
    return u && publicUser(u);
  }

  getUser(id: string): PublicUser | undefined {
    const u = this.users.get(id);
    return u && publicUser(u);
  }
  listUsers(query: { org_id?: string; role?: string } = {}): PublicUser[] {
    return this.users.list({ ...(query.org_id ? { org_id: query.org_id } : {}), ...(query.role ? { status: query.role } : {}) }).map(publicUser);
  }
  userForAttorney(attorneyId: string): PublicUser | undefined {
    const u = this.users.list({ owner_id: attorneyId })[0];
    return u && publicUser(u);
  }
}
