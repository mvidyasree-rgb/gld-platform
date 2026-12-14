// Customer (business) workspace: overview, AI workspace, matters, vault, attorney services,
// billing, settings. Also the shared ticket page used by every role.
"use strict";

GLD.navs.customer = [
  { href: "#/", label: "Overview", icon: "home" },
  { section: "AI Legal Engine" },
  { href: "#/ai", label: "AI Workspace", icon: "spark", layer: "ai" },
  { href: "#/matters", label: "My Matters", icon: "folder", layer: "ai" },
  { href: "#/vault", label: "Document Vault", icon: "doc", layer: "ai" },
  { section: "Attorney Services" },
  { href: "#/attorneys", label: "Attorney Services", icon: "scale", layer: "at" },
  { section: "Account" },
  { href: "#/billing", label: "Billing", icon: "card" },
  { href: "#/settings", label: "Settings", icon: "gear" },
];

// ---------------------------------------------------------------- overview
route("", async () => {
  const o = await api("/overview");
  const me = GLD.state.me;
  const first = me.user.name.split(" ")[0];
  return h("div", null,
    pageHead(`Good to see you, ${first}`, `${me.organisation?.name ?? ""} · ${me.subscription ? `${human(me.subscription.plan)} plan` : "No active plan"}`),
    h("section", { class: "card ai-card", style: { marginBottom: "18px" } },
      h("div", { class: "card-body", style: { display: "flex", gap: "18px", alignItems: "center", flexWrap: "wrap", padding: "22px" } },
        h("div", { style: { flex: "1 1 340px" } }, layerTag("ai"), h("h2", { style: { fontSize: "19px", margin: "10px 0 6px" } }, "What legal issue can we help with?"), h("p", { class: "muted" }, "Describe it in your own words, upload a letter or contract, or speak. You'll get a structured answer for your jurisdiction, and a fixed-fee attorney if you need one.")),
        h("div", { class: "row" }, h("a", { class: "btn ai lg", href: "#/ai" }, icon("spark"), "Start a legal matter"), h("a", { class: "btn lg", href: "#/vault" }, icon("upload"), "Upload to vault")))),
    h("div", { class: "grid g4", style: { marginBottom: "18px" } },
      stat("Open matters", o.counts.open_matters, `${o.counts.matters} in total`, { kind: "ai", icon: "folder" }),
      stat("Active attorney tickets", o.counts.active_tickets, "Fixed-fee engagements", { kind: "at", icon: "scale" }),
      stat("Waiting on you", o.counts.awaiting_you, "Payments and information requests", { kind: o.counts.awaiting_you ? "warn" : "", icon: "flag" }),
      stat("Documents in vault", o.counts.documents, "Encrypted and searchable", { icon: "doc" })),
    h("div", { class: "split" },
      card("Recent matters", o.matters.length ? table(
        [{ label: "Matter", render: (m) => h("div", null, h("div", { class: "t-title" }, m.title), h("div", { class: "tiny muted" }, `${m.number} · ${m.legal_area ?? "—"} · ${m.country ?? "—"}`)) },
         { label: "Status", render: (m) => statusPill(m.status) },
         { label: "Risk", render: (m) => riskPill(m.risk) },
         { label: "Updated", render: (m) => h("span", { class: "small muted nowrap" }, ago(m.updated_at)) }],
        o.matters, (m) => go(`#/ai/${m.id}`)) : empty("No matters yet", "Start your first legal matter to get an AI answer.", h("a", { class: "btn ai", href: "#/ai" }, "Start a legal matter"), { kind: "ai", icon: "spark" }), { flush: true, right: h("a", { class: "btn sm ghost", href: "#/matters" }, "View all") }),
      h("div", { class: "stack" },
        card("Attorney tickets", o.tickets.length ? h("div", { class: "stack" }, o.tickets.map((t) => h("a", { href: `#/tickets/${t.ticket.id}`, class: "row between", style: { textDecoration: "none", padding: "4px 0" } }, h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, t.matter.title), h("div", { class: "tiny muted" }, `${t.ticket.number} · ${t.attorney?.name ?? ""}`)), statusPill(t.status)))) : emptyInline("No attorney engagements yet. You can consult an attorney from any AI answer.", "at"), { kind: "at", tag: layerTag("at") }),
        card("Upcoming renewals & expiries", o.alerts.length ? h("div", { class: "stack" }, o.alerts.map((a) => h("div", { class: "row between" }, h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, a.title), h("div", { class: "tiny muted" }, `${a.label} · ${day(a.date)}`)), h("span", { class: `pill ${a.days <= 30 ? "warn" : "plain"}` }, `${a.days} days`)))) : emptyInline("Nothing due in the next 120 days. Dates are read from documents in your vault.")))));
}, { role: "customer", title: "Overview" });

// ---------------------------------------------------------------- AI workspace: start
route("ai", async () => {
  const demo = GLD.state.demo || (GLD.state.demo = await api("/demo"));
  let doc = null;
  let channel = "web";
  const text = h("textarea", { class: "textarea", id: "matter-text", placeholder: "For example: “We need to terminate an engineer in Bengaluru after a restructuring. What notice and severance do we owe?”", "aria-label": "Describe your legal issue" });
  const fileChip = h("div");
  const err = h("div");
  const fileInput = h("input", { type: "file", id: "doc-file", class: "sr-only", accept: GLD.UPLOAD_ACCEPT, onchange: () => fileInput.files[0] && takeFile(fileInput.files[0]) });
  const setDoc = (d) => {
    doc = d;
    clear(fileChip);
    if (d) fileChip.append(h("div", { class: "file-chip" }, icon("doc"), h("span", null, d.filename), h("span", { class: "faint" }, `${Math.round(d.text.length / 100) / 10} KB`), h("button", { class: "btn ghost sm", "aria-label": "Remove document", onclick: () => setDoc(null) }, icon("x"))));
  };
  async function takeFile(f) {
    clear(err);
    try { const t = await readTextFile(f); setDoc({ title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "), filename: f.name, text: t, mime_type: f.type || "text/plain" }); channel = "upload"; }
    catch (e) { err.append(errorBox(e)); }
  }
  const drop = h("div", { class: "drop", ondragover: (e) => { e.preventDefault(); drop.classList.add("over"); }, ondragleave: () => drop.classList.remove("over"), ondrop: (e) => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) takeFile(e.dataTransfer.files[0]); } },
    icon("upload"), h("div", null, h("div", { class: "small", style: { fontWeight: 600, color: "var(--tx)" } }, "Drop a letter, notice or contract"), h("div", { class: "tiny" }, "PDF, Word (.docx) or text files, up to 10 MB. The text is encrypted and stored in your vault.")),
    h("button", { class: "btn sm", style: { marginLeft: "auto" }, onclick: () => fileInput.click() }, "Choose file"));

  // Voice: the browser's speech recognition, where available. Audio is not uploaded.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  const voiceBtn = h("button", { class: "btn", id: "voice-btn", type: "button", title: SR ? "Dictate with your microphone" : "Speech recognition isn't available in this browser", "aria-disabled": SR ? null : "true", onclick: () => {
    if (!SR) return toast("Speech recognition isn't available in this browser. Try Chrome or Edge, or type instead.");
    if (rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = "en-IN"; rec.interimResults = true; rec.continuous = true;
    const base = text.value ? text.value + " " : "";
    rec.onresult = (e) => { text.value = base + [...e.results].map((r) => r[0].transcript).join(" "); };
    rec.onend = () => { rec = null; voiceBtn.replaceChildren(icon("mic"), "Speak"); channel = "voice"; };
    rec.onerror = (e) => toast(`Voice input stopped: ${e.error}`, "error");
    rec.start();
    voiceBtn.replaceChildren(h("span", { class: "spinner" }), "Listening… tap to stop");
  } }, icon("mic"), "Speak");

  const submit = h("button", { class: "btn ai lg", id: "start-matter", onclick: () => busy(submit, async () => {
    clear(err);
    try {
      const m = await api("/matters", { body: { description: text.value.trim(), channel, ...(doc ? { document: doc } : {}) } });
      go(`#/ai/${m.id}`);
    } catch (e) { err.append(errorBox(e)); }
  }) }, "Continue", icon("arrow"));

  const kind = h("div", { class: "seg", role: "group", "aria-label": "Customer type" },
    h("button", { "aria-pressed": "true", class: "kind", "data-kind": "business" }, "Business"),
    h("button", { "aria-pressed": "false", "aria-disabled": "true", class: "kind", "data-kind": "contractor", title: "Coming soon", onclick: () => toast("Contractor & freelancer workspaces are coming soon.") }, "Contractor / Freelancer ", h("span", { class: "pill plain tiny" }, "Coming soon")));

  return h("div", null,
    steps("describe"),
    pageHead("Start a legal matter", "Describe the issue, upload a document or speak. GLD extracts the facts, asks only what it needs, then researches and answers.", kind),
    h("div", { class: "split" },
      h("section", { class: "card ai-card" },
        h("div", { class: "composer" },
          h("label", { class: "label", for: "matter-text", style: { display: "block", marginBottom: "8px" } }, "What's happening?"),
          text, drop, fileInput, fileChip,
          h("div", { class: "capture" }, voiceBtn,
            demo.enabled ? h("button", { class: "btn ghost", id: "sample-upload", onclick: () => { setDoc({ title: "Termination letter - Rohan Mehta", filename: "termination-letter-rohan-mehta.txt", text: demo.samples.termination_letter, mime_type: "text/plain" }); channel = "upload"; } }, icon("doc"), "Use sample termination letter") : null,
            demo.enabled ? h("button", { class: "btn ghost", id: "sample-voice", onclick: () => { text.value = demo.samples.voice_note; channel = "voice"; } }, icon("mic"), "Use sample voice note") : null,
            h("div", { style: { flex: 1 } }), submit),
          err)),
      h("div", { class: "stack" },
        card("How it works", h("ol", { style: { margin: 0, paddingLeft: "18px", display: "grid", gap: "8px" } },
          h("li", null, h("b", null, "Describe, upload or speak. "), h("span", { class: "muted" }, "We extract parties, dates, amounts and deadlines.")),
          h("li", null, h("b", null, "Answer a few questions. "), h("span", { class: "muted" }, "Only what's missing. Edit anything we got wrong.")),
          h("li", null, h("b", null, "Get your AI answer. "), h("span", { class: "muted" }, "Applicable law, findings, risk, confidence and next steps.")),
          h("li", null, h("b", null, "Consult an attorney if you need to. "), h("span", { class: "muted" }, "Three verified matches and a fixed fee before you pay."))), { tag: layerTag("ai") }),
        h("div", { class: "notice" }, icon("lock"), h("span", { class: "small" }, "Documents are encrypted at rest and visible only to your organisation, and to an attorney you engage.")))));
}, { role: "customer", title: "AI Workspace" });

