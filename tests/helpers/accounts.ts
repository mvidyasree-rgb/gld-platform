// Test fixture: a business customer (organisation on a trial, owner login with a chosen password),
// created directly as an operator would with the CLI. Self-service sign-up no longer exists, and
// these tests need a ready customer rather than the admin's temporary-password flow.
import { randomBytes } from "node:crypto";
import type { Platform } from "../../src/gld/platform.js";
import type { GldLegalArea, PublicUser } from "../../src/gld/model.js";
import { systemCtx } from "../../src/gld/core.js";

export function createTestCustomer(p: Platform, d: { organisation: string; country: string; name: string; email: string; password: string; title?: string }): PublicUser {
  const now = new Date();
  const slug = d.organisation.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "org";
  const id = `org-${slug}-${randomBytes(3).toString("hex")}`;
  p.orgs.put({ id, name: d.organisation, type: "business", country: d.country, entities: [d.organisation], sample: false, created_at: now.toISOString() });
  p.subscriptions.put({ id: `sub-${id}`, org_id: id, plan: "business_essentials", status: "trialing", seats: 5, price_minor: 0, currency: "USD", interval: "month", started_at: now.toISOString(), renews_at: new Date(now.getTime() + 14 * 86_400_000).toISOString() });
  return p.auth.createUser({ email: d.email, name: d.name, role: "customer", org_id: id, org_role: "owner", attorney_id: null, title: d.title ?? null, password: d.password });
}

/** Test fixture: a lawyer with a pending profile and a login, created directly as the CLI does. */
export function createTestLawyer(p: Platform, d: { name: string; email: string; password: string; countries: string[]; practice_areas: GldLegalArea[]; bar_admission: string; year_admitted: number }): PublicUser {
  const id = `att-${randomBytes(4).toString("hex")}`;
  p.matching.addProfile(systemCtx, { id, name: d.name, email: d.email, countries: d.countries, practice_areas: d.practice_areas, credentials: [{ kind: "bar_admission", jurisdiction: d.countries[0]!, detail: d.bar_admission, year: d.year_admitted }] });
  return p.auth.createUser({ email: d.email, name: d.name, role: "attorney", org_id: null, org_role: null, attorney_id: id, title: null, password: d.password });
}
