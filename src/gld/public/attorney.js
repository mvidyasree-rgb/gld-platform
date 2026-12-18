// Counsel / attorney workspace. Attorneys see only paid tickets assigned to them.
"use strict";

GLD.navs.attorney = [
  { href: "#/", label: "Overview", icon: "home" },
  { section: "Work" },
  { href: "#/queue", label: "Work Queue", icon: "inbox", layer: "at" },
  { href: "#/my-tickets", label: "My Tickets", icon: "ticket", layer: "at" },
  { href: "#/messages", label: "Messages", icon: "chat", layer: "at" },
  { href: "#/documents", label: "Documents", icon: "doc", layer: "at" },
  { section: "Account" },
  { href: "#/earnings", label: "Earnings", icon: "coins" },
  { href: "#/profile", label: "Profile", icon: "user" },
];

const openTicket = { rowLabel: (t) => `Open ${t.ticket.number}, ${t.matter.title}` };
const ticketCols = [
  { label: "Matter", render: (t) => h("div", null, h("div", { class: "t-title", title: t.matter.title }, t.matter.title), h("div", { class: "tiny muted" }, `${t.ticket.number} · ${t.customer.organisation}`)) },
  { label: "Area", render: (t) => h("span", { class: "pill at" }, t.matter.legal_area ?? "—") },
  { label: "Jurisdiction", render: (t) => t.matter.country ?? "—" },
  { label: "Risk", render: (t) => riskPill(t.matter.risk) },
  { label: "Status", render: (t) => statusPill(t.status) },
  { label: "SLA", render: (t) => GLD.slaText(t) },
];

route("", async () => {
  const o = await api("/overview");
  const me = GLD.state.me;
  const earn = Object.entries(o.earnings.by_currency);
  return h("div", null,
    pageHead(`Welcome, ${me.user.name.replace(/^(Adv\.|Dr\.)\s*/, "").split(" ")[0]}`, me.attorney ? `${me.attorney.headline} · ${me.attorney.verification.status === "verified" ? "Verified" : "Verification pending"}` : null),
    h("div", { class: "grid g4", style: { marginBottom: "18px" } },
      stat("New paid matters", o.counts.new, "Paid and assigned to you", { kind: "at", icon: "inbox", href: "#/queue" }),
      stat("In progress", o.counts.in_progress, "Clock running", { kind: "at", icon: "ticket", href: "#/my-tickets" }),
      stat("Awaiting client", o.counts.awaiting_client, "SLA paused", { icon: "chat", href: "#/my-tickets" }),
      stat("Due within 24h", o.counts.due_24h, o.counts.due_24h ? "Prioritise these" : "Nothing urgent", { kind: o.counts.due_24h ? "warn" : "", icon: "clock" })),
    h("div", { class: "split" },
      card("Work queue", o.queue.length ? table(ticketCols, o.queue, (t) => go(`#/tickets/${t.ticket.id}`), openTicket) : empty("Queue is clear", "New paid matters assigned to you appear here.", null, { kind: "at", icon: "inbox" }), { kind: "at", flush: true, tag: layerTag("at"), right: h("a", { class: "btn sm ghost", href: "#/queue" }, "Open queue") }),
      h("div", { class: "stack" },
        card("Earnings", earn.length ? h("div", { class: "stack" }, earn.map(([c, e]) => h("div", { class: "row between" }, h("div", null, h("div", { class: "fee" }, money(e.payout_minor, c)), h("div", { class: "tiny muted" }, `Your ${o.earnings.share_percent}% share of ${money(e.gross_minor, c)} net fees · ${e.tickets} ticket${e.tickets === 1 ? "" : "s"}`))))) : emptyInline("Earnings appear once paid matters are assigned to you.", "at"), { right: h("a", { class: "btn sm ghost", href: "#/earnings" }, "Details") }),
        card("In progress", o.active.length ? h("div", { class: "stack" }, o.active.map((t) => h("a", { href: `#/tickets/${t.ticket.id}`, class: "row between", style: { textDecoration: "none" } }, h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, t.matter.title), h("div", { class: "tiny muted" }, t.ticket.number)), statusPill(t.status)))) : emptyInline("Nothing in progress.", "at")))));
}, { role: "attorney", title: "Overview" });