function steps(now) {
  const order = ["describe", "clarify", "analyse", "answer", "attorney"];
  const labels = { describe: "Describe", clarify: "Clarify", analyse: "Analyse", answer: "AI answer", attorney: "Attorney" };
  const i = order.indexOf(now);
  return h("div", { class: "steps", "aria-label": "Progress" }, order.map((s, k) => [
    k ? h("span", { class: "step-sep" }) : null,
    h("span", { class: `step ${k < i ? "done" : k === i ? "now" : ""} ${s === "attorney" ? "at-step" : ""}`, "aria-current": k === i ? "step" : null }, h("span", { class: "n" }, k < i ? "✓" : String(k + 1)), h("span", { class: "lbl" }, labels[s])),
  ]));
}

// ---------------------------------------------------------------- AI workspace: a matter
route("ai/:id", async ({ id }) => {
  const data = await api(`/matters/${id}`);
  return matterView(data);
}, { role: "customer", title: "AI Workspace" });

function matterView(data) {
  const m = data.matter;
  const stage = m.ticket_id || data.pending ? "attorney" : m.answer ? "answer" : m.status === "processing" ? "analyse" : m.chat.length > 2 || m.triage?.missing_info.length ? "clarify" : "clarify";
  const head = pageHead(m.title, null, h("div", { class: "row" }, statusPill(m.status), m.answer ? riskPill(m.answer.risk.level) : null, h("span", { class: "pill plain mono" }, m.number)));
  if (!m.answer) return h("div", null, steps(stage), head, intakeView(data));
  return h("div", null, steps(stage), head, answerView(data));
}

function intakeView(data) {
  const m = data.matter;
  const t = m.triage;
  const chatBox = h("div", { class: "chat", id: "chat" });
  for (const c of m.chat) chatBox.append(h("div", { class: `msg ${c.role}` }, h("div", { class: `avatar ${c.role === "assistant" ? "ai" : ""}` }, c.role === "assistant" ? "AI" : initials(GLD.state.me.user.name)), h("div", null, h("div", { class: "bubble" }, c.text), h("div", { class: "meta" }, c.role === "assistant" ? "GLD AI intake" : "You", " · ", when(c.at)))));
  const next = t?.missing_info?.[0];
  const reload = async () => clear($("#page")).append(matterView(await api(`/matters/${m.id}`)));
  const sendAnswer = async (btn, qid, value) => busy(btn, async () => { await api(`/matters/${m.id}/answers`, { body: { answers: { [qid]: value } } }); await reload(); });
  if (next) {
    const other = h("input", { class: "input", placeholder: "Or type your answer", "aria-label": next.question });
    const otherBtn = h("button", { class: "btn ai sm", onclick: () => other.value.trim() && sendAnswer(otherBtn, next.id, other.value.trim()) }, "Send");
    chatBox.append(h("div", { class: "followup", id: "followup" },
      h("div", { class: "q" }, next.question),
      h("div", { class: "why" }, "Why I'm asking: ", next.why),
      next.options ? h("div", { class: "chips" }, next.options.map((o) => { const b = h("button", { class: "chip", onclick: () => sendAnswer(b, next.id, o) }, o); return b; })) : null,
      h("div", { class: "row" }, h("div", { style: { flex: 1 } }, other), otherBtn,
        next.required ? null : (() => { const s = h("button", { class: "btn ghost sm", onclick: () => sendAnswer(s, next.id, "Not provided") }, "Skip"); return s; })())));
  }
  const free = h("input", { class: "input", placeholder: next ? "Add anything else relevant…" : "Add more detail, or confirm to continue", "aria-label": "Add detail" });
  const freeBtn = h("button", { class: "btn ai-soft", "aria-label": "Send", onclick: () => free.value.trim() && busy(freeBtn, async () => { await api(`/matters/${m.id}/answers`, { body: { answers: { additional_detail: free.value.trim() } } }); await reload(); }) }, icon("send"));
  const addDoc = h("input", { type: "file", class: "sr-only", accept: GLD.UPLOAD_ACCEPT, onchange: async () => {
    try { const f = addDoc.files[0]; const text = await readTextFile(f); await api(`/matters/${m.id}/documents`, { body: { title: f.name.replace(/\.[^.]+$/, ""), filename: f.name, text } }); await reload(); }
    catch (e) { toast(e.message, "error"); }
  } });

  const openReq = (t?.missing_info ?? []).filter((q) => q.required).length;
  const confirm = h("button", { class: "btn ai lg", id: "confirm-analyse", style: { width: "100%" }, onclick: () => busy(confirm, async () => { await api(`/matters/${m.id}/analyse`, { body: {} }); await reload(); }), disabled: !t?.country }, icon("spark"), "Confirm & run analysis");

  return h("div", { class: "split" },
    h("section", { class: "card ai-card" },
      h("div", { class: "card-head" }, layerTag("ai"), h("h2", null, "Intake"), h("span", { class: "sub" }, t?.provenance?.label ?? "")),
      chatBox,
      h("div", { class: "chat-input" }, h("button", { class: "btn ghost icon-btn", title: "Add a document", "aria-label": "Add a document", onclick: () => addDoc.click() }, icon("upload")), addDoc, h("div", { style: { flex: 1 } }, free), freeBtn)),
    h("div", { class: "stack" },
      factsCard(m),
      h("div", { class: "card card-pad stack" },
        openReq ? h("div", { class: "notice warn small" }, `${openReq} key question${openReq === 1 ? "" : "s"} open. You can still continue, but confidence will be lower.`) : h("div", { class: "notice ai small" }, icon("check"), "Everything needed is in. Check the details above, then confirm."),
        !t?.country ? h("div", { class: "small muted" }, "Tell us the country first.") : null,
        confirm,
        h("p", { class: "tiny muted" }, "Runs jurisdiction research, contract review (for contracts) and writes your AI answer. Included in your subscription."))));
}

