// Pynk Admin (GLD operations): KPIs, customers, matters with full traceability, attorneys,
// matching, tickets, payments, AI services, rate cards, audit logs and settings.
"use strict";

GLD.navs.admin = [
  { href: "#/", label: "Overview", icon: "home" },
  { section: "Operations" },
  { href: "#/customers", label: "Customers", icon: "users" },
  { href: "#/users", label: "Users & access", icon: "user" },
  { href: "#/admin-matters", label: "Matters", icon: "folder", layer: "ai" },
  { href: "#/admin-attorneys", label: "Attorneys", icon: "scale", layer: "at" },
  { href: "#/matching", label: "Matching", icon: "link", layer: "at" },
  { href: "#/admin-tickets", label: "Tickets", icon: "ticket", layer: "at" },
  { href: "#/payments", label: "Payments", icon: "card" },
  { section: "Platform" },
  { href: "#/ai-services", label: "AI services", icon: "cpu", layer: "ai" },
  { href: "#/rate-cards", label: "Rate cards", icon: "tag" },
  { href: "#/law-sources", label: "Law sources", icon: "eye", layer: "ai" },
  { href: "#/learned-cases", label: "Learned cases", icon: "check", layer: "ai" },
  { href: "#/audit", label: "Audit log", icon: "list" },
  { href: "#/admin-settings", label: "Settings", icon: "gear" },
];

const ACTION_WORDS = { signed_in: "Signed in", signed_out: "Signed out", sign_in_failed: "Sign-in failed" };
const actionText = (a) => { const [area, what = ""] = a.split("."); return `${human(area)}: ${ACTION_WORDS[what] ?? human(what)}`; };
const revenueText = (rev) => Object.entries(rev).map(([c, v]) => money(v, c)).join(" · ") || "—";
const auditRow = (l) => h("div", { class: "tl" }, h("span", { class: "dot" }), h("div", null, h("div", { class: "small" }, h("b", null, l.actor.name), " ", h("span", { class: "muted" }, actionText(l.action)), l.target.label ? h("span", { class: "muted" }, ` · ${l.target.label}`) : null), h("div", { class: "tiny muted" }, `${when(l.created_at)} · ${l.detail}`)));

route("", async () => {
  const o = await api("/overview");
  const k = o.kpis;
  return h("div", null,
    pageHead("Operations overview", "Live figures from the platform database. Payments are sandbox; organisations and attorneys are sample data."),
    h("div", { class: "grid g4", style: { marginBottom: "14px" } },
      stat("Customers", k.customers, `${k.active_subscriptions} active subscriptions`, { icon: "users", href: "#/customers" }),
      stat("Matters", k.matters, `${k.ai_answers} AI answers`, { kind: "ai", icon: "folder", href: "#/admin-matters" }),
      stat("AI answers escalated", `${k.escalation_rate}%`, "Share of AI answers that became an attorney ticket", { icon: "arrow", href: "#/admin-tickets" }),
      stat("Paid revenue (sandbox)", revenueText(k.revenue), "Attorney engagements", { kind: "at", icon: "coins", href: "#/payments" })),
    h("div", { class: "grid g4", style: { marginBottom: "18px" } },
      stat("Active tickets", k.active_tickets, `${k.payment_pending} awaiting payment`, { kind: "at", icon: "ticket", href: "#/admin-tickets" }),
      stat("Resolved tickets", k.resolved_tickets, k.sla_on_time === null ? "No SLA results yet" : `${k.sla_on_time}% on time`, { kind: "at", icon: "check", href: "#/admin-tickets" }),
      stat("Attorneys", k.attorneys_verified, `${k.attorneys_pending} pending verification`, { kind: k.attorneys_pending ? "warn" : "at", icon: "scale", href: "#/admin-attorneys" }),
      stat("AI service runs", k.ai_runs, `${k.ai_errors} errors · ${k.disputes_open} open disputes`, { kind: "ai", icon: "cpu", href: "#/ai-services" })),
    h("div", { class: "split" },
      h("div", { class: "stack" },
        card("Recent matters", o.matters.length ? table([
          { label: "Matter", render: (m) => h("div", null, h("div", { class: "t-title" }, m.title), h("div", { class: "tiny muted" }, m.number)) },
          { label: "Area", render: (m) => m.legal_area ?? "—" },
          { label: "Status", render: (m) => statusPill(m.status) },
          { label: "Risk", render: (m) => riskPill(m.risk) },
        ], o.matters, (m) => go(`#/admin-matters/${m.id}`), { rowLabel: (m) => `Open ${m.title}` }) : empty("No matters", "Customer matters appear here once they're started.", null, { kind: "ai", icon: "folder" }), { flush: true, right: h("a", { class: "btn sm ghost", href: "#/admin-matters" }, "All matters") }),
        card("Tickets", o.tickets.length ? table([
          { label: "Ticket", render: (t) => h("div", null, h("div", { class: "t-title" }, t.matter.title), h("div", { class: "tiny muted" }, `${t.ticket.number} · ${t.customer.organisation}`)) },
          { label: "Attorney", render: (t) => t.attorney?.name ?? "—" },
          { label: "Status", render: (t) => statusPill(t.status) },
          { label: "SLA", render: (t) => GLD.slaText(t) },
        ], o.tickets, (t) => go(`#/tickets/${t.ticket.id}`), { rowLabel: (t) => `Open ${t.ticket.number}` }) : empty("No tickets", "Paid attorney engagements appear here.", null, { kind: "at", icon: "ticket" }), { flush: true, kind: "at", tag: layerTag("at") })),
      card("Activity", h("div", { class: "timeline" }, o.audit.map(auditRow)), { right: h("a", { class: "btn sm ghost", href: "#/audit" }, "Audit log") })));
}, { role: "admin", title: "Overview" });

route("customers", async () => {
  const rows = await api("/admin/customers");
  return h("div", null, pageHead("Customers", "Organisations, their users and subscriptions. Data is isolated per organisation."),
    h("section", { class: "card" }, table([
      { label: "Organisation", render: (o) => h("div", null, h("div", { class: "row" }, h("span", { class: "t-title" }, o.name), o.sample ? samplePill() : null), h("div", { class: "tiny muted" }, `${human(o.type)} · ${o.country}`)) },
      { label: "Plan", render: (o) => o.subscription ? h("div", null, human(o.subscription.plan), h("div", { class: "tiny muted" }, `${money(o.subscription.price_minor, o.subscription.currency)} / ${o.subscription.interval}`)) : "—" },
      { label: "Users", render: (o) => o.users.map((u) => u.name).join(", ") },
      { label: "Matters", render: (o) => o.matters },
      { label: "Tickets", render: (o) => o.tickets },
      { label: "Documents", render: (o) => o.documents },
    ], rows, (o) => go(`#/admin-matters?org=${o.id}`), { rowLabel: (o) => `Show matters for ${o.name}` })));
}, { role: "admin", title: "Customers" });