route("queue", async () => {
  const tickets = (await api("/tickets")).filter((t) => t.status === "open");
  return h("div", null, pageHead("Work Queue", "Paid matters assigned to you that you haven't started. The SLA clock is already running."),
    h("section", { class: "card at-card" }, tickets.length ? table(ticketCols, tickets, (t) => go(`#/tickets/${t.ticket.id}`), openTicket) : empty("Queue is clear", "New paid matters assigned to you appear here.", null, { kind: "at", icon: "inbox" })));
}, { role: "attorney", title: "Work Queue" });

route("my-tickets", async () => {
  const tickets = await api("/tickets");
  const seg = h("div", { class: "seg", role: "group", "aria-label": "Show tickets" });
  const host = h("div");
  const count = h("p", { class: "small muted", "aria-live": "polite", style: { margin: "0 0 10px" } });
  const filters = [["all", "All"], ["active", "Active"], ["awaiting_client", "Awaiting client"], ["done", "Resolved"]];
  const draw = (f) => {
    $$("button", seg).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.f === f)));
    const rows = tickets.filter((t) => f === "all" || (f === "active" ? ["open", "in_progress"].includes(t.status) : f === "done" ? ["resolved", "closed"].includes(t.status) : t.status === f));
    count.textContent = `${rows.length} of ${tickets.length} ticket${tickets.length === 1 ? "" : "s"}`;
    clear(host).append(rows.length ? table(ticketCols, rows, (t) => go(`#/tickets/${t.ticket.id}`), openTicket) : empty("No tickets", "Nothing in this view.", null, { kind: "at", icon: "ticket" }));
  };
  for (const [f, l] of filters) seg.append(h("button", { type: "button", "data-f": f, onclick: () => draw(f) }, l));
  draw("all");
  return h("div", null, pageHead("My Tickets", null, seg), count, h("section", { class: "card" }, host));
}, { role: "attorney", title: "My Tickets" });

route("messages", async () => {
  const tickets = (await api("/tickets")).filter((t) => t.messages.some((m) => m.kind !== "system"));
  const latest = (t) => [...t.messages].reverse().find((m) => m.kind !== "system");
  tickets.sort((a, b) => latest(b).at.localeCompare(latest(a).at));
  return h("div", null, pageHead("Messages", "The latest message on each of your tickets. Replies happen inside the ticket."),
    h("section", { class: "card" }, tickets.length ? h("div", null, tickets.map((t) => { const m = latest(t); return h("a", { href: `#/tickets/${t.ticket.id}`, class: "notif", style: { textDecoration: "none", display: "grid" } }, h("div", { class: "row between" }, h("b", { class: "small" }, `${t.ticket.number} · ${t.matter.title}`), h("span", { class: "tiny faint" }, ago(m.at))), h("span", { class: "small muted" }, `${m.author_name}: ${m.body.slice(0, 160)}${m.body.length > 160 ? "…" : ""}`)); })) : empty("No messages yet", "Client conversations appear here.")));
}, { role: "attorney", title: "Messages" });

route("documents", async () => {
  const docs = await api("/documents");
  return h("div", null, pageHead("Documents", "Documents clients shared with you through paid tickets. Access ends with the engagement's record permissions."),
    h("section", { class: "card" }, docs.length ? table([
      { label: "Document", render: (d) => h("div", null, h("div", { class: "t-title" }, d.title), h("div", { class: "tiny muted" }, d.filename)) },
      { label: "Type", render: (d) => h("span", { class: "pill plain" }, GLD.state.meta?.doc_kinds?.[d.doc_type] ?? human(d.doc_type)) },
      { label: "Added", render: (d) => day(d.created_at) },
    ], docs, (d) => GLD.openDocument(d.id), { rowLabel: (d) => `Open ${d.title}` }) : empty("No shared documents", "Documents appear when a client engages you.", null, { icon: "doc" })));
}, { role: "attorney", title: "Documents" });