function factsCard(m) {
  const t = m.triage;
  if (!t) return card("Matter details", loading(3));
  const facts = h("div", { class: "facts", id: "facts" });
  for (const f of t.facts) {
    const row = h("div", { class: "fact" },
      h("div", { class: "k" }, f.label),
      h("div", null, h("div", { class: "v" }, f.value), h("div", { class: "src" }, { document: "From document", description: "From description", answer: "Your answer", customer: "Edited by you" }[f.source])),
      m.confirmed_at ? h("span") : h("button", { class: "btn ghost sm edit", "aria-label": `Edit ${f.label}`, onclick: () => editFact(m, f) }, icon("pencil")));
    facts.append(row);
  }
  return h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", null, "Matter details"), h("div", { class: "right" }, h("span", { class: "tiny muted" }, "Auto-filled · editable"))),
    h("div", { class: "card-body stack" },
      h("div", { class: "row" }, h("span", { class: "pill ai" }, t.legal_area_label), t.country ? h("span", { class: "pill plain" }, t.country) : h("span", { class: "pill warn" }, "Country needed"), h("span", { class: `pill ${t.urgency === "urgent" ? "risk" : t.urgency === "high" ? "warn" : "plain"}` }, `${human(t.urgency)} urgency`), riskPill(t.risk_level)),
      t.flags.length ? h("div", { class: "stack", style: { gap: "4px" } }, t.flags.map((f) => h("div", { class: "small row", style: { color: "var(--warn)" } }, icon("flag"), f))) : null,
      facts.childNodes.length ? facts : emptyInline("No facts extracted yet."),
      m.confirmed_at ? null : h("button", { class: "btn sm ghost", onclick: () => editFact(m, { key: "", label: "", value: "" }) }, icon("plus"), "Add or correct a fact")));
}

function editFact(m, f) {
  const known = [["country", "Country"], ["deadline", "Deadline"], ["tenure", "Employee tenure"], ["notice_given", "Notice period"], ["severance", "Severance"], ["document_type", "Document"]];
  const key = h("select", { class: "select" }, known.map(([k, l]) => h("option", { value: k, selected: k === f.key }, l)), f.key && !known.some(([k]) => k === f.key) ? h("option", { value: f.key, selected: true }, f.label) : null);
  const text = h("input", { class: "input", value: f.value || "", "aria-label": "Value" });
  // A country must be one GLD covers, so it's picked from the list rather than typed.
  const countrySel = h("select", { class: "select", "aria-label": "Country" }, h("option", { value: "" }, "Choose…"), GLD.COUNTRIES.map((c) => h("option", { value: c, selected: c === f.value }, c)));
  const val = { get value() { return key.value === "country" ? countrySel.value : text.value; } };
  const swap = () => { const isCountry = key.value === "country"; text.hidden = isCountry; countrySel.hidden = !isCountry; };
  key.addEventListener("change", swap);
  const save = h("button", { class: "btn ai" }, "Save");
  const dlg = modal("Correct a fact", h("div", { class: "stack" }, h("label", { class: "field" }, h("span", null, "Fact"), key), h("label", { class: "field" }, h("span", null, "Value"), text, countrySel), h("p", { class: "help" }, "The analysis is re-run with your correction. Leave the value empty to remove your override.")), [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), save]);
  save.onclick = () => busy(save, async () => { if (!val.value.trim()) { toast("Enter a value first.", "error"); return; } await api(`/matters/${m.id}/facts`, { body: { facts: { [key.value]: val.value.trim() } } }); dlg.close(); GLD.renderRoute(); });
  swap();
}

// ---------------------------------------------------------------- AI answer (11 sections)
function meter(label, level, score, kind) {
  const color = kind === "risk" ? { low: "var(--ok)", medium: "var(--warn)", high: "var(--risk)", critical: "var(--crit)" }[level] : "var(--ai)";
  return h("div", { class: "meter", "aria-label": `${label}: ${level}` }, h("div", { class: "lbl" }, label), h("div", { class: "val", style: { color } }, level), h("div", { class: "bar" }, h("i", { style: { width: `${score}%`, background: color } })), h("div", { class: "tiny muted" }, `${score}/100`));
}
function withCites(text) {
  const parts = String(text).split(/(\[\d+\])/g);
  return parts.map((p) => (/^\[\d+\]$/.test(p) ? h("span", { class: "cite" }, p.slice(1, -1)) : p));
}