route("admin-matters", async () => {
  const org = new URLSearchParams(location.hash.split("?")[1] || "").get("org");
  const rows = await api(`/matters${org ? `?org_id=${encodeURIComponent(org)}` : ""}`);
  const statuses = [...new Set(rows.map((m) => m.status))];
  const dt = dataTable({
    rows, noun: ["matter", "matters"], caption: "Matters",
    cols: [
      { label: "Matter", sort: (m) => m.title.toLowerCase(), render: (m) => h("div", null, h("div", { class: "t-title" }, m.title), h("div", { class: "tiny muted" }, `${m.number} · via ${m.channel}`)) },
      { label: "Area", sort: (m) => m.legal_area ?? "", render: (m) => m.legal_area ?? "—" },
      { label: "Jurisdiction", sort: (m) => m.country ?? "", render: (m) => m.country ?? "—" },
      { label: "Status", render: (m) => statusPill(m.status) },
      { label: "Risk / confidence", render: (m) => h("div", { class: "row" }, riskPill(m.risk), confPill(m.confidence)) },
      { label: "Updated", sort: (m) => m.updated_at, render: (m) => h("span", { class: "small muted nowrap" }, ago(m.updated_at)) },
    ],
    onRow: (m) => go(`#/admin-matters/${m.id}`), rowLabel: (m) => `Open ${m.title}`,
    search: (m) => `${m.title} ${m.number} ${m.legal_area ?? ""} ${m.country ?? ""}`, searchLabel: "Search matters",
    filters: [{ label: "Status", options: statuses.map((x) => [x, human(x)]), test: (m, v) => m.status === v }],
    empty: empty("No matters", "Customer matters appear here once they're started.", null, { kind: "ai", icon: "folder" }),
  });
  return h("div", null, pageHead("Matters", "Every matter across organisations. Open one for its full trace: AI runs, documents, quotes, payments, ticket and audit.", org ? h("a", { class: "btn sm", href: "#/admin-matters" }, "Clear organisation filter") : null),
    h("section", { class: "card" }, dt.tools, dt.body));
}, { role: "admin", title: "Matters" });

route("admin-matters/:id", async ({ id }) => {
  const [tr, directory] = await Promise.all([api(`/admin/matters/${id}/trace`), api("/admin/attorneys").catch(() => [])]);
  const m = tr.matter;
  const nameOf = (aid) => directory.find((a) => a.id === aid)?.name ?? aid;
  return h("div", null,
    pageHead(m.title, `${m.number} · traceability across every service that touched this matter`, h("div", { class: "row" }, statusPill(m.status), m.answer ? riskPill(m.answer.risk.level) : null)),
    h("div", { class: "notice", id: "confidential-notice", style: { marginBottom: "14px" } }, icon("lock"), h("span", { class: "small" }, h("b", null, "Confidential client information. "), "Open documents only when you need to. Your access is recorded in the audit log.")),
    h("div", { class: "split" },
      h("div", { class: "stack" },
        card("AI service runs", tr.runs.length ? table([
          { label: "Service", render: (r) => h("div", null, h("div", { class: "t-title" }, r.service), h("div", { class: "tiny muted mono" }, r.version)) },
          { label: "Engine", render: (r) => h("span", { class: `pill ${r.engine === "claude" || r.engine === "gemini" ? "ai" : "plain"}` }, human(r.engine)) },
          { label: "Result", render: (r) => r.status === "ok" ? h("span", { class: "small" }, r.summary) : h("span", { class: "small", style: { color: "var(--risk)" } }, r.error) },
          { label: "Time", render: (r) => h("span", { class: "small muted nowrap" }, `${r.duration_ms} ms · ${when(r.created_at)}`) },
        ], tr.runs) : empty("No runs", "AI service runs are logged here.", null, { kind: "ai", icon: "cpu" }), { flush: true, kind: "ai", tag: layerTag("ai") }),
        m.triage ? card("Structured matter (triage output)", h("div", { class: "stack" }, h("div", { class: "row" }, h("span", { class: "pill ai" }, m.triage.legal_area_label), h("span", { class: "pill plain" }, m.triage.country ?? "No country"), h("span", { class: "pill plain" }, human(m.triage.matter_type)), h("span", { class: "pill plain" }, `${human(m.triage.urgency)} urgency`), riskPill(m.triage.risk_level)), h("dl", { class: "kv" }, m.triage.facts.map((f) => [h("dt", null, f.label), h("dd", null, f.value)])), Object.keys(m.answers).length ? h("div", null, h("div", { class: "label" }, "Customer answers"), h("dl", { class: "kv" }, Object.entries(m.answers).map(([k, v]) => [h("dt", null, human(k)), h("dd", null, v)]))) : null)) : null,
        tr.tickets.map((t) => card(`Ticket ${t.ticket.number}`, h("div", { class: "stack" }, h("div", { class: "row" }, statusPill(t.status), h("span", { class: "small" }, t.attorney?.name ?? ""), t.quote ? h("span", { class: "small muted" }, (t.quote.free ? "Free for now" : money(t.quote.total_minor, t.quote.currency))) : null, t.payments.map((p) => h("span", { class: "pill plain mono" }, `${p.reference} · ${p.status}`))), h("a", { class: "btn sm at-soft", href: `#/tickets/${t.ticket.id}` }, "Open ticket")), { kind: "at" })),
        card("Documents", tr.documents.length ? h("div", { class: "stack" }, tr.documents.map((d) => h("button", { class: "file-chip", style: { justifyContent: "flex-start" }, onclick: () => GLD.openDocument(d.id) }, icon("doc"), d.title, h("span", { class: "tiny faint" }, d.shared_with_attorneys.length ? ` · shared with ${d.shared_with_attorneys.map(nameOf).join(", ")}` : "")))) : emptyInline("No documents."))),
      card("Audit trail", tr.audit.length ? h("div", { class: "timeline" }, tr.audit.map(auditRow)) : emptyInline("No events."))));
}, { role: "admin", title: "Matter trace" });

route("admin-attorneys", async () => {
  const [rows, tickets] = await Promise.all([api("/admin/attorneys"), api("/tickets").catch(() => [])]);
  // kind: "verify" | "reject" (a pending profile) | "suspend" (a verified one). Reject and suspend need a reason.
  const verify = (a, kind) => {
    const decision = kind === "verify" ? "verified" : "rejected";
    const affected = tickets.filter((t) => (t.attorney?.id ?? t.ticket.attorney_id) === a.id && ["open", "in_progress", "awaiting_client", "payment_pending"].includes(t.status));
    const note = h("textarea", { class: "textarea", name: "note", id: "verify-note", required: kind !== "verify", style: { minHeight: "70px" } });
    const b = h("button", { class: `btn ${kind === "verify" ? "at" : "danger-solid"}`, id: "verify-submit" }, { verify: "Verify attorney", reject: "Reject profile", suspend: "Suspend attorney" }[kind]);
    const title = { verify: `Verify ${a.name}`, reject: `Reject ${a.name}`, suspend: `Suspend ${a.name}` }[kind];
    const body = h("div", { class: "stack" },
      h("div", null, h("div", { class: "label" }, "Credentials"), h("p", { class: "small muted" }, a.credentials.map((c) => `${c.detail} (${c.jurisdiction}, ${c.year})`).join(" · ") || "No credentials listed.")),
      kind === "suspend" ? h("div", { class: "notice warn small", id: "suspend-impact" }, icon("alert"), h("div", null,
        h("b", null, "They stop being matched and lose access to their tickets at once. "),
        affected.length ? ["These tickets will need a new attorney: ", h("ul", { style: { margin: "4px 0 0", paddingLeft: "18px" } }, affected.map((t) => h("li", null, `${t.ticket.number} · ${t.matter.title} (${human(t.status)})`)))] : "They have no active tickets.")) : null,
      field(kind === "verify" ? "Note (optional)" : "Reason (kept in the audit log)", note, kind === "verify" ? "For example: bar enrolment checked." : null));
    const dlg = modal(title, body, [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), b]);
    b.onclick = () => {
      if (kind !== "verify" && !note.value.trim()) { fieldError(note, "Give a reason."); return; }
      busy(b, async () => { const r = await api(`/admin/attorneys/${a.id}/verify`, { body: { decision, note: note.value.trim() } }); dlg.close(); const move = r.tickets_to_reassign || []; const done = { verify: "verified", reject: "rejected", suspend: "suspended" }[kind]; toast(move.length ? `${a.name} ${done}. Reassign ${move.join(", ")}: ${move.length === 1 ? "it has" : "they have"} no attorney now.` : `${a.name} ${done}.`, move.length ? "error" : undefined); GLD.renderRoute(); });
    };
  };
  const dt = dataTable({
    rows, noun: ["attorney", "attorneys"], caption: "Attorneys",
    cols: [
      { label: "Attorney", sort: (a) => a.name.toLowerCase(), render: (a) => h("div", null, h("div", { class: "row" }, h("span", { class: "t-title" }, a.name), a.sample ? samplePill() : null), h("div", { class: "tiny muted" }, a.headline)) },
      { label: "Jurisdictions", sort: (a) => a.countries.join(", "), render: (a) => a.countries.join(", ") },
      { label: "Practice areas", render: (a) => h("div", { class: "row wrap" }, a.practice_areas.map((p) => h("span", { class: "pill at" }, human(p)))) },
      { label: "Verification", sort: (a) => a.verification.status, render: (a) => statusPill(a.verification.status) },
      { label: "Load", sort: (a) => a.stats?.availability.open_tickets ?? -1, render: (a) => a.stats ? `${a.stats.availability.open_tickets}/${a.stats.availability.max_open_tickets} · ${a.stats.availability.status}` : "—" },
      { label: "", srLabel: "Actions", render: (a) => a.verification.status === "verified" ? h("button", { class: "btn sm danger", onclick: () => verify(a, "suspend") }, "Suspend") : h("div", { class: "row" }, h("button", { class: "btn sm at-soft", onclick: () => verify(a, "verify") }, "Verify"), a.verification.status === "pending" ? h("button", { class: "btn sm ghost danger", onclick: () => verify(a, "reject") }, "Reject") : null) },
    ],
    search: (a) => `${a.name} ${a.headline ?? ""} ${a.countries.join(" ")} ${a.practice_areas.join(" ")}`, searchLabel: "Search attorneys",
    filters: [
      { label: "Verification", options: [["verified", "Verified"], ["pending", "Pending verification"], ["rejected", "Rejected or suspended"]], test: (a, v) => a.verification.status === v },
      { label: "Jurisdiction", options: [...new Set(rows.flatMap((a) => a.countries))].sort().map((c) => [c, c]), test: (a, v) => a.countries.includes(v) },
    ],
  });
  return h("div", null, pageHead("Attorneys", "The verified directory. Only verified, available attorneys are matched to customers.", h("button", { class: "btn at", onclick: addAttorney }, icon("plus"), "Add attorney")),
    h("section", { class: "card at-card" }, dt.tools, dt.body));
}, { role: "admin", title: "Attorneys" });