route("earnings", async () => {
  const [o, tickets] = await Promise.all([api("/overview"), api("/tickets")]);
  const paid = tickets.filter((t) => t.payments.some((p) => p.status === "succeeded"));
  return h("div", null, pageHead("Earnings", `Your share is ${o.earnings.share_percent}% of the net fixed fee (before tax). Figures come from paid tickets only.`),
    h("div", { class: "grid g3", style: { marginBottom: "18px" } }, Object.entries(o.earnings.by_currency).map(([c, e]) => stat(`Your share (${c})`, money(e.payout_minor, c), `From ${e.tickets} paid ticket${e.tickets === 1 ? "" : "s"}, including any not started yet`))),
    h("section", { class: "card" }, paid.length ? table([
      { label: "Ticket", render: (t) => h("div", null, h("div", { class: "t-title" }, t.matter.title), h("div", { class: "tiny muted" }, t.ticket.number)) },
      { label: "Net fee", render: (t) => money(t.quote.escalation_quote.subtotal_minor, t.quote.currency) },
      { label: "Your share", render: (t) => money(Math.round((t.quote.escalation_quote.subtotal_minor * o.earnings.share_percent) / 100), t.quote.currency) },
      { label: "Paid", render: (t) => day(t.payments.find((p) => p.status === "succeeded").confirmed_at) },
      { label: "Status", render: (t) => statusPill(t.status) },
    ], paid, (t) => go(`#/tickets/${t.ticket.id}`), openTicket) : empty("No earnings yet", "Paid tickets assigned to you appear here.", null, { kind: "at", icon: "coins" }), h("div", { class: "card-body" }, h("p", { class: "tiny muted" }, "Payouts are calculated, not transferred: payments run in sandbox mode."))));
}, { role: "attorney", title: "Earnings" });

route("profile", async () => {
  const p = await api("/attorney/profile");
  if (!p) return empty("No attorney profile", "Ask Pynk Counsel operations to link your profile.", null, { icon: "user" });
  const avail = p.stats?.availability.status ?? "available";
  const seg = h("div", { class: "seg", role: "group", "aria-label": "Availability" }, ["available", "limited", "unavailable"].map((s) => {
    const b = h("button", { type: "button", "data-status": s, "aria-pressed": String(s === avail), onclick: () => busy(b, async () => { await api("/attorney/availability", { body: { status: s } }); $$("button", seg).forEach((x) => x.setAttribute("aria-pressed", String(x === b))); toast(`Availability set to ${s}.`); }) }, human(s));
    return b;
  }));
  return h("div", null, pageHead(p.name, p.headline, p.sample ? samplePill("Sample profile · demo data") : null),
    h("div", { class: "grid g2" },
      card("Verification", h("div", { class: "stack" }, h("div", { class: "row" }, statusPill(p.verification.status), p.verification.checked_at ? h("span", { class: "small muted" }, `Checked ${day(p.verification.checked_at)} by ${p.verification.checked_by}`) : null), p.verification.note ? h("p", { class: "small" }, p.verification.note) : null, h("p", { class: "small muted" }, "Only verified attorneys are matched to customers."))),
      card("Availability", h("div", { class: "stack" }, seg, h("p", { class: "small muted" }, `${p.stats?.availability.open_tickets ?? 0} of ${p.stats?.availability.max_open_tickets ?? 0} ticket slots in use. Unavailable attorneys are not matched.`))),
      card("Practice", h("dl", { class: "kv" }, h("dt", null, "Jurisdictions"), h("dd", null, p.countries.join(", ")), h("dt", null, "Practice areas"), h("dd", null, p.practice_areas.map((a) => human(a)).join(", ")), h("dt", null, "Languages"), h("dd", null, p.languages.join(", ")), h("dt", null, "Payout share"), h("dd", null, `${p.payout_share_percent}%`))),
      card("Credentials", h("ul", { class: "small", style: { margin: 0, paddingLeft: "18px", display: "grid", gap: "6px" } }, p.credentials.map((c) => h("li", null, `${c.detail} · ${c.jurisdiction} · ${c.year}`)))),
      p.sample ? card("Track record", h("p", { class: "small muted" }, "This is a sample profile for demonstration, so it has no ratings or ticket history.")) : card("Track record", h("dl", { class: "kv" }, h("dt", null, "Rating"), h("dd", null, p.stats?.rating ? `${p.stats.rating.toFixed(1)} from ${p.stats.rating_count} reviews` : "No ratings yet"), h("dt", null, "On time"), h("dd", null, `${Math.round((p.stats?.sla_history?.on_time_rate ?? 0) * 100)}% over ${p.stats?.sla_history?.tickets_completed ?? 0} tickets`), h("dt", null, "First response"), h("dd", null, `${p.stats?.sla_history?.avg_first_response_hours ?? 0}h on average`))),
      GLD.passwordCard()));
}, { role: "attorney", title: "Profile" });