function answerView(data) {
  const m = data.matter;
  const a = m.answer;
  const sec = (n, title, body) => h("div", { class: "section" }, h("h3", null, h("span", { class: "num" }, String(n)), title), body);
  const prov = a.provenance;
  const research = a.research;
  const answerCard = h("section", { class: "card ai-card", id: "ai-answer" },
    h("div", { class: "card-head" }, layerTag("ai"), h("h2", null, "AI legal answer"),
      h("div", { class: "right" }, h("span", { class: `prov ${prov.engine === "claude" || prov.engine === "gemini" ? "real" : ""}`, title: "Who wrote the summary" }, prov.label), research ? h("span", { class: "prov", title: "Research provenance" }, research.provenance.label) : null)),
    h("div", { class: "card-body" }, h("div", { class: "answer-head" }, h("div", { style: { flex: "1 1 360px" } }, h("h3", { style: { marginBottom: "8px", display: "flex", gap: "10px", alignItems: "center" } }, h("span", { class: "num", style: { width: "22px", height: "22px", borderRadius: "6px", background: "var(--ai-50)", color: "var(--ai-700)", display: "grid", placeItems: "center", fontSize: "11.5px", fontWeight: 700 } }, "1"), "Executive summary"), h("p", { style: { fontSize: "15px", lineHeight: 1.6 } }, withCites(a.executive_summary))), h("div", { class: "row", style: { alignItems: "stretch" } }, meter("Risk", a.risk.level, a.risk.score, "risk"), meter("Confidence", a.confidence.level, a.confidence.score, "conf")))),
    sec(2, "Matter overview", h("dl", { class: "kv" }, a.matter_overview.map((o) => [h("dt", null, o.label), h("dd", null, human(o.value))]))),
    sec(3, "Important facts identified", a.important_facts.length ? h("ul", null, a.important_facts.map((f) => h("li", null, f))) : GLD.emptyInline("No specific facts were extracted.")),
    sec(4, "Applicable laws and regulations", a.applicable_laws.length ? h("div", null, a.applicable_laws.map((l) => h("div", { class: "law" }, h("span", { class: "cite" }, String(l.n)), h("div", null, h("div", { style: { fontWeight: 600 } }, l.citation), h("div", { class: "small muted" }, `${l.title} · ${human(l.source_type)} · ${l.jurisdiction}`), l.url ? h("a", { class: "tiny", href: l.url, target: "_blank", rel: "noopener noreferrer" }, "Official source") : h("span", { class: "tiny faint" }, "No link available")), h("div", { class: "tiny muted nowrap" }, human(l.status), l.last_verified_on ? ` · ${a.research?.provenance.engine === "sample-data" ? "library date" : "retrieved"} ${l.last_verified_on}` : "")))) : emptyInline("No sources were found for this jurisdiction and area. We don't generate citations we can't source.")),
    sec(5, "Legal findings", a.legal_findings.length ? a.legal_findings.map((f) => h("div", null, h("div", { class: "small muted", style: { marginBottom: "6px" } }, f.jurisdiction), h("ul", null, f.points.map((p) => h("li", null, p.text, p.citations.map((n) => h("span", { class: "cite" }, String(n)))))))) : h("p", { class: "muted" }, research?.interpretation || "No findings: research was unavailable for this matter.")),
    sec(6, "Risk assessment", h("div", { class: "stack" }, h("div", { class: "row" }, riskPill(a.risk.level), h("span", { class: "small muted" }, "How serious the matter is, independent of how sure the analysis is.")), h("ul", null, a.risk.reasons.map((r) => h("li", null, r))), research?.changing_law?.length ? h("div", { class: "notice warn small" }, icon("clock"), h("div", null, h("b", null, "Changing law. "), research.changing_law.map((c) => c.message).join(" "))) : null)),
    sec(7, "Confidence", h("div", { class: "stack" }, h("div", { class: "row" }, confPill(a.confidence.level), h("span", { class: "small muted" }, "How well supported the analysis is by sources and facts.")), h("ul", null, a.confidence.reasons.map((r) => h("li", null, r))))),
    sec(8, "Recommended next steps", h("ol", { style: { margin: 0, paddingLeft: "18px", display: "grid", gap: "6px" } }, a.next_steps.map((s) => h("li", null, withCites(s))))),
    sec(9, "Supporting documents", a.supporting_documents.length ? h("div", { class: "row" }, a.supporting_documents.map((d) => h("button", { class: "file-chip", onclick: () => openDocument(d.id) }, icon("doc"), d.title))) : emptyInline("No documents were provided."),
      a.contract_review ? h("div", { class: "notice", style: { marginTop: "10px" } }, icon("doc"), h("div", null, h("b", null, `Contract review: ${human(a.contract_review.recommendation)}. `), a.contract_review.summary)) : null),
    sec(10, "Limitations", h("ul", null, a.limitations.map((l) => h("li", null, l)))),
    sec(11, "Disclaimer", h("p", { class: "small muted" }, a.disclaimer)));

  return h("div", { class: "stack", style: { gap: "18px" } }, answerCard, decision(data));
}

function decision(data) {
  const m = data.matter;
  const a = m.answer;
  if (data.ticket) {
    const t = data.ticket;
    return h("section", { class: "card at-card" }, h("div", { class: "card-body row between" }, h("div", null, layerTag("at"), h("h2", { style: { margin: "8px 0 4px" } }, `Attorney ticket ${t.ticket.number}`), h("p", { class: "muted small" }, `${t.attorney?.name ?? ""} · `, statusPill(t.status))), h("a", { class: "btn at", href: `#/tickets/${t.ticket.id}` }, "Open ticket", icon("arrow"))));
  }
  if (data.pending) {
    const p = data.pending;
    return h("section", { class: "card at-card" }, h("div", { class: "card-body row between" }, h("div", null, layerTag("at"), h("h2", { style: { margin: "8px 0 4px" } }, "Complete payment to activate your attorney ticket"), h("p", { class: "muted small" }, `${p.attorney} · ${money(p.quote.total_minor, p.quote.currency)} incl. tax · ${p.quote.sla_hours}h SLA`)), h("button", { class: "btn at", onclick: () => payDialog(p.ticket, p.quote) }, "Complete payment")));
  }
  const fee = a.consult_fee;
  const host = h("div", { id: "attorney-flow" });
  const saveBtn = h("button", { class: "btn ai", id: "continue-ai", disabled: m.saved, onclick: () => busy(saveBtn, async () => { await api(`/matters/${m.id}/save`, { body: {} }); toast("Saved to My Matters and your legal record."); GLD.renderRoute(); }) }, m.saved ? [icon("check"), "Saved"] : "Continue with AI");
  const consultBtn = h("button", { class: "btn at", id: "consult-attorney", onclick: () => busy(consultBtn, () => attorneyFlow(m, host)) }, "Consult an Attorney", icon("arrow"));
  return h("div", { class: "stack", style: { gap: "18px" } },
    h("div", { class: "decision" },
      h("div", { class: "opt ai" }, layerTag("ai"), h("h2", null, "Continue with AI"), h("p", { class: "small muted" }, "Save this answer to your legal record and act on the next steps yourself. Included in your subscription."), h("div", null, saveBtn)),
      h("div", { class: "opt at" }, layerTag("at"), h("h2", null, "Consult an Attorney"), a.attorney_recommended ? h("p", { class: "small", style: { color: "var(--at-700)" } }, "Recommended: ", a.attorney_reasons.join(" ")) : h("p", { class: "small muted" }, "Get a verified attorney's written opinion on this matter."),
        fee ? h("div", null, h("div", { class: "fee" }, money(fee.total_minor, fee.currency)), h("div", { class: "tiny muted" }, `Fixed fee incl. tax · ${fee.sla_hours}h turnaround · shown before you pay`)) : h("div", { class: "small muted" }, "Fee confirmed in the quote before payment."),
        h("div", null, consultBtn))),
    host);
}

async function attorneyFlow(m, host) {
  const r = await api(`/matters/${m.id}/attorneys`);
  clear(host);
  if (!r.recommendations.length) {
    host.append(card("No verified attorney available", h("p", { class: "muted" }, "We don't have a verified attorney for this jurisdiction and practice area yet. GLD operations has been notified through the audit log; you can still save the AI answer."), { kind: "at" }));
    return;
  }
  const quoteHost = h("div");
  let chosen = null;
  const cards = r.recommendations.map((a) => {
    const sel = h("button", { class: "btn at-soft sm", onclick: () => busy(sel, async () => {
      chosen?.classList.remove("selected");
      chosen = el; el.classList.add("selected");
      const q = await api(`/matters/${m.id}/quote`, { body: { attorney_id: a.attorney_id } });
      clear(quoteHost).append(quoteCard(q, a));
      quoteHost.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }) }, "Select & get quote");
    const el = h("div", { class: "lawyer", "data-attorney": a.attorney_id },
      h("div", { class: "row" }, h("div", { class: "avatar at" }, initials(a.name)), h("div", null, h("div", { class: "name" }, a.name), h("div", { class: "tiny muted" }, a.headline)), h("span", { class: "score" }, `${a.score}% match`)),
      h("div", { class: "row" }, a.practice_areas.map((p) => h("span", { class: "pill at" }, p)), a.sample ? samplePill("Sample profile") : null),
      h("div", { class: "small muted" }, a.credentials.map((c) => `${c.detail} (${c.year})`).join(" · ")),
      h("div", { class: "row small" }, a.rating ? h("span", null, `★ ${a.rating.toFixed(1)} (${a.rating_count})`) : h("span", { class: "muted" }, "No ratings yet"), h("span", { class: "muted" }, `· ${Math.round(a.on_time_rate * 100)}% on time`), h("span", { class: "muted" }, `· ${a.languages.join(", ")}`)),
      h("ul", { class: "small muted", style: { margin: 0, paddingLeft: "18px" } }, a.reasons.map((x) => h("li", null, x))),
      h("div", null, sel));
    return el;
  });
  host.append(card("Your top attorney matches", h("div", { class: "stack" }, h("div", { class: "grid g3" }, cards), quoteHost), { kind: "at", tag: layerTag("at"), sub: "Verified for this jurisdiction and practice area" }));
}