function addAttorney() {
  const f = (name, label, attrs = {}) => h("label", { class: "field" }, h("span", null, label), h("input", { class: "input", name, ...attrs }));
  const areas = GLD.state.meta.legal_areas;
  const areaBoxes = h("div", { class: "row wrap" }, areas.map((a) => h("label", { class: "row small" }, h("input", { type: "checkbox", value: a.id }), a.label)));
  const form = h("div", { class: "stack" }, f("name", "Full name"), f("email", "Email", { type: "email" }), f("headline", "Headline"), f("countries", "Jurisdictions (comma-separated)"), h("fieldset", { class: "field", "data-field": "practice_areas" }, h("legend", null, "Practice areas"), areaBoxes), f("credential", "Bar admission (e.g. Enrolled, Bar Council of Delhi)"), f("year", "Year admitted", { type: "number", min: "1950", max: "2100" }), h("p", { class: "help" }, "New attorneys start as pending and are not matched until verified."));
  form.prepend(h("p", { class: "tiny muted" }, "Adds a directory profile without a sign-in. To give this attorney a login later, use Users & access → Create user → Attorney with the same email: the login is linked to this profile. An email that already has a profile is refused."));
  const b = h("button", { class: "btn at" }, "Add attorney");
  const dlg = modal("Add attorney", form, [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), b]);
  b.onclick = () => busy(b, async () => {
    const v = (n) => $(`[name=${n}]`, form).value.trim();
    const countries = v("countries").split(",").map((s) => s.trim()).filter(Boolean);
    await api("/admin/attorneys", { body: { id: `att-${Date.now().toString(36)}`, name: v("name"), email: v("email"), headline: v("headline"), countries, practice_areas: $$("input[type=checkbox]:checked", areaBoxes).map((c) => c.value), credentials: v("credential") ? [{ kind: "bar_admission", jurisdiction: countries[0] || "", detail: v("credential"), year: Number(v("year")) || 2020 }] : [] } });
    dlg.close(); toast("Attorney added (pending verification)."); GLD.renderRoute();
  });
}

route("matching", async () => {
  const meta = GLD.state.meta;
  const directory = await api("/admin/attorneys").catch(() => []);
  const covered = [...new Set(directory.filter((a) => a.verification.status === "verified").flatMap((a) => a.countries))].sort();
  const countries = covered.length ? covered : GLD.COUNTRIES;
  const country = h("select", { class: "select", "aria-label": "Country" }, countries.map((c) => h("option", null, c)));
  const area = h("select", { class: "select", "aria-label": "Legal area" }, meta.legal_areas.map((a) => h("option", { value: a.id }, a.label)));
  const host = h("div");
  const run = async () => {
    clear(host).append(loading(3));
    const r = await api(`/admin/matching?country=${encodeURIComponent(country.value)}&legal_area=${area.value}`);
    clear(host).append(r.recommendations.length ? h("div", { class: "grid g3" }, r.recommendations.map((a, i) => h("div", { class: "lawyer" }, h("div", { class: "row" }, h("span", { class: "pill plain" }, `#${i + 1}`), h("div", { class: "name" }, a.name), h("span", { class: "score" }, `${a.score}`)), h("ul", { class: "small muted", style: { margin: 0, paddingLeft: "18px" } }, a.reasons.map((x) => h("li", null, x)))))) : empty("No verified match", "No verified, available attorney covers this jurisdiction and area. Add or verify one in Attorneys."));
  };
  country.onchange = run; area.onchange = run;
  run();
  return h("div", null, pageHead("Matching", "Preview what customers see: the top three verified attorneys for a jurisdiction and practice area, with the scorer's reasons."),
    card("Match preview", h("div", { class: "stack" }, h("div", { class: "row" }, country, area), host), { kind: "at", tag: layerTag("at") }));
}, { role: "admin", title: "Matching" });

route("admin-tickets", async () => {
  const [tickets, disputes] = await Promise.all([api("/tickets"), api("/admin/disputes")]);
  const resolveDispute = (d) => {
    const ta = h("textarea", { class: "textarea", name: "resolution", id: "dispute-resolution", required: true });
    const b = h("button", { class: "btn dark" }, "Resolve dispute");
    const dlg = modal("Resolve dispute", h("div", { class: "stack" }, h("div", null, h("div", { class: "label" }, "The client's dispute"), h("p", { class: "small" }, d.reason)), field("Resolution (shown on the ticket)", ta, null)), [h("button", { class: "btn ghost", onclick: () => dlg.dismiss() }, "Cancel"), b], { guard: () => ta.value.trim().length > 0 });
    b.onclick = () => { if (!ta.value.trim()) { fieldError(ta, "Describe how the dispute was resolved."); return; } busy(b, async () => { await api(`/admin/disputes/${d.id}/resolve`, { body: { resolution: ta.value.trim() } }); dlg.close(); toast("Dispute resolved."); GLD.renderRoute(); }); };
  };
  return h("div", null, pageHead("Tickets", "All GLD tickets, from payment pending to closed."),
    disputes.some((d) => d.status === "open") ? card("Open disputes", h("div", { class: "stack" }, disputes.filter((d) => d.status === "open").map((d) => h("div", { class: "row between" }, h("div", null, h("div", { class: "small" }, d.reason), h("div", { class: "tiny muted" }, when(d.created_at))), h("div", { class: "row" }, h("a", { class: "btn sm ghost", href: `#/tickets/${d.ticket_id}` }, "Ticket"), h("button", { class: "btn sm", onclick: () => resolveDispute(d) }, "Resolve"))))), { kind: "" }) : null,
    (() => {
      const dt = dataTable({
        rows: tickets, noun: ["ticket", "tickets"], caption: "Tickets",
        cols: [
          { label: "Ticket", sort: (t) => t.ticket.number, render: (t) => h("div", null, h("div", { class: "t-title" }, t.matter.title), h("div", { class: "tiny muted" }, `${t.ticket.number} · ${t.customer.organisation}`)) },
          { label: "Attorney", sort: (t) => t.attorney?.name ?? "", render: (t) => t.attorney?.name ?? "—" },
          { label: "Fee", render: (t) => t.quote ? (t.quote.free ? "Free for now" : money(t.quote.total_minor, t.quote.currency)) : "—" },
          { label: "Status", sort: (t) => t.status, render: (t) => statusPill(t.status) },
          { label: "SLA", render: (t) => GLD.slaText(t) },
        ],
        onRow: (t) => go(`#/tickets/${t.ticket.id}`), rowLabel: (t) => `Open ${t.ticket.number}, ${t.matter.title}`,
        search: (t) => `${t.ticket.number} ${t.matter.title} ${t.customer.organisation} ${t.attorney?.name ?? ""}`, searchLabel: "Search tickets",
        filters: [{ label: "Status", options: [...new Set(tickets.map((t) => t.status))].map((x) => [x, human(x)]), test: (t, v) => t.status === v }],
        empty: empty("No tickets", "Paid attorney engagements appear here.", null, { kind: "at", icon: "ticket" }),
      });
      return h("section", { class: "card at-card", style: { marginTop: "14px" } }, dt.tools, dt.body);
    })());
}, { role: "admin", title: "Tickets" });

route("payments", async () => {
  const r = await api("/admin/payments");
  return h("div", null, pageHead("Payments", `Adapter: ${r.adapter.label}. GLD never collects or stores card details.`),
    h("section", { class: "card" }, r.payments.length ? table([
      { label: "Date", render: (p) => h("span", { class: "nowrap" }, when(p.created_at)) },
      { label: "Reference", render: (p) => h("span", { class: "mono" }, p.reference) },
      { label: "Amount", render: (p) => money(p.amount_minor, p.currency) },
      { label: "Status", render: (p) => h("div", null, statusPill(p.status), p.failure_reason ? h("div", { class: "tiny muted" }, p.failure_reason) : null) },
      { label: "Ticket", render: (p) => h("a", { class: "btn sm ghost", href: `#/tickets/${p.ticket_id}`, "aria-label": `Open the ticket for payment ${p.reference}` }, "Open ticket") },
    ], r.payments) : empty("No payments", "Attorney engagement payments appear here.", null, { kind: "at", icon: "card" })));
}, { role: "admin", title: "Payments" });

const INTEGRATION_PILL = { connected: "ok", sandbox: "warn", sample: "warn", built_in: "info", not_connected: "plain" };
function integrationsTable(list) {
  return table([
    { label: "Integration", render: (i) => h("div", null, h("div", { class: "t-title" }, i.label), h("div", { class: "tiny muted" }, i.category)) },
    { label: "Status", render: (i) => h("span", { class: `pill ${INTEGRATION_PILL[i.status]}` }, human(i.status)) },
    { label: "Detail", render: (i) => h("span", { class: "small muted" }, i.detail) },
  ], list);
}

route("ai-services", async () => {
  const r = await api("/admin/ai-services");
  return h("div", null, pageHead("AI services", "Independent services with versioned contracts. The research provider and AI model are replaceable adapters."),
    h("div", { class: "grid g2", style: { marginBottom: "18px" } },
      card("AI providers", h("div", { class: "stack" }, r.providers.map((p) => h("div", { class: "row between" }, h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, p.label), h("div", { class: "tiny muted" }, p.detail)), h("span", { class: `pill ${p.active ? "ok" : "plain"}` }, p.active ? "In use" : p.configured ? "Configured" : "Not configured")))), { kind: "ai" }),
      card("Research providers", h("div", { class: "stack" }, r.research.map((p) => h("div", { class: "row between" }, h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, p.label), h("div", { class: "tiny muted" }, p.kind === "sample" ? "Sample library: outputs are labelled as unverified" : "Live provider adapter")), h("span", { class: `pill ${p.connected ? (p.kind === "sample" ? "warn" : "ok") : "plain"}` }, p.connected ? (p.kind === "sample" ? "Sample data" : "Connected") : "Not connected")))), { kind: "ai" })),
    h("section", { class: "card", style: { marginBottom: "18px" } }, h("div", { class: "card-head" }, h("h2", null, "Service contracts")), table([
      { label: "Service", render: (c) => h("div", null, h("div", { class: "t-title" }, c.name), h("div", { class: "tiny muted mono" }, c.version)) },
      { label: "Operations", render: (c) => h("span", { class: "mono" }, c.operations.join(", ")) },
      { label: "Runs", render: (c) => r.stats[c.name] ? `${r.stats[c.name].runs} · ${Math.round(r.stats[c.name].avg_ms)} ms avg` : "—" },
      { label: "Errors", render: (c) => r.stats[c.name]?.errors ?? 0 },
      { label: "Description", render: (c) => h("span", { class: "small muted" }, c.description) },
    ], r.contracts)),
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", null, "Recent runs")), r.recent.length ? table([
      { label: "Service", render: (x) => x.service },
      { label: "Engine", render: (x) => human(x.engine) },
      { label: "Result", render: (x) => x.status === "ok" ? h("span", { class: "small" }, x.summary) : h("span", { class: "small", style: { color: "var(--risk)" } }, x.error) },
      { label: "When", render: (x) => h("span", { class: "small muted nowrap" }, when(x.created_at)) },
    ], r.recent, (x) => x.matter_id && go(`#/admin-matters/${x.matter_id}`)) : empty("No runs yet", "AI service runs are logged here.", null, { kind: "ai", icon: "cpu" })));
}, { role: "admin", title: "AI services" });