function quoteCard(q, a) {
  const eq = q.escalation_quote;
  const accept = h("button", { class: "btn at lg", id: "accept-quote", onclick: () => busy(accept, async () => { const r = await api(`/quotes/${q.id}/accept`, { body: {} }); payDialog(r.ticket, q); }) }, "Accept & continue to payment");
  return h("div", { class: "quote", id: "quote" },
    h("div", { class: "qhead" }, h("div", null, h("div", { class: "small muted" }, "Fixed-fee quotation"), h("div", { style: { fontWeight: 650 } }, `${a.name} · ${human(eq.matter_type)} · ${human(q.complexity)}`)), h("div", { class: "fee", style: { marginLeft: "auto" } }, money(q.total_minor, q.currency))),
    h("div", { class: "qbody" },
      h("div", null, h("div", { class: "label" }, "Scope"), h("p", { class: "small" }, q.scope)),
      h("div", null, eq.line_items.map((l) => h("div", { class: "line-item" }, h("span", null, human(l.label)), h("span", null, money(l.amount_minor, q.currency)))),
        eq.tax_minor ? h("div", { class: "line-item" }, h("span", null, `Tax (${eq.tax_rate_percent}%)`), h("span", null, money(eq.tax_minor, q.currency))) : null,
        h("div", { class: "line-item total" }, h("span", null, "Total"), h("span", null, money(q.total_minor, q.currency)))),
      h("div", { class: "row small muted" }, icon("clock"), `Written opinion within ${q.sla_hours} hours of payment · quote valid until ${day(q.valid_until)}`),
      h("div", { class: "notice small" }, icon("lock"), "Your ticket becomes active only after payment succeeds. The attorney sees your matter only then."),
      h("div", null, accept)));
}

function payDialog(ticket, quote) {
  const err = h("div");
  const pay = h("button", { class: "btn at", id: "pay-now" }, `Pay ${money(quote.total_minor, quote.currency)}`);
  const decline = h("button", { class: "btn ghost", id: "pay-decline" }, "Simulate a declined payment");
  const dlg = modal("Payment", h("div", { class: "stack" },
    h("div", { class: "notice warn small" }, icon("card"), h("div", null, h("b", null, "Sandbox payment. "), "No real money moves and no card details are collected. A live provider would open its own secure checkout here.")),
    h("div", { class: "line-item total", style: { borderTop: 0 } }, h("span", null, `${ticket.number}`), h("span", null, money(quote.total_minor, quote.currency))),
    err), [decline, pay]);
  const run = (btn, scenario) => busy(btn, async () => {
    clear(err);
    const r = await api(`/tickets/${ticket.id}/pay`, { body: { scenario } });
    if (r.payment.status === "succeeded") { dlg.close(); toast("Payment received. Your attorney ticket is active."); await GLD.refreshMe(); go(`#/tickets/${ticket.id}`); }
    else err.append(errorBox(new Error(`${r.payment.failure_reason} Your ticket stays pending until payment succeeds; you can try again.`)));
  });
  pay.onclick = () => run(pay, "succeed");
  decline.onclick = () => run(decline, "decline");
}

// ---------------------------------------------------------------- my matters
route("matters", async () => {
  const rows = await api("/matters");
  const q = h("input", { class: "input", placeholder: "Filter matters", style: { maxWidth: "260px" }, "aria-label": "Filter matters" });
  const host = h("div");
  const draw = () => {
    const f = q.value.toLowerCase();
    const list = rows.filter((m) => !f || `${m.title} ${m.number} ${m.legal_area} ${m.country}`.toLowerCase().includes(f));
    clear(host).append(list.length ? table([
      { label: "Matter", render: (m) => h("div", null, h("div", { class: "t-title" }, m.title), h("div", { class: "tiny muted" }, `${m.number} · via ${m.channel}`)) },
      { label: "Area", render: (m) => m.legal_area ? h("span", { class: "pill ai" }, m.legal_area) : "—" },
      { label: "Jurisdiction", render: (m) => m.country ?? "—" },
      { label: "Status", render: (m) => statusPill(m.status) },
      { label: "Risk", render: (m) => riskPill(m.risk) },
      { label: "Updated", render: (m) => h("span", { class: "small muted nowrap" }, ago(m.updated_at)) },
    ], list, (m) => go(`#/ai/${m.id}`)) : empty(rows.length ? "No matching matters" : "No matters yet", rows.length ? "Try a different filter." : "Start a legal matter to see it here.", rows.length ? null : h("a", { class: "btn ai", href: "#/ai" }, "Start a legal matter")));
  };
  q.oninput = draw;
  draw();
  return h("div", null, pageHead("My Matters", "Every matter, its AI answer and any attorney ticket, linked by matter ID.", h("a", { class: "btn ai", href: "#/ai" }, icon("plus"), "New matter")), h("section", { class: "card" }, h("div", { class: "card-head" }, q, h("span", { class: "sub" }, `${rows.length} matter${rows.length === 1 ? "" : "s"}`)), host));
}, { role: "customer", title: "My Matters" });

// ---------------------------------------------------------------- vault
async function openDocument(id) {
  const d = await api(`/documents/${id}`);
  const doc = d.document;
  const t = doc.terms;
  const link = h("button", { class: "btn sm" }, icon("link"), "Download (signed link)");
  link.onclick = () => busy(link, async () => { const r = await api(`/documents/${id}/link`, { body: {} }); const a = h("a", { href: r.url, download: doc.filename }); document.body.append(a); a.click(); a.remove(); toast(`Signed link valid until ${when(r.expires_at)}.`); });
  modal(doc.title, h("div", { class: "stack" },
    h("div", { class: "row" }, h("span", { class: "pill plain" }, GLD.state.meta?.doc_kinds?.[doc.doc_type] ?? human(doc.doc_type)), doc.sample ? samplePill() : null, h("span", { class: "tiny muted" }, `${doc.filename} · ${Math.max(1, Math.round(doc.size_bytes / 1024))} KB · uploaded ${day(doc.created_at)} · AES-256 encrypted`)),
    Object.values(t).some((v) => v && (!Array.isArray(v) || v.length)) ? h("dl", { class: "kv" },
      t.governing_law ? [h("dt", null, "Governing law"), h("dd", null, t.governing_law)] : null,
      t.renewal_date ? [h("dt", null, "Renewal"), h("dd", null, day(t.renewal_date), t.auto_renewal ? " (automatic)" : "")] : null,
      t.expiry_date ? [h("dt", null, "Expiry"), h("dd", null, day(t.expiry_date))] : null,
      t.notice_period ? [h("dt", null, "Notice"), h("dd", null, t.notice_period)] : null,
      t.liability_cap ? [h("dt", null, "Liability cap"), h("dd", null, t.liability_cap)] : null,
      t.parties.length ? [h("dt", null, "Parties"), h("dd", null, t.parties.join(", "))] : null) : null,
    h("div", { class: "pre" }, d.text)), link, true);
}