route("rate-cards", async () => {
  const cards = await api("/admin/rate-cards");
  const edit = (c) => {
    const meta = GLD.state.meta;
    const f = (name, label, el) => h("label", { class: "field" }, h("span", null, label), el);
    const inp = (name, value, attrs = {}) => h("input", { class: "input", name, value: value ?? "", ...attrs });
    const sel = (name, opts, value) => h("select", { class: "select", name }, opts.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    const form = h("div", { class: "grid g2" },
      f("country", "Country (* for default)", inp("country", c?.country ?? "India")),
      f("legal_area", "Legal area", sel("legal_area", [["*", "Any"], ...meta.legal_areas.map((a) => [a.id, a.label])], c?.legal_area ?? "employment")),
      f("matter_type", "Matter type", sel("matter_type", ["question_review", "document_review", "contract_review", "drafting", "notice_response", "consultation"].map((m) => [m, human(m)]), c?.matter_type ?? "document_review")),
      f("complexity", "Complexity", sel("complexity", [["standard", "Standard"], ["complex", "Complex"]], c?.complexity ?? "standard")),
      f("fee", "Fee (before tax)", inp("fee", c ? c.fee_minor / 100 : "", { type: "number", min: "1", step: "0.01" })),
      f("currency", "Currency", inp("currency", c?.currency ?? "INR", { maxlength: "3" })),
      f("tax", "Tax %", inp("tax", c?.tax_percent ?? 0, { type: "number", min: "0", max: "50" })),
      f("sla", "SLA (hours)", inp("sla", c?.sla_hours ?? 72, { type: "number", min: "4" })),
      h("label", { class: "field", style: { gridColumn: "1 / -1" } }, h("span", null, "Scope (shown to the customer)"), h("textarea", { class: "textarea", name: "scope" }, c?.scope ?? "")),
      h("label", { class: "row small" }, h("input", { type: "checkbox", name: "active", checked: c ? c.active : true }), "Active"));
    const b = h("button", { class: "btn dark" }, "Save rate card");
    const dlg = modal(c ? "Edit rate card" : "New rate card", form, [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), b], true);
    b.onclick = () => busy(b, async () => {
      const v = (n) => $(`[name=${n}]`, form);
      const body = { country: v("country").value.trim(), legal_area: v("legal_area").value, matter_type: v("matter_type").value, complexity: v("complexity").value, fee_minor: Math.round(Number(v("fee").value) * 100), currency: v("currency").value.trim(), tax_percent: Number(v("tax").value), sla_hours: Number(v("sla").value), scope: v("scope").value.trim(), active: v("active").checked };
      await api(c ? `/admin/rate-cards/${c.id}` : "/admin/rate-cards", { body });
      dlg.close(); toast("Rate card saved."); GLD.renderRoute();
    });
  };
  return h("div", null, pageHead("Rate cards", "Fixed fees by country, practice area, matter type and complexity. Quotes are priced from the most specific active card.", h("button", { class: "btn dark", onclick: () => edit(null) }, icon("plus"), "New rate card")),
    h("section", { class: "card" }, cards.length ? table([
      { label: "Country", render: (c) => c.country === "*" ? h("span", { class: "muted" }, "Default") : c.country },
      { label: "Area", render: (c) => c.legal_area === "*" ? h("span", { class: "muted" }, "Any") : human(c.legal_area) },
      { label: "Matter type", render: (c) => human(c.matter_type) },
      { label: "Complexity", render: (c) => human(c.complexity) },
      { label: "Fee", render: (c) => h("div", null, money(c.fee_minor, c.currency), h("div", { class: "tiny muted" }, c.tax_percent ? `+${c.tax_percent}% tax` : "No tax")) },
      { label: "SLA", render: (c) => `${c.sla_hours}h` },
      { label: "Status", render: (c) => c.active ? h("span", { class: "pill ok" }, "Active") : h("span", { class: "pill" }, "Inactive") },
      { label: "Updated", render: (c) => h("span", { class: "tiny muted" }, `${day(c.updated_at)} · ${c.updated_by}`) },
    ], cards, edit, { rowLabel: (c) => `Edit rate card: ${c.country === "*" ? "Default" : c.country}, ${human(c.matter_type)}` }) : empty("No rate cards", "Add the first fixed fee.", null, { kind: "at", icon: "tag" })));
}, { role: "admin", title: "Rate cards" });

// Law source watcher: the official pages and PDFs cited by the Singapore knowledge base, checked
// weekly. A change is never applied automatically: an admin reviews it here, and until then answers
// citing the affected provisions say they may be out of date.
const SOURCE_STATUS = { changed: ["risk", "Changed, needs review"], broken: ["risk", "Not reachable"], unreadable: ["warn", "Check by hand"], new: ["plain", "Not checked yet"], ok: ["ok", "Up to date"] };
const sourcePill = (st) => h("span", { class: `pill ${SOURCE_STATUS[st][0]}` }, SOURCE_STATUS[st][1]);
const shortUrl = (u) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\?.*$/, "");
const REVIEW_DECISIONS = [["knowledge_base_updated", "Knowledge base updated to match the new source"], ["no_legal_change", "No legal change (wording, layout or dates only)"], ["link_fixed", "Link corrected in the knowledge base"]];

async function openSource(id) {
  const s = await api(`/admin/source-watch/${id}`);
  const c = s.change;
  const lines = (title, list, count, kind) => count ? h("div", { style: { marginTop: "10px" } }, h("div", { class: "small" }, h("b", null, title), h("span", { class: "muted" }, ` (${count}${count > list.length ? `, first ${list.length} shown` : ""})`)),
    h("ul", { class: `small src-diff ${kind}` }, list.map((l) => h("li", null, l)))) : null;
  const body = h("div", null,
    h("p", { class: "small url-cell" }, sourcePill(s.status), " ", h("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.url)),
    s.final_url ? h("p", { class: "tiny muted" }, `Redirects to ${s.final_url}`) : null,
    h("p", { class: "tiny muted" }, `Last checked ${s.last_checked_at ? when(s.last_checked_at) : "never"} · ${s.last_result ?? "No result yet"}${s.baseline_at ? ` · Reviewed version from ${day(s.baseline_at)}` : ""}`),
    h("div", { class: "small", style: { marginTop: "8px" } }, h("b", null, "Cited by"), h("ul", null, s.provisions.map((p) => h("li", null, `${p.title} `, h("span", { class: "tiny muted" }, `(${p.pack} · ${p.id})`))))),
    c ? h("div", { class: "card-body", style: { background: "var(--warn-50)", borderRadius: "10px", marginTop: "10px" } },
      h("div", { class: "small" }, h("b", null, `Change detected ${day(c.detected_at)}`)),
      s.kind === "pdf" ? h("p", { class: "small" }, `The PDF file changed (${c.previous_size.toLocaleString()} to ${c.new_size.toLocaleString()} bytes). Open the link and compare it with the knowledge base.`) : null,
      lines("Added", c.added, c.added_count, "add"),
      lines("Removed", c.removed, c.removed_count, "del")) : null,
    s.last_review ? h("p", { class: "tiny muted", style: { marginTop: "10px" } }, `Last review: ${human(s.last_review.decision)} by ${s.last_review.by}, ${when(s.last_review.at)}: ${s.last_review.note}`) : null);
  if (s.status !== "changed" && s.status !== "broken") return modal("Law source", body, null, true);
  const decisions = s.status === "broken" ? REVIEW_DECISIONS.filter(([v]) => v === "link_fixed") : REVIEW_DECISIONS.filter(([v]) => v !== "link_fixed");
  const sel = h("select", { class: "select", name: "decision" }, decisions.map(([v, l]) => h("option", { value: v }, l)));
  const note = h("textarea", { class: "textarea", name: "note", "aria-describedby": "review-note-help" });
  body.append(h("div", { class: "grid", style: { marginTop: "12px" } }, h("label", { class: "field" }, h("span", null, "Outcome"), sel), h("label", { class: "field" }, h("span", null, "Note"), note, h("span", { class: "help", id: "review-note-help" }, "What you checked and what you changed. Kept in the audit log."))),
    h("p", { class: "tiny muted" }, "Update the knowledge base first if the law changed. Marking this reviewed makes the current version the reviewed one and removes the warning from answers."));
  const b = h("button", { class: "btn dark" }, "Mark reviewed");
  const dlg = modal("Review law source change", body, [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), b], true);
  b.onclick = () => busy(b, async () => {
    await api(`/admin/source-watch/${s.id}/review`, { body: { decision: sel.value, note: note.value.trim() } });
    dlg.close(); toast("Review recorded."); GLD.renderRoute();
  });
}

route("law-sources", async () => {
  const o = await api("/admin/source-watch");
  const run = (all) => (e) => busy(e.currentTarget, async () => {
    const r = await api("/admin/source-watch/run", { body: { all } });
    toast(r.started ? "Check started. It takes a minute or two; refresh this page to see the results." : "A check is already running.");
    setTimeout(() => GLD.renderRoute(), 1500);
  });
  const lr = o.last_run;
  return h("div", null,
    pageHead("Law sources", `The official pages and PDFs cited by the Singapore knowledge base, checked every ${o.interval_days} days. A change is never applied automatically: review it here. Until then, answers citing it warn that it may be out of date.`,
      [h("button", { class: "btn ghost", onclick: run(true), disabled: o.running }, icon("search"), "Check all now"), h("button", { class: "btn dark", onclick: run(false), disabled: o.running }, icon("clock"), o.running ? "Checking…" : "Check due sources")]),
    h("div", { class: "grid g4", style: { marginBottom: "14px" } },
      stat("Changed", o.counts.changed, "Need review", { kind: o.counts.changed ? "warn" : "", icon: "alert" }),
      stat("Not reachable", o.counts.broken, "Link broken or page gone", { kind: o.counts.broken ? "warn" : "", icon: "link" }),
      stat("Check by hand", o.counts.unreadable, "Text shown only with JavaScript", { kind: o.counts.unreadable ? "warn" : "", icon: "eye" }),
      stat("Up to date", o.counts.ok, o.counts.new ? `${o.counts.new} not checked yet` : "Same as the reviewed version", { kind: o.counts.ok ? "ai" : o.counts.new ? "warn" : "", icon: "check" })),
    lr ? h("p", { class: "small muted", style: { margin: "0 0 10px" } }, `Last check ${when(lr.finished_at)}: ${lr.checked} checked, ${lr.unchanged} unchanged, ${lr.baselines} first versions recorded, ${lr.changed.length} changed, ${lr.broken.length} not reachable, ${lr.unreadable.length} to check by hand, ${lr.errors} temporary errors.`) : null,
    (() => {
      const order = { changed: 0, broken: 1, unreadable: 2, new: 3, ok: 4 };
      const dt = dataTable({
        rows: o.sources, noun: ["source", "sources"], caption: "Law sources", pageSize: 30,
        cols: [
          { label: "Status", sort: (s) => order[s.status] ?? 9, render: (s) => sourcePill(s.status) },
          { label: "Source", sort: (s) => shortUrl(s.url), render: (s) => h("div", { class: "url-cell" }, h("div", { class: "small" }, shortUrl(s.url)), h("div", { class: "tiny muted" }, s.kind ? s.kind.toUpperCase() : "")) },
          { label: "Cited by", sort: (s) => s.provisions.length, render: (s) => h("span", { class: "small", title: s.provisions.map((p) => p.title).join("\n") }, `${s.provisions.length} provision${s.provisions.length === 1 ? "" : "s"}`) },
          { label: "Last checked", sort: (s) => s.last_checked_at ?? "", render: (s) => h("span", { class: "tiny muted" }, s.last_checked_at ? when(s.last_checked_at) : "Never") },
          { label: "Result", render: (s) => h("span", { class: "tiny url-cell" }, s.last_result ?? "—") },
        ],
        onRow: (s) => openSource(s.id), rowLabel: (s) => `Open ${shortUrl(s.url)}`,
        search: (s) => `${s.url} ${s.provisions.map((p) => p.title).join(" ")}`, searchLabel: "Search sources",
        filters: [{ label: "Status", options: Object.entries(SOURCE_STATUS).map(([k, v]) => [k, v[1]]), test: (s, v) => s.status === v }],
      });
      return h("section", { class: "card" }, dt.tools, dt.body);
    })());
}, { role: "admin", title: "Law sources" });

function learnedCaseDialog(c, done) {
  const right = c.sources.filter((x) => x.verdict === "right").map((x) => x.provision_id);
  const wrong = c.sources.filter((x) => x.verdict === "wrong").map((x) => x.provision_id);
  const body = h("div", { class: "stack" },
    h("p", { class: "small" }, c.case_summary),
    h("dl", { class: "kv" },
      h("dt", null, "Relevant"), h("dd", { class: "small" }, [...right, ...c.missing].join(", ") || "—"),
      h("dt", null, "Not relevant"), h("dd", { class: "small" }, wrong.join(", ") || "—"),
      h("dt", null, "Added as missing"), h("dd", { class: "small" }, c.missing.join(", ") || "—"),
      h("dt", null, "Attorney"), h("dd", null, `${c.attorney_name}, ${when(c.updated_at)}`),
      h("dt", null, "Sources found by"), h("dd", { class: "small" }, c.retrieval ? (c.retrieval.method === "agent" ? `Research agent (${c.retrieval.engine})` : "Keyword search") : "—"),
      c.note ? [h("dt", null, "Note"), h("dd", { class: "small" }, c.note)] : null,
      c.disabled ? [h("dt", null, "Switched off"), h("dd", { class: "small" }, `${c.disabled.by}, ${when(c.disabled.at)}: ${c.disabled.reason}`)] : null));
  const reason = h("textarea", { class: "textarea", name: "reason", rows: 2, "aria-describedby": "lc-reason-help" });
  if (c.status === "active") body.append(h("label", { class: "field" }, h("span", null, "Reason to switch off"), reason, h("span", { class: "help", id: "lc-reason-help" }, "Why this case should not guide the agent. Kept in the audit log.")));
  const b = h("button", { class: c.status === "active" ? "btn" : "btn dark" }, c.status === "active" ? "Switch off" : "Switch on");
  const dlg = modal("Learned case", body, [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Close"), b], true);
  b.onclick = () => (c.status === "active" && !reason.value.trim() ? fieldError(reason, "Give a reason.") : busy(b, async () => {
    await api(`/admin/learned-cases/${c.id}/${c.status === "active" ? "disable" : "enable"}`, { body: c.status === "active" ? { reason: reason.value.trim() } : {} });
    dlg.close(); toast(c.status === "active" ? "Switched off: the agent no longer sees this case." : "Switched on."); done();
  }));
}

route("learned-cases", async () => {
  const cases = await api("/admin/learned-cases");
  const active = cases.filter((c) => c.status === "active");
  const wrongCount = cases.reduce((n, c) => n + c.sources.filter((x) => x.verdict === "wrong").length, 0);
  const missingCount = cases.reduce((n, c) => n + c.missing.length, 0);
  return h("div", null,
    pageHead("Learned cases", "Lawyers\u2019 reviews of the Singapore sources cited in answers. The research agent is shown the most similar active cases before it chooses sources, and every case is also a test question (npm run agent-eval -- --learned). Switch off a case that should not guide the agent."),
    h("div", { class: "grid g4", style: { marginBottom: "14px" } },
      stat("Active cases", active.length, `${cases.length - active.length} switched off`, { kind: "ai", icon: "check" }),
      stat("Sources marked wrong", wrongCount, "Across all reviews", { kind: wrongCount ? "warn" : "", icon: "alert" }),
      stat("Missing sources added", missingCount, "Provisions the answers missed", { icon: "search" }),
      stat("Found by the agent", cases.filter((c) => c.retrieval?.method === "agent").length, "Reviews of agent answers", { icon: "eye" })),
    h("section", { class: "card" }, cases.length ? table([
      { label: "Case", render: (c) => h("div", { class: "small", style: { maxWidth: "440px" } }, c.case_summary) },
      { label: "Right / wrong / missing", render: (c) => h("span", { class: "small mono" }, `${c.sources.filter((x) => x.verdict === "right").length} / ${c.sources.filter((x) => x.verdict === "wrong").length} / ${c.missing.length}`) },
      { label: "Attorney", render: (c) => h("span", { class: "small" }, c.attorney_name) },
      { label: "Updated", render: (c) => h("span", { class: "tiny muted" }, when(c.updated_at)) },
      { label: "Status", render: (c) => c.status === "active" ? h("span", { class: "pill ok" }, "Active") : h("span", { class: "pill" }, "Switched off") },
    ], cases, (c) => learnedCaseDialog(c, () => GLD.renderRoute()), { rowLabel: (c) => `Open case: ${c.case_summary.slice(0, 60)}` }) : empty("No learned cases yet", "When a lawyer reviews the sources of a Singapore answer on a ticket, the review appears here.", null, { kind: "ai", icon: "check" })));
}, { role: "admin", title: "Learned cases" });

route("audit", async () => {
  const logs = await api("/admin/audit");
  const linkOf = (l) => (l.target.type === "matter" ? `#/admin-matters/${l.target.id}` : l.target.type === "ticket" ? `#/tickets/${l.target.id}` : null);
  const dt = dataTable({
    rows: logs, noun: ["event", "events"], caption: "Audit log", pageSize: 50,
    cols: [
      { label: "When", sort: (l) => l.created_at, render: (l) => h("span", { class: "small nowrap" }, when(l.created_at)) },
      { label: "Actor", sort: (l) => l.actor.name, render: (l) => h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, l.actor.name), h("div", { class: "tiny muted" }, human(l.actor.role))) },
      { label: "Action", sort: (l) => l.action, render: (l) => h("div", null, h("div", { class: "small" }, actionText(l.action)), h("div", { class: "tiny muted mono" }, l.action)) },
      { label: "Target", render: (l) => { const href = linkOf(l); const text = `${human(l.target.type)}${l.target.label ? ` · ${l.target.label}` : ""}`; return href ? h("a", { class: "small", href }, text) : h("span", { class: "small" }, text); } },
      { label: "Detail", render: (l) => h("span", { class: "small muted" }, l.detail) },
    ],
    search: (l) => `${l.action} ${actionText(l.action)} ${l.actor.name} ${l.detail} ${l.target.label ?? ""}`, searchLabel: "Search the audit log",
    filters: [
      { label: "Area", options: [...new Set(logs.map((l) => l.action.split(".")[0]))].sort().map((a) => [a, human(a)]), test: (l, v) => l.action.split(".")[0] === v },
      { label: "Actor role", options: [...new Set(logs.map((l) => l.actor.role))].map((r) => [r, human(r)]), test: (l, v) => l.actor.role === v },
    ],
    empty: empty("No events", "Nothing has been recorded yet.", null, { icon: "list" }),
  });
  return h("div", null, pageHead("Audit log", "Append-only record of sign-ins, document access, AI runs, quotes, payments, ticket events and admin changes. The most recent events are shown."), h("section", { class: "card" }, dt.tools, dt.body));
}, { role: "admin", title: "Audit log" });

route("admin-settings", async () => {
  const s = await api("/admin/settings");
  return h("div", null, pageHead("Settings", "Integrations and platform security. Unconnected integrations are shown as such."),
    h("section", { class: "card", style: { marginBottom: "18px" } }, h("div", { class: "card-head" }, h("h2", null, "Integrations")), integrationsTable(s.integrations)),
    card("Security", h("dl", { class: "kv" },
      h("dt", null, "Database"), h("dd", null, s.database),
      h("dt", null, "Encryption keys"), h("dd", null, { environment: "From environment (GLD_DATA_KEY / GLD_URL_SECRET)", "data-dir": "Generated in the local data directory (gitignored)", ephemeral: "Per process (in-memory demo)" }[s.secrets]),
      h("dt", null, "Sessions"), h("dd", null, "HttpOnly, SameSite=Strict cookies; 12-hour expiry; hashed tokens"),
      h("dt", null, "Access control"), h("dd", null, "Role checks on every route; organisation isolation in every service"),
      h("dt", null, "Documents"), h("dd", null, "AES-256-GCM at rest; signed, expiring download links"))),
    h("div", { style: { marginTop: "18px" } }, GLD.passwordCard()));
}, { role: "admin", title: "Settings" });

// ---------------------------------------------------------------- users & access
function resetLinkDialog(u) {
  const b = h("button", { class: "btn dark", id: "issue-reset" }, "Create one-time link");
  const body = h("div", { class: "stack" },
    h("p", { class: "small" }, `Creates a password reset link for ${u.name} (${u.email}). It works once, for one hour, and any earlier link stops working.`),
    h("p", { class: "small muted" }, "Email isn't connected yet, so send the link to the user yourself through a channel you trust. Don't post it anywhere shared."));
  const cancel = h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel");
  const dlg = modal("Reset password", body, [cancel, b]);
  b.onclick = () => busy(b, async () => {
    const r = await api(`/admin/users/${u.id}/reset-link`, { body: {} });
    const url = `${location.origin}/#/reset/${encodeURIComponent(r.token)}`;
    const box = h("input", { class: "input mono", readonly: true, value: url, id: "reset-url", "aria-label": "Reset link" });
    const copy = h("button", { class: "btn", onclick: async () => { try { await navigator.clipboard.writeText(url); toast("Link copied."); } catch { box.select(); } } }, "Copy link");
    clear(body).append(h("p", { class: "small" }, `One-time link for ${u.email}, valid until ${when(r.expires_at)}:`), box, h("div", { class: "row" }, copy), h("p", { class: "tiny muted" }, "This is the only time the link is shown."));
    b.remove();
    cancel.textContent = "Close";
    GLD.renderRoute();
  });
}

/** Create user: a customer (with its organisation), attorney (pending verification) or PYNK Admin login. */
function createUserDialog() {
  const f = (name, label, attrs = {}, help) => h("label", { class: "field" }, h("span", null, label), h("input", { class: "input", name, id: `cu-${name}`, ...attrs }), help ? h("span", { class: "help" }, help) : null);
  const type = h("select", { class: "select", name: "account_type", id: "cu-type" },
    h("option", { value: "customer" }, "Customer"), h("option", { value: "attorney" }, "Attorney"), h("option", { value: "admin" }, "Pynk Admin"));
  const country = h("select", { class: "select", name: "country", id: "cu-country" }, h("option", { value: "" }, "Choose…"), COUNTRIES.map((c) => h("option", null, c)));
  const areas = h("div", { class: "row", style: { flexWrap: "wrap", gap: "8px" } }, (GLD.state.meta?.legal_areas ?? []).map((a) => h("label", { class: "row small" }, h("input", { type: "checkbox", value: a.id }), a.label)));
  const groups = {
    customer: h("div", { class: "stack", "data-type": "customer" },
      f("organisation", "Organisation name", { required: true }),
      h("label", { class: "field" }, h("span", null, "Country"), country),
      f("title", "Job title", { placeholder: "Optional" })),
    attorney: h("div", { class: "stack", "data-type": "attorney" },
      f("countries", "Jurisdictions (comma-separated)", { required: true, placeholder: "e.g. Singapore" }),
      h("fieldset", { class: "field", "data-field": "practice_areas" }, h("legend", null, "Practice areas"), areas),
      f("bar_admission", "Bar admission", { required: true, placeholder: "e.g. Advocate & Solicitor, Supreme Court of Singapore" }),
      f("year_admitted", "Year admitted", { type: "number", required: true, min: "1950", max: String(new Date().getFullYear()) }),
      f("headline", "Headline", { placeholder: "Optional" }),
      h("p", { class: "tiny muted" }, "A new attorney profile starts as pending. Verify it in Attorneys before the attorney can be matched."),
      h("p", { class: "tiny muted", id: "cu-link-note" }, "If a profile already exists for this email (added under Attorneys without a login), the login is linked to that profile and the details above aren't needed: the profile, including its verification status, is kept as it is.")),
    admin: h("div", { class: "stack", "data-type": "admin" },
      f("admin_title", "Job title", { placeholder: "Optional, e.g. GLD Operations" }),
      h("p", { class: "tiny muted" }, "A Pynk Admin has full access to the admin portal and is not linked to any organisation.")),
  };
  const show = () => { for (const [k, g] of Object.entries(groups)) g.hidden = k !== type.value; };
  type.onchange = show;
  show();
  const body = h("div", { class: "stack" },
    f("name", "Full name", { required: true, autocomplete: "off" }),
    f("email", "Email address", { type: "email", required: true, autocomplete: "off" }, "This is the username."),
    h("label", { class: "field" }, h("span", null, "Account type"), type),
    ...Object.values(groups),
    h("p", { class: "tiny muted" }, "A temporary password is generated and shown once. The user must change it at first sign-in."));
  const err = h("div");
  body.append(err);
  const b = h("button", { class: "btn dark", id: "cu-submit" }, "Create user");
  const cancel = h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel");
  const dlg = modal("Create user", body, [cancel, b]);
  b.onclick = () => busy(b, async () => {
    clear(err);
    const v = (n) => $(`[name=${n}]`, body).value.trim();
    const t = type.value;
    const payload = { account_type: t, name: v("name"), email: v("email") };
    if (t === "customer") Object.assign(payload, { organisation: v("organisation"), country: country.value, ...(v("title") ? { title: v("title") } : {}) });
    if (t === "attorney") {
      // Only filled-in fields are sent: for a lawyer who already has a profile none are needed.
      const countries = v("countries").split(",").map((x) => x.trim()).filter(Boolean);
      const practice = $$("input[type=checkbox]:checked", areas).map((c) => c.value);
      Object.assign(payload, {
        ...(countries.length ? { countries } : {}), ...(practice.length ? { practice_areas: practice } : {}),
        ...(v("bar_admission") ? { bar_admission: v("bar_admission") } : {}), ...(v("year_admitted") ? { year_admitted: Number(v("year_admitted")) } : {}),
        ...(v("headline") ? { headline: v("headline") } : {}),
      });
    }
    if (t === "admin" && v("admin_title")) payload.title = v("admin_title");
    let r;
    try { r = await api("/admin/users", { body: payload }); } catch (x) { err.append(errorBox(x)); return; }
    credentialsView(r, body);
    b.remove();
    cancel.textContent = "Done";
    GLD.renderRoute();
  });
}

/** The new account's username and temporary password, shown once, with a copy button. */
function credentialsView(r, body) {
  const kind = { customer: "Customer", attorney: "Attorney", admin: "Pynk Admin" }[r.user.role] ?? human(r.user.role);
  const expires = new Date(r.user.temporary_password_expires_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const text = `Pynk Counsel sign-in: ${location.origin}\nUsername: ${r.username}\nTemporary password: ${r.temporary_password}\nIt expires on ${expires}. You will be asked to choose your own password when you first sign in.`;
  const user = h("input", { class: "input mono", readonly: true, value: r.username, id: "cu-username", "aria-label": "Username" });
  const pass = h("input", { class: "input mono", readonly: true, value: r.temporary_password, id: "cu-password", "aria-label": "Temporary password" });
  const copy = h("button", { class: "btn", id: "cu-copy", onclick: async () => { try { await navigator.clipboard.writeText(text); toast("Credentials copied."); } catch { pass.select(); } } }, "Copy credentials");
  clear(body).append(
    h("div", { class: "notice ok small" }, `${kind} account created for ${r.user.name}${r.organisation ? ` (${r.organisation.name})` : ""}.`),
    r.linked_profile ? h("div", { class: "notice small", id: "cu-linked" }, `Linked to the existing attorney profile ${r.linked_profile.name} (${r.linked_profile.id}). The profile wasn't changed; its verification status is ${r.linked_profile.verification}.`) : null,
    h("label", { class: "field" }, h("span", null, "Username (email)"), user),
    h("label", { class: "field" }, h("span", null, "Temporary password"), pass),
    h("div", { class: "row" }, copy),
    h("p", { class: "small" }, "Email isn't connected, so share these credentials with the user yourself through a secure channel. Don't post them anywhere shared."),
    h("p", { class: "tiny muted" }, `This is the only time the password is shown; GLD stores only a hash of it. The user must change it at first sign-in, by ${expires} (7 days); after that it stops working. If it is lost or expires, use Reset password to create a one-time link.`));
}

route("users", async () => {
  const r = await api("/admin/users");
  const open = r.requests.filter((q) => q.status === "open");
  const dt = dataTable({
    rows: r.users, noun: ["account", "accounts"], caption: "Users",
    search: (u) => `${u.name} ${u.email} ${u.organisation ?? ""}`, searchLabel: "Search name, email or organisation",
    filters: [{ label: "Role", options: [["customer", "Customer"], ["attorney", "Attorney"], ["admin", "Pynk Admin"]], test: (u, v) => u.role === v }],
    empty: empty("No users", "Accounts appear here once they're created.", null, { icon: "users" }),
    cols: [
      { label: "User", sort: (u) => u.name.toLowerCase(), render: (u) => h("div", null, h("div", { class: "t-title" }, u.name), h("div", { class: "tiny muted" }, u.email)) },
      { label: "Role", sort: (u) => u.role, render: (u) => h("div", null, h("span", { class: `pill ${u.role === "attorney" ? "at" : u.role === "customer" ? "ai" : "plain"}` }, { customer: "Customer", attorney: "Attorney", admin: "Pynk Admin" }[u.role] ?? human(u.role)), u.must_change_password ? h("div", { class: "tiny muted" }, u.temporary_password_expires_at && Date.parse(u.temporary_password_expires_at) <= Date.now() ? "Temporary password expired: send a reset link" : "Temporary password not changed yet") : null, u.verification && u.verification !== "verified" ? h("div", { class: "tiny muted" }, `Verification ${u.verification}`) : null) },
      { label: "Organisation", sort: (u) => u.organisation ?? "", render: (u) => u.organisation ?? h("span", { class: "muted" }, "—") },
      { label: "Joined", sort: (u) => u.created_at, render: (u) => h("span", { class: "small muted nowrap" }, day(u.created_at)) },
      { label: "", srLabel: "Actions", render: (u) => h("button", { class: "btn sm ghost", "data-reset": u.email, "aria-label": `Reset password for ${u.name}`, onclick: () => resetLinkDialog(u) }, "Reset password") },
    ],
  });
  return h("div", null,
    pageHead("Users & access", "Everyone with a Pynk Counsel account. Only Pynk Admins create accounts, with Create user; new attorneys stay unmatched until verified in Attorneys.", h("button", { class: "btn dark", id: "create-user", onclick: createUserDialog }, icon("plus"), "Create user")),
    card(`Password reset requests${open.length ? ` (${open.length} open)` : ""}`, r.requests.length ? table([
      { label: "Requested", render: (x) => h("span", { class: "small nowrap" }, when(x.created_at)) },
      { label: "User", render: (x) => x.user ? h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, x.user.name), h("div", { class: "tiny muted" }, x.email)) : x.email },
      { label: "Status", render: (x) => h("span", { class: `pill ${x.status === "open" ? "warn" : x.status === "completed" ? "ok" : ""}` }, human(x.status)) },
      { label: "", srLabel: "Actions", render: (x) => x.status === "open" && x.user ? h("div", { class: "row" }, h("button", { class: "btn sm dark", onclick: () => resetLinkDialog(x.user) }, "Create link"), (() => { const d = h("button", { class: "btn sm ghost danger", "data-dismiss": x.email, onclick: async () => { if (!(await confirmDialog({ title: "Dismiss this request?", body: `${x.user.name} (${x.email}) asked for a password reset. Dismissing closes the request without sending a link; they would need to ask again.`, confirm: "Dismiss request", danger: true }))) return; busy(d, async () => { await api(`/admin/reset-requests/${x.id}/dismiss`, { body: {} }); toast("Request dismissed."); GLD.renderRoute(); }); } }, "Dismiss"); return d; })()) : null },
    ], r.requests) : h("div", { class: "card-body" }, h("p", { class: "small muted" }, "No requests. Users ask from \"Forgot password?\" on the sign-in page.")), { flush: true }),
    h("section", { class: "card", style: { marginTop: "18px" } }, dt.tools, dt.body));
}, { role: "admin", title: "Users & access" });