route("vault", async () => {
  const [docs, alerts, records] = await Promise.all([api("/documents"), api("/documents/alerts"), api("/records")]);
  const q = h("input", { class: "input", placeholder: "Search documents (full text)", style: { maxWidth: "320px" }, "aria-label": "Search documents" });
  const listHost = h("div");
  const file = h("input", { type: "file", class: "sr-only", id: "vault-file", accept: GLD.UPLOAD_ACCEPT, onchange: async () => {
    try { const f = file.files[0]; const text = await readTextFile(f); await api("/documents", { body: { title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "), filename: f.name, text, mime_type: f.type || "text/plain" } }); toast("Uploaded and encrypted."); GLD.renderRoute(); }
    catch (e) { toast(e.message, "error"); }
  } });
  const draw = (rows) => clear(listHost).append(rows.length ? table([
    { label: "Document", render: (d) => h("div", null, h("div", { class: "t-title" }, d.title), h("div", { class: "tiny muted" }, d.filename)) },
    { label: "Type", render: (d) => h("span", { class: "pill plain" }, GLD.state.meta?.doc_kinds?.[d.doc_type] ?? human(d.doc_type)) },
    { label: "Key terms", render: (d) => h("span", { class: "small muted" }, [d.terms.governing_law && `Law: ${d.terms.governing_law}`, d.terms.renewal_date && `Renews ${day(d.terms.renewal_date)}`, d.terms.liability_cap && "Liability cap"].filter(Boolean).join(" · ") || "—") },
    { label: "Shared", render: (d) => d.shared_with_attorneys.length ? h("span", { class: "pill at" }, `${d.shared_with_attorneys.length} attorney`) : h("span", { class: "tiny muted" }, "Organisation only") },
    { label: "Added", render: (d) => h("span", { class: "small muted nowrap" }, day(d.created_at)) },
  ], rows, (d) => openDocument(d.id)) : empty("No documents found", "Upload contracts, letters and policies to search them and track renewals.", null, { icon: "doc" }));
  let timer;
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(async () => draw(await api(`/documents${q.value.trim() ? `?q=${encodeURIComponent(q.value.trim())}` : ""}`)), 220); };
  draw(docs);
  return h("div", null,
    pageHead("Document Vault", "Your organisation's legal record: encrypted documents, extracted terms, renewal alerts and attorney opinions.", [file, h("button", { class: "btn ai", onclick: () => file.click() }, icon("upload"), "Upload document")]),
    h("div", { class: "split" },
      h("section", { class: "card" }, h("div", { class: "card-head" }, q, h("span", { class: "sub" }, `${docs.length} document${docs.length === 1 ? "" : "s"}`)), listHost),
      h("div", { class: "stack" },
        card("Renewal & expiry alerts", alerts.length ? h("div", { class: "stack" }, alerts.map((a) => h("div", { class: "row between" }, h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, a.title), h("div", { class: "tiny muted" }, `${a.label} · ${day(a.date)}`)), h("span", { class: `pill ${a.days <= 30 ? "warn" : "plain"}` }, `${a.days} d`)))) : emptyInline("No renewals or expiries in the next 120 days.")),
        card("Legal record: opinions & advice", records.length ? h("div", { class: "stack" }, records.map((r) => h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, r.title), h("div", { class: "tiny muted" }, `${human(r.source_type)}${r.advised_by ? ` · ${r.advised_by}` : ""} · ${day(r.created_at)}`), r.summary ? h("p", { class: "small", style: { marginTop: "4px" } }, r.summary) : null))) : emptyInline("Final attorney opinions are saved here automatically.", "at"), { kind: "at" }))));
}, { role: "customer", title: "Document Vault" });

// ---------------------------------------------------------------- attorney services (customer)
route("attorneys", async () => {
  const tickets = await api("/tickets");
  return h("div", null,
    pageHead("Attorney Services", "Fixed-fee engagements with verified attorneys. Every message, document and opinion stays in the ticket."),
    h("div", { class: "notice at", style: { marginBottom: "16px" } }, icon("scale"), h("span", { class: "small" }, "To engage an attorney, open a matter's AI answer and choose “Consult an Attorney”. You'll see three verified matches and the fixed fee before paying.")),
    h("section", { class: "card at-card" }, h("div", { class: "card-head" }, layerTag("at"), h("h2", null, "Your tickets")),
      tickets.length ? table([
        { label: "Ticket", render: (t) => h("div", null, h("div", { class: "t-title" }, t.matter.title), h("div", { class: "tiny muted" }, `${t.ticket.number} · matter ${t.matter.number}`)) },
        { label: "Attorney", render: (t) => t.attorney ? h("div", { class: "row" }, h("span", null, t.attorney.name), t.attorney.sample ? samplePill() : null) : "—" },
        { label: "Fee", render: (t) => t.quote ? money(t.quote.total_minor, t.quote.currency) : "—" },
        { label: "Status", render: (t) => statusPill(t.status) },
        { label: "SLA", render: (t) => slaText(t) },
      ], tickets, (t) => go(`#/tickets/${t.ticket.id}`)) : empty("No attorney tickets", "When you consult an attorney from an AI answer, the ticket appears here.", h("a", { class: "btn at-soft", href: "#/matters" }, "Go to My Matters"), { kind: "at", icon: "scale" })));
}, { role: "customer", title: "Attorney Services" });

function slaText(t) {
  const s = t.sla;
  if (!s) return h("span", { class: "tiny muted" }, t.status === "payment_pending" ? "Starts after payment" : "—");
  if (s.met === true) return h("span", { class: "pill ok" }, "Met");
  if (s.met === false) return h("span", { class: "pill risk" }, "Missed");
  if (s.paused) return h("span", { class: "pill warn" }, "Paused");
  const hrs = Math.round(s.minutes_remaining / 60);
  return h("span", { class: `sla ${s.breached ? "" : ""}`, style: { color: s.breached ? "var(--risk)" : hrs < 24 ? "var(--warn)" : "var(--tx-2)" } }, icon("clock"), s.breached ? `${-hrs}h overdue` : `${hrs}h left`);
}

// ---------------------------------------------------------------- the shared ticket page
route("tickets/:id", async ({ id }) => ticketPage(await api(`/tickets/${id}`)), { title: "Ticket" });

function ticketPage(v) {
  const role = GLD.state.me.user.role;
  const t = v.ticket;
  const active = ["open", "in_progress", "awaiting_client"].includes(v.status);
  const refresh = (nv) => clear($("#page")).append(ticketPage(nv));
  const act = (btn, path, body) => busy(btn, async () => refresh(await api(`/tickets/${t.id}/${path}`, { body: body || {} })));
  watchTicket(v, refresh);

  // Thread
  const thread = h("div", { class: "thread", id: "thread" }, v.messages.length ? v.messages.map((m) => h("div", { class: `tmsg ${m.kind === "system" ? "system" : m.kind === "info_request" ? "info" : ""}` },
    h("div", { class: `avatar ${m.author_role === "attorney" ? "at" : m.author_role === "client" ? "ai" : ""}` }, m.author_role === "system" ? "G" : initials(m.author_name)),
    h("div", null, h("div", { class: "head" }, h("b", null, m.author_name), m.kind === "info_request" ? h("span", { class: "pill warn" }, "Information requested") : null, h("span", { class: "tiny faint" }, when(m.at))), h("div", { class: "body" }, m.body)))) : h("p", { class: "muted small" }, v.status === "payment_pending" ? "The conversation opens once payment is confirmed." : "No messages yet."));
  const canPost = active && role !== "admin";
  const box = h("textarea", { class: "textarea", id: "ticket-message", placeholder: role === "attorney" ? "Message the client…" : "Message your attorney…", style: { minHeight: "70px" }, "aria-label": "Message" });
  const send = h("button", { class: "btn dark", id: "send-message", onclick: () => box.value.trim() && act(send, "messages", { body: box.value.trim() }) }, icon("send"), "Send");
  const file = h("input", { type: "file", class: "sr-only", accept: GLD.UPLOAD_ACCEPT, onchange: async () => {
    try { const f = file.files[0]; const text = await readTextFile(f); refresh(await api(`/tickets/${t.id}/attachments`, { body: { title: f.name.replace(/\.[^.]+$/, ""), filename: f.name, text } })); toast("Document shared in the ticket."); }
    catch (e) { toast(e.message, "error"); }
  } });
  const composer = canPost ? h("div", { class: "chat-input", style: { flexDirection: "column" } }, box, h("div", { class: "row between" }, h("div", { class: "row" }, h("button", { class: "btn ghost sm", onclick: () => file.click() }, icon("upload"), "Share a document"), file), send)) : null;

  // Actions by role
  const actions = [];
  if (role === "customer") {
    if (v.status === "payment_pending" && v.quote) { const b = h("button", { class: "btn at", id: "pay-ticket", onclick: () => payDialog(t, v.quote) }, "Complete payment"); actions.push(b); }
    if (v.status === "resolved") { const b = h("button", { class: "btn at", id: "close-ticket", onclick: () => act(b, "close") }, icon("check"), "Accept & close"); actions.push(b); }
    if (v.status !== "payment_pending" && v.status !== "closed") actions.push(h("button", { class: "btn ghost sm", onclick: () => disputeDialog(t) }, icon("flag"), "Raise a dispute"));
  }
  if (role === "attorney") {
    if (v.status === "open") { const b = h("button", { class: "btn at", id: "start-work", onclick: () => act(b, "start") }, "Start work"); actions.push(b); }
    if (v.status === "in_progress" || v.status === "open") {
      actions.push(h("button", { class: "btn", id: "request-info", onclick: () => textDialog("Request information", "What do you need from the client? The SLA pauses until they reply.", "Request", (body, btn) => act(btn, "request-info", { body })) }, "Request information"));
      actions.push(h("button", { class: "btn at", id: "deliver-opinion", onclick: () => opinionDialog(t, refresh) }, "Deliver final opinion"));
    }
  }
  if (role === "admin") {
    if (active) actions.push(h("button", { class: "btn sm", onclick: () => reassignDialog(t, refresh) }, "Reassign"));
    if (v.status === "resolved") { const b = h("button", { class: "btn sm", onclick: () => act(b, "close") }, "Close ticket"); actions.push(b); }
  }

  const ai = v.ai;
  return h("div", null,
    pageHead(v.matter.title, null, h("div", { class: "row" }, statusPill(v.status), h("span", { class: "pill plain mono" }, t.number), slaText(v))),
    v.status === "awaiting_client" && role === "customer" ? h("div", { class: "notice warn", style: { marginBottom: "14px" } }, icon("flag"), h("span", { class: "small" }, "Your attorney needs more information. Reply below; the SLA restarts when you do.")) : null,
    v.status === "payment_pending" ? h("div", { class: "notice warn", style: { marginBottom: "14px" } }, icon("card"), h("span", { class: "small" }, "This ticket is not active until payment succeeds. The attorney can't see it yet.")) : null,
    h("div", { class: "split" },
      h("div", { class: "stack" },
        v.opinion ? h("div", { class: "opinion", id: "opinion" }, h("div", { class: "row" }, layerTag("at"), h("h2", null, "Final opinion"), h("span", { class: "tiny muted", style: { marginLeft: "auto" } }, `${v.opinion.attorney_name} · ${when(v.opinion.issued_at)}`)), h("p", { style: { fontWeight: 600 } }, v.opinion.summary), h("p", { style: { whiteSpace: "pre-wrap" } }, v.opinion.advice), v.opinion.caveats.length ? h("ul", { class: "small muted" }, v.opinion.caveats.map((c) => h("li", null, c))) : null, h("p", { class: "tiny muted" }, "Saved to the customer's legal record (Document Vault).")) : null,
        h("section", { class: "card at-card" }, h("div", { class: "card-head" }, h("h2", null, "Conversation"), h("span", { class: "sub" }, "All communication stays in this ticket"), actions.length ? h("div", { class: "right" }, actions) : null), thread, composer)),
      h("div", { class: "stack" },
        card("Engagement", h("dl", { class: "kv" },
          h("dt", null, "Customer"), h("dd", null, `${v.customer.name}, ${v.customer.organisation}`),
          h("dt", null, "Attorney"), h("dd", null, v.attorney ? [v.attorney.name, v.attorney.sample ? " " : "", v.attorney.sample ? samplePill() : null] : "—"),
          h("dt", null, "Matter"), h("dd", null, `${v.matter.number} · ${v.matter.legal_area ?? ""} · ${v.matter.country ?? ""}`),
          v.quote ? [h("dt", null, "Fixed fee"), h("dd", null, `${money(v.quote.total_minor, v.quote.currency)} incl. tax`)] : null,
          v.quote ? [h("dt", null, "SLA"), h("dd", null, `${v.quote.sla_hours} hours`)] : null,
          h("dt", null, "Payment"), h("dd", null, v.payments.length ? [statusPill(v.payments.at(-1).status), h("div", { class: "tiny muted mono" }, v.payments.at(-1).reference)] : "—"),
          v.sla ? [h("dt", null, "Due"), h("dd", null, when(v.sla.due_at))] : null)),
        ai ? card("AI brief", h("div", { class: "stack" },
          h("p", { class: "small" }, withCites(ai.summary)),
          ai.facts.length ? h("div", null, h("div", { class: "label" }, "Facts"), h("ul", { class: "small", style: { margin: "4px 0 0", paddingLeft: "18px" } }, ai.facts.slice(0, 8).map((f) => h("li", null, f)))) : null,
          ai.laws.length ? h("div", null, h("div", { class: "label" }, "Research memo"), h("ul", { class: "small", style: { margin: "4px 0 0", paddingLeft: "18px" } }, ai.laws.map((l) => h("li", null, h("span", { class: "cite" }, String(l.n)), " ", l.citation))), ai.research_label ? h("div", { class: "tiny muted", style: { marginTop: "4px" } }, ai.research_label) : null) : null), { kind: "ai", tag: layerTag("ai") }) : null,
        card("Documents", v.documents.length ? h("div", { class: "stack" }, v.documents.map((d) => h("button", { class: "file-chip", style: { justifyContent: "flex-start" }, onclick: () => openDocument(d.id) }, icon("doc"), d.title))) : emptyInline("No documents yet.")),
        card("Timeline", h("div", { class: "timeline" }, v.history.map((x) => h("div", { class: `tl ${["open", "in_progress", "resolved", "closed"].includes(x.to) ? "at" : ""}` }, h("span", { class: "dot" }), h("div", null, h("div", { class: "small", style: { fontWeight: 600 } }, STATUS_LABEL(x.to)), h("div", { class: "tiny muted" }, `${when(x.at)}${x.by ? ` · ${x.by}` : ""}${x.note ? ` · ${x.note}` : ""}`)))))),
        v.disputes.length ? card("Disputes", h("div", { class: "stack" }, v.disputes.map((d) => h("div", null, statusPill(d.status === "open" ? "pending" : "resolved"), h("p", { class: "small" }, d.reason), d.resolution ? h("p", { class: "small muted" }, `Resolution: ${d.resolution}`) : null)))) : null)));
}
const STATUS_LABEL = (s) => ({ payment_pending: "Quote accepted · payment pending", open: "Paid · ticket open", in_progress: "In progress", awaiting_client: "Awaiting client", resolved: "Resolved · opinion delivered", closed: "Closed", cancelled: "Cancelled" })[s] || human(s);

/**
 * Keeps an open ticket current: the other side's messages, documents and status changes appear
 * without a reload. Checks every 15 seconds while the tab is visible, and when it regains focus;
 * leaves the page alone while a dialog is open, and keeps any message being typed.
 */
const ticketSig = (v) => [v.status, v.messages.length, v.documents.length, v.disputes.length, v.opinion ? 1 : 0, v.attorney?.name ?? ""].join("|");
function watchTicket(v, refresh) {
  clearInterval(GLD.state.ticketTimer);
  const id = v.ticket.id;
  const sig = ticketSig(v);
  const onTicket = () => location.hash === `#/tickets/${id}` && GLD.state.me;
  const check = async () => {
    if (!onTicket()) { clearInterval(GLD.state.ticketTimer); return; }
    if (document.visibilityState !== "visible" || $(".overlay")) return;
    let nv;
    try { nv = await api(`/tickets/${id}`); } catch { return; }
    if (!onTicket() || ticketSig(nv) === sig || $(".overlay")) return;
    const draft = $("#ticket-message")?.value ?? "";
    refresh(nv);
    const box = $("#ticket-message");
    if (box && draft) box.value = draft;
  };
  GLD.state.ticketTimer = setInterval(check, 15_000);
  GLD.state.ticketCheck = check;
}
window.addEventListener("focus", () => GLD.state.ticketCheck?.());

function textDialog(title, help, cta, fn) {
  const ta = h("textarea", { class: "textarea", id: "dialog-text" });
  const b = h("button", { class: "btn at", id: "dialog-submit" }, cta);
  const dlg = modal(title, h("div", { class: "stack" }, h("p", { class: "help" }, help), ta), [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), b]);
  b.onclick = async () => { if (!ta.value.trim()) return; await fn(ta.value.trim(), b); dlg.close(); };
}
function disputeDialog(t) {
  textDialog("Raise a dispute", "Tell GLD operations what went wrong. An admin will review the ticket and respond.", "Submit dispute", async (reason, btn) => { await busy(btn, async () => { await api(`/tickets/${t.id}/disputes`, { body: { reason } }); toast("Dispute raised. GLD operations will be in touch."); GLD.renderRoute(); }); });
}
function opinionDialog(t, refresh) {
  const summary = h("input", { class: "input", id: "opinion-summary", placeholder: "One-line conclusion" });
  const advice = h("textarea", { class: "textarea", id: "opinion-advice", style: { minHeight: "180px" }, placeholder: "Your written opinion" });
  const caveats = h("textarea", { class: "textarea", id: "opinion-caveats", style: { minHeight: "60px" }, placeholder: "Caveats, one per line (optional)" });
  const b = h("button", { class: "btn at", id: "opinion-submit" }, "Deliver & resolve");
  const dlg = modal("Final opinion", h("div", { class: "stack" }, h("label", { class: "field" }, h("span", null, "Summary"), summary), h("label", { class: "field" }, h("span", null, "Opinion"), advice), h("label", { class: "field" }, h("span", null, "Caveats"), caveats), h("p", { class: "help" }, "The opinion is saved to the customer's legal record and the ticket is marked resolved.")), [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), b], true);
  b.onclick = () => busy(b, async () => {
    // Say which field needs work, rather than "Invalid final opinion".
    if (summary.value.trim().length < 5) { toast("Add a one-line summary (at least 5 characters).", "error"); summary.focus(); return; }
    if (advice.value.trim().length < 20) { toast("Write the opinion itself (at least 20 characters).", "error"); advice.focus(); return; }
    const v = await api(`/tickets/${t.id}/resolve`, { body: { summary: summary.value.trim(), advice: advice.value.trim(), caveats: caveats.value.split("\n").map((s) => s.trim()).filter(Boolean) } }); dlg.close(); refresh(v); toast("Opinion delivered."); });
}
async function reassignDialog(t, refresh) {
  const list = await api("/admin/attorneys");
  const sel = h("select", { class: "select" }, list.filter((a) => a.verification.status === "verified").map((a) => h("option", { value: a.id, selected: a.id === t.attorney_id }, `${a.name} (${a.countries.join(", ")})`)));
  const b = h("button", { class: "btn dark" }, "Reassign");
  const dlg = modal("Reassign ticket", h("label", { class: "field" }, h("span", null, "Verified attorney"), sel), [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), b]);
  b.onclick = () => busy(b, async () => { refresh(await api(`/tickets/${t.id}/reassign`, { body: { attorney_id: sel.value } })); dlg.close(); });
}

// ---------------------------------------------------------------- billing
route("billing", async () => {
  const b = await api("/billing");
  const s = b.subscription;
  return h("div", null,
    pageHead("Billing", "Your AI subscription and attorney engagements."),
    h("div", { class: "grid g2", style: { marginBottom: "18px" } },
      card("Subscription", s ? h("div", { class: "stack" }, h("div", { class: "row between" }, h("div", null, h("div", { style: { fontSize: "18px", fontWeight: 650 } }, human(s.plan)), h("div", { class: "small muted" }, `${s.seats} seats · renews ${day(s.renews_at)}`)), statusPill(s.status)), h("div", { class: "fee" }, money(s.price_minor, s.currency), h("span", { class: "small muted", style: { fontWeight: 500 } }, ` / ${s.interval}`)), h("p", { class: "small muted" }, "Includes the AI Legal Engine: triage, research, draft & review, document vault and AI answers."), samplePill("Demo plan")) : empty("No subscription", "Contact GLD to activate a plan."), { kind: "ai", tag: layerTag("ai") }),
      card("Attorney payments", h("div", { class: "stack" }, h("p", { class: "small muted" }, "Attorney escalations are paid per matter at the fixed fee shown before payment."), h("div", { class: "notice warn small" }, icon("card"), `Payments run through: ${b.adapter.label}. Card details are never collected or stored by GLD.`)), { kind: "at", tag: layerTag("at") })),
    h("section", { class: "card" }, h("div", { class: "card-head" }, h("h2", null, "Payment history")),
      b.payments.length ? table([
        { label: "Date", render: (p) => h("span", { class: "nowrap" }, day(p.created_at)) },
        { label: "Reference", render: (p) => h("span", { class: "mono" }, p.reference) },
        { label: "Amount", render: (p) => money(p.amount_minor, p.currency) },
        { label: "Status", render: (p) => statusPill(p.status) },
        { label: "Ticket", render: (p) => h("a", { href: `#/tickets/${p.ticket_id}`, class: "small" }, "Open ticket") },
      ], b.payments) : empty("No payments yet", "Payments for attorney engagements appear here.", null, { kind: "at", icon: "card" })));
}, { role: "customer", title: "Billing" });

// ---------------------------------------------------------------- settings
route("settings", async () => {
  const me = GLD.state.me;
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  const theme = h("div", { class: "seg" }, ["light", "dark"].map((t) => h("button", { "aria-pressed": String((t === "dark") === dark), onclick: (e) => { document.documentElement.setAttribute("data-theme", t); try { localStorage.setItem("gld.theme", t); } catch {} $$("button", e.target.parentElement).forEach((b) => b.setAttribute("aria-pressed", String(b === e.target))); } }, human(t))));
  return h("div", null, pageHead("Settings"),
    h("div", { class: "grid g2" },
      card("Profile", h("dl", { class: "kv" }, h("dt", null, "Name"), h("dd", null, me.user.name), h("dt", null, "Email"), h("dd", null, me.user.email), h("dt", null, "Role"), h("dd", null, `${human(me.user.role)}${me.user.org_role ? ` (${me.user.org_role})` : ""}`), me.user.title ? [h("dt", null, "Title"), h("dd", null, me.user.title)] : null)),
      card("Organisation", me.organisation ? h("dl", { class: "kv" }, h("dt", null, "Name"), h("dd", null, me.organisation.name), h("dt", null, "Type"), h("dd", null, human(me.organisation.type)), h("dt", null, "Country"), h("dd", null, me.organisation.country), h("dt", null, "Entities"), h("dd", null, me.organisation.entities.join(", "))) : h("p", { class: "muted" }, "Not part of an organisation.")),
      card("Appearance", h("div", { class: "row" }, theme)),
      card("Security & privacy", h("ul", { class: "small", style: { margin: 0, paddingLeft: "18px", display: "grid", gap: "6px" } }, h("li", null, "Documents are encrypted at rest (AES-256-GCM)."), h("li", null, "Your data is isolated to your organisation; attorneys see only matters you engage them on."), h("li", null, "Downloads use short-lived signed links."), h("li", null, "Every access and change is recorded in an audit log."))),
      GLD.passwordCard()));
}, { role: "customer", title: "Settings" });

GLD.ticketPage = ticketPage;
GLD.openDocument = openDocument;
GLD.slaText = slaText;
