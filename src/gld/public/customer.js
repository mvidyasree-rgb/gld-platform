// Customer (business) workspace: overview, AI workspace, matters, vault, attorney services,
// billing, settings. Also the shared ticket page used by every role.
"use strict";

GLD.navs.customer = [
  { href: "#/", label: "Overview", icon: "home" },
  { section: "Legal desk" },
  { href: "#/ai", label: "AI Legal Workspace", icon: "spark", layer: "ai" },
  { href: "#/matters", label: "My Matters", icon: "folder", layer: "ai" },
  { href: "#/vault", label: "Document Vault", icon: "doc", layer: "ai" },
  { href: "#/compare", label: "Compare Countries", icon: "globe", layer: "ai" },
  { href: "#/messages", label: "Messages", icon: "chat", layer: "at" },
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
    h("section", { class: "card ai-card", u: "u-mb-18" },
      h("div", { class: "card-body", style: { display: "flex", gap: "18px", alignItems: "center", flexWrap: "wrap", padding: "22px" } },
        h("div", { u: "u-flex-1-1-340" }, layerTag("ai"), h("h2", { u: "u-fs-19 u-m-10-0-6" }, "What legal issue can we help with?"), h("p", { class: "muted" }, "Describe it in your own words. The AI asks for the documents it needs, reads them and gives you structured findings for your jurisdiction, and recommends an attorney when you need one.")),
        h("div", { class: "row" }, h("a", { class: "btn ai lg", href: "#/ai" }, icon("spark"), "Start a legal matter"), h("a", { class: "btn lg", href: "#/vault" }, icon("doc"), "Document Vault")))),
    h("div", { class: "grid g4", u: "u-mb-18" },
      stat("Open matters", o.counts.open_matters, `${o.counts.matters} in total`, { kind: "ai", icon: "folder", href: "#/matters" }),
      stat("Attorney consultations", o.counts.active_tickets, "Active now", { kind: "at", icon: "scale", href: "#/messages" }),
      stat("Waiting on you", o.counts.awaiting_you, "Payments and information requests", { kind: o.counts.awaiting_you ? "warn" : "", icon: "flag", href: "#/messages" }),
      stat("Documents in vault", o.counts.documents, "Encrypted and searchable", { icon: "doc", href: "#/vault" })),
    h("div", { class: "split" },
      card("Recent matters", o.matters.length ? table(
        [{ label: "Matter", render: (m) => h("div", null, h("div", { class: "t-title" }, m.title), h("div", { class: "tiny muted" }, `${m.number} · ${m.legal_area ?? "—"} · ${m.country ?? "—"}`)) },
         { label: "Status", render: (m) => statusPill(m.status) },
         { label: "Risk", render: (m) => riskPill(m.risk) },
         { label: "Updated", render: (m) => h("span", { class: "small muted nowrap" }, ago(m.updated_at)) }],
        o.matters, (m) => go(`#/ai/${m.id}`), { rowLabel: (m) => `Open ${m.title}` }) : empty("No matters yet", "Describe a legal problem and the AI will tell you which documents to upload.", h("a", { class: "btn ai", href: "#/ai" }, "Start a legal matter"), { kind: "ai", icon: "spark" }), { flush: true, right: h("a", { class: "btn sm ghost", href: "#/matters" }, "View all") }),
      h("div", { class: "stack" },
        card("Attorney consultations", o.tickets.length ? h("div", { class: "stack" }, o.tickets.map((t) => h("a", { href: `#/tickets/${t.ticket.id}`, class: "row between", u: "u-td-none u-p-4-0" }, h("div", null, h("div", { class: "small", u: "u-fw-600" }, t.matter.title), h("div", { class: "tiny muted" }, `${t.ticket.number} · ${t.attorney?.name ?? ""}`)), statusPill(t.status)))) : emptyInline("No attorney consultations yet. When an AI analysis recommends one, you can consult an attorney from it.", "at"), { kind: "at", tag: layerTag("at") }),
        card("Upcoming renewals & expiries", o.alerts.length ? h("div", { class: "stack" }, o.alerts.map((a) => h("div", { class: "row between" }, h("div", null, h("div", { class: "small", u: "u-fw-600" }, a.title), h("div", { class: "tiny muted" }, `${a.label} · ${day(a.date)}`)), h("span", { class: `pill ${a.days <= 30 ? "warn" : "plain"}` }, `${a.days} days`)))) : emptyInline("Nothing due in the next 120 days. Dates are read from documents in your vault.")))));
}, { role: "customer", title: "Overview" });

// ---------------------------------------------------------------- AI workspace: start
const AI_DISCLAIMER = "This is AI-generated information and is not legal advice. This analysis has not been reviewed by a qualified lawyer. Please consult a qualified legal professional for advice specific to your circumstances.";
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const scrollBehavior = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
const kb = (bytes) => `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Neutral, provider-free wording for who produced an analysis. */
function provLabel(p) {
  if (!p) return "";
  if (p.engine === "rules") return /unavailable/.test(p.label) ? "Rules-based analysis (AI model unavailable)" : "Demo analysis · rules-based, no AI model connected";
  return "AI Analysis";
}
function researchLabel(r) {
  if (!r) return null;
  if (r.provenance.engine === "sample-data") return "Sample legal library · demo data, not verified research";
  return r.provenance.verified ? "Live research · official sources" : "Live research · sources not verified";
}

/** Read files in the browser and add them to a matter, in batches that fit a request. */
async function uploadFiles(matterId, files, onStatus) {
  const ready = [];
  for (const f of files) {
    onStatus(f.name, "reading");
    try {
      const text = (typeof f.text === "string" ? f.text : await readTextFile(f));
      ready.push({ title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || f.name, filename: f.name, text, mime_type: f.type || "text/plain" });
      onStatus(f.name, "uploading");
    } catch (e) {
      onStatus(f.name, "error", e.message);
    }
  }
  let batch = [];
  let size = 0;
  let added = 0;
  const flush = async () => {
    if (!batch.length) return;
    const sent = batch;
    batch = [];
    size = 0;
    try {
      await api(`/matters/${matterId}/documents`, { body: { documents: sent } });
      sent.forEach((d) => onStatus(d.filename, "done"));
      added += sent.length;
    } catch (e) {
      sent.forEach((d) => onStatus(d.filename, "error", e.message));
    }
  };
  for (const d of ready) {
    if (batch.length && (size + d.text.length > 1_400_000 || batch.length >= 10)) await flush();
    batch.push(d);
    size += d.text.length;
  }
  await flush();
  return added;
}

/** One row per file while it is read and uploaded. */
function uploadProgress() {
  const box = h("div", { class: "doc-list", "aria-live": "polite" });
  const rows = new Map();
  const set = (name, st, msg) => {
    let row = rows.get(name);
    if (!row) { row = h("div"); rows.set(name, row); box.append(row); }
    row.className = `doc-row ${st}`;
    const label = { reading: "Reading…", uploading: "Uploading…", done: "Uploaded", error: msg || "Couldn't upload" }[st];
    row.replaceChildren(st === "error" ? icon("x") : st === "done" ? icon("check") : h("span", { class: "spinner" }), h("span", { class: "doc-name" }, name), h("span", { class: "doc-state" }, label));
  };
  return { box, set };
}

/** The always-available documents panel of a matter: what the AI asked for, what's uploaded, add/remove/replace. */
function documentsPanel(data, reload) {
  const m = data.matter;
  const req = m.triage?.document_request;
  const locked = !!m.ticket_id || m.status === "processing";
  const used = new Set((m.answer?.supporting_documents ?? []).map((d) => d.id));
  const progress = uploadProgress();
  const input = h("input", { type: "file", multiple: true, class: "sr-only", tabindex: "-1", "aria-hidden": "true", accept: GLD.UPLOAD_ACCEPT, "aria-label": "Upload documents", onchange: () => take([...input.files]) });
  async function take(files, replacing) {
    if (!files.length || locked) return;
    input.value = "";
    try {
      const n = await uploadFiles(m.id, files, progress.set);
      if (n && replacing) await api(`/matters/${m.id}/documents/${replacing.id}/remove`, { body: {} });
      if (n) { toast(replacing ? `${replacing.filename} replaced.` : `${n} document${n === 1 ? "" : "s"} added. The AI has read ${n === 1 ? "it" : "them"}.`); await reload(); }
    } catch (e) { toast(e.message, "error"); }
  }
  const pick = () => input.click();
  const drop = h("div", { class: "drop compact", ondragover: (e) => { e.preventDefault(); drop.classList.add("over"); }, ondragleave: () => drop.classList.remove("over"), ondrop: (e) => { e.preventDefault(); drop.classList.remove("over"); take([...e.dataTransfer.files]); } },
    icon("upload"), h("div", { u: "u-flex-1" }, h("div", { class: "small", u: "u-fw-600 u-c-tx" }, "Drop files here"), h("div", { class: "tiny" }, "PDF, Word (.doc, .docx) or text · several at once · up to 10 MB each")),
    h("button", { class: "btn sm", onclick: pick }, "Choose files"));

  const docRow = (d) => {
    const canChange = !locked && !used.has(d.id);
    const rm = h("button", { class: "btn ghost sm icon-btn", title: `Remove ${d.filename}`, "aria-label": `Remove ${d.filename}`, onclick: () => busy(rm, async () => { await api(`/matters/${m.id}/documents/${d.id}/remove`, { body: {} }); toast(`${d.filename} removed.`); await reload(); }) }, icon("x"));
    const swapInput = h("input", { type: "file", class: "sr-only", tabindex: "-1", "aria-hidden": "true", accept: GLD.UPLOAD_ACCEPT, onchange: () => swapInput.files[0] && take([swapInput.files[0]], d) });
    return h("div", { class: "doc-row done", "data-doc": d.id },
      icon("doc"),
      h("button", { class: "doc-name link", title: "Open", onclick: () => openDocument(d.id) }, d.filename),
      h("span", { class: "doc-state" }, `${human(d.doc_type)} · ${kb(d.size_bytes)}`),
      used.has(d.id) ? h("span", { class: "pill ai plain", title: "Used in the AI analysis" }, "Analysed") : h("span", { class: "pill ok plain" }, "Read"),
      canChange ? [h("button", { class: "btn ghost sm", "aria-label": `Replace ${d.filename}`, onclick: () => swapInput.click() }, "Replace"), swapInput, rm] : null);
  };

  const checklist = req && !m.answer ? h("div", { class: "req-list" },
    req.documents.map((r) => h("div", { class: `req ${r.received ? "ok" : ""}` },
      h("span", { class: "req-ico" }, icon(r.received ? "check" : "doc")),
      h("div", { u: "u-flex-1 u-minw-0" }, h("div", { class: "small", u: "u-fw-600" }, cap(r.label), r.required && !r.received ? h("span", { class: "tiny muted" }, " · most useful") : null), h("div", { class: "tiny muted" }, r.received ? `Covered by “${r.received_from}”` : r.why)),
      r.received || locked ? null : h("button", { class: "btn sm ai-soft", onclick: pick }, icon("upload"), "Upload")))) : null;

  return h("section", { class: "card docs-card", id: "documents" },
    h("div", { class: "card-head" }, layerTag("ai"), h("h2", null, "Documents"), h("span", { class: "sub" }, `${data.documents.length} uploaded`),
      h("div", { class: "right" }, locked ? null : h("button", { class: "btn sm ai", id: "upload-docs", onclick: pick }, icon("upload"), "Upload documents"))),
    h("div", { class: "card-body stack" },
      checklist ? h("div", { class: "tiny muted label" }, req.documents.every((r) => r.received) ? "The AI has the documents it asked for" : `Requested by the AI for ${req.issue_label}`) : null,
      checklist,
      data.documents.length ? h("div", { class: "doc-list" }, data.documents.map(docRow)) : h("div", { class: "empty-inline ai" }, "No documents uploaded yet. Upload them here at any time."),
      progress.box,
      locked ? h("p", { class: "tiny muted" }, m.ticket_id ? "An attorney is working on this matter. Share further documents on the attorney ticket." : "Uploads resume when the analysis has finished.") : drop,
      input));
}

route("ai", async () => {
  const demo = GLD.state.demo || (GLD.state.demo = await api("/demo"));
  const files = [];
  let channel = "web";
  const text = h("textarea", { class: "textarea", id: "matter-text", placeholder: "For example: “I have an issue with my employment contract.” or “I have a dispute with my vendor.”", "aria-label": "Describe your legal problem" });
  const list = h("div", { class: "doc-list" });
  const err = h("div");
  const drawFiles = () => {
    clear(list);
    files.forEach((f, i) => list.append(h("div", { class: "doc-row done" }, icon("doc"), h("span", { class: "doc-name" }, f.name), h("span", { class: "doc-state" }, kb(f.size)),
      h("button", { class: "btn ghost sm icon-btn", "aria-label": `Remove ${f.name}`, onclick: () => { files.splice(i, 1); drawFiles(); } }, icon("x")))));
  };
  const addFiles = (fs) => {
    for (const f of fs) if (!files.some((x) => x.name === f.name && x.size === f.size)) files.push(f);
    if (files.length) channel = text.value.trim() ? channel : "upload";
    drawFiles();
  };
  const fileInput = h("input", { type: "file", id: "doc-file", multiple: true, class: "sr-only", tabindex: "-1", "aria-hidden": "true", accept: GLD.UPLOAD_ACCEPT, onchange: () => { addFiles([...fileInput.files]); fileInput.value = ""; } });
  const drop = h("div", { class: "drop", ondragover: (e) => { e.preventDefault(); drop.classList.add("over"); }, ondragleave: () => drop.classList.remove("over"), ondrop: (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles([...e.dataTransfer.files]); } },
    icon("upload"), h("div", { u: "u-flex-1" }, h("div", { class: "small", u: "u-fw-600 u-c-tx" }, "Already have the documents? Add them now"), h("div", { class: "tiny" }, "Contracts, policies, letters or notices · PDF, Word (.doc, .docx) or text · several at once. You can also add them after the AI asks.")),
    h("button", { class: "btn sm", id: "choose-files", onclick: () => fileInput.click() }, "Choose files"));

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

  const progress = uploadProgress();
  const submit = h("button", { class: "btn ai lg", id: "start-matter", onclick: () => busy(submit, async () => {
    clear(err);
    const description = text.value.trim();
    if (description.length < 10 && !files.length) { err.append(errorBox(new Error("Describe the problem in a sentence or two, or add a document."))); return; }
    // Read first, so an unreadable file is reported before the matter is created.
    const docs = [];
    for (const f of files) {
      try { docs.push({ title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || f.name, filename: f.name, text: (typeof f.text === "string" ? f.text : await readTextFile(f)), mime_type: f.type || "text/plain" }); }
      catch (e) { err.append(errorBox(e)); return; }
    }
    const first = [];
    let size = 0;
    while (docs.length && first.length < 10 && size + docs[0].text.length <= 1_400_000) { size += docs[0].text.length; first.push(docs.shift()); }
    try {
      const m = await api("/matters", { body: { description, channel, ...(first.length ? { documents: first } : {}) } });
      if (docs.length) await uploadFiles(m.id, docs.map((d) => ({ name: d.filename, text: d.text, type: d.mime_type })), progress.set);
      go(`#/ai/${m.id}`);
    } catch (e) { err.append(errorBox(e)); }
  }) }, "Continue", icon("arrow"));

  const kind = h("div", { class: "seg", role: "group", "aria-label": "Customer type" },
    h("button", { "aria-pressed": "true", class: "kind", "data-kind": "business" }, "Business"),
    h("button", { "aria-pressed": "false", "aria-disabled": "true", class: "kind", "data-kind": "contractor", title: "Coming soon", onclick: () => toast("Contractor & freelancer workspaces are coming soon.") }, "Contractor / Freelancer ", h("span", { class: "pill plain tiny" }, "Coming soon")));

  const sample = (name, body) => { addFiles([{ name, size: body.length, text: body, type: "text/plain" }]); };
  return h("div", null,
    steps("describe"),
    pageHead("AI Legal Workspace", "Describe the problem in your own words. The AI identifies the legal issue, asks for the documents it needs, reads them and gives you structured findings.", kind),
    h("div", { class: "split" },
      h("section", { class: "card ai-card" },
        h("div", { class: "composer" },
          h("label", { class: "label", for: "matter-text", style: { display: "block", marginBottom: "8px" } }, "What's the legal problem?"),
          text, drop, fileInput, list, progress.box,
          h("div", { class: "capture" }, voiceBtn,
            demo.enabled ? h("button", { class: "btn ghost", id: "sample-upload", onclick: () => sample("termination-letter-rohan-mehta.txt", demo.samples.termination_letter) }, icon("doc"), "Use sample termination letter") : null,
            demo.enabled ? h("button", { class: "btn ghost", id: "sample-voice", onclick: () => { text.value = demo.samples.voice_note; channel = "voice"; } }, icon("mic"), "Use sample voice note") : null,
            h("div", { u: "u-flex-1" }), submit),
          err)),
      h("div", { class: "stack" },
        card("How it works", h("ol", { class: "how" },
          h("li", null, h("b", null, "Describe the problem. "), h("span", { class: "muted" }, "In your own words. No forms.")),
          h("li", null, h("b", null, "Upload what the AI asks for. "), h("span", { class: "muted" }, "It tells you which documents matter for your issue, and reads them for the facts.")),
          h("li", null, h("b", null, "Confirm the details. "), h("span", { class: "muted" }, "Only essential questions the documents don't answer.")),
          h("li", null, h("b", null, "Get your AI analysis. "), h("span", { class: "muted" }, "Findings, risks, confidence, sources and next steps.")),
          h("li", null, h("b", null, "Consult an attorney if the AI recommends it. "), h("span", { class: "muted" }, "Matched to your jurisdiction and legal area."))), { tag: layerTag("ai") }),
        h("div", { class: "notice" }, icon("lock"), h("span", { class: "small" }, "Documents are encrypted at rest and visible only to your organisation, and to an attorney you engage.")))));
}, { role: "customer", title: "AI Legal Workspace" });

function steps(now) {
  const order = ["describe", "documents", "confirm", "analysis", "attorney"];
  const labels = { describe: "Describe", documents: "Documents", confirm: "Confirm", analysis: "AI analysis", attorney: "Attorney" };
  const i = order.indexOf(now);
  return h("div", { class: "steps", role: "group", "aria-label": "Progress" }, order.map((s, k) => [
    k ? h("span", { class: "step-sep" }) : null,
    h("span", { class: `step ${k < i ? "done" : k === i ? "now" : ""} ${s === "attorney" ? "at-step" : ""}`, "aria-current": k === i ? "step" : null }, h("span", { class: "n" }, k < i ? "✓" : String(k + 1)), h("span", { class: "lbl" }, labels[s])),
  ]));
}

// ---------------------------------------------------------------- AI workspace: a matter
route("ai/:id", async ({ id }) => {
  const data = await api(`/matters/${id}`);
  return matterView(data);
}, { role: "customer", title: "AI Legal Workspace" });

function matterView(data) {
  const m = data.matter;
  const stage = m.ticket_id || data.pending ? "attorney" : m.answer || m.status === "processing" ? "analysis" : data.documents.length ? "confirm" : "documents";
  const head = pageHead(m.title, null, h("div", { class: "row" }, statusPill(m.status), m.answer && !m.answer.out_of_scope ? riskPill(m.answer.risk.level === "critical" ? "high" : m.answer.risk.level) : null, h("span", { class: "pill plain mono" }, m.number)));
  if (!m.answer) return h("div", null, steps(stage), head, intakeView(data));
  return h("div", null, steps(stage), head, answerView(data));
}

const reloadMatter = (id) => async () => clear($("#page")).append(matterView(await api(`/matters/${id}`)));

/** The words in the document or description a fact was read from, so it can be checked. */
const factExcerpt = (f) => (f.excerpt ? h("blockquote", { class: "fact-quote" }, h("span", { class: "sr-only" }, "Source text: "), `“${f.excerpt}”`) : null);

/** A skipped question is recorded as "Not provided": show it as skipped, not as a value (the row stays, so it can be filled in). */
const isSkipped = (f) => f.value === "Not provided" && f.source === "answer";
const factValue = (f) => (isSkipped(f) ? h("span", { class: "muted" }, "Skipped") : f.value);

/** Bring the current question into view when it changes, and only when it isn't already fully on screen. */
let shownQuestion = null;
function revealQuestion(key) {
  if (shownQuestion === key) return;
  shownQuestion = key;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = document.getElementById("followup");
    if (!el) return;
    const r = el.getBoundingClientRect();
    const top = document.querySelector(".top")?.getBoundingClientRect().bottom ?? 0;
    if (r.top >= top && r.bottom <= innerHeight) return;
    el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: r.height > innerHeight - top ? "start" : "center" });
  }));
}

function intakeView(data) {
  const m = data.matter;
  const t = m.triage;
  const reload = reloadMatter(m.id);
  const chatBox = h("div", { class: "chat", id: "chat" });
  for (const c of m.chat) chatBox.append(h("div", { class: `msg ${c.role}` }, h("div", { class: `avatar ${c.role === "assistant" ? "ai" : "me"}`, "aria-hidden": "true" }, c.role === "assistant" ? "AI" : initials(GLD.state.me.user.name)), h("div", null, h("div", { class: "bubble" }, c.text), h("div", { class: "meta" }, c.role === "assistant" ? "AI assistant" : "You", " · ", when(c.at)))));
  const next = t?.missing_info?.[0];
  const sendAnswer = async (btn, qid, value) => busy(btn, async () => { await api(`/matters/${m.id}/answers`, { body: { answers: { [qid]: value } } }); await reload(); });
  if (next) {
    const other = h("input", { class: "input", placeholder: "Or type your answer", "aria-label": next.question });
    const otherBtn = h("button", { class: "btn ai sm", onclick: () => (other.value.trim() ? sendAnswer(otherBtn, next.id, other.value.trim()) : fieldError(other, "Type an answer, or choose one of the options.")) }, "Send");
    chatBox.append(h("div", { class: "followup", id: "followup" },
      // Singapore marks optional questions as well as offering Skip.
      h("div", { class: "q" }, next.question, !next.required && t.country === "Singapore" ? h("span", { class: "pill plain", u: "u-ml-8 u-vertical-align-middle" }, "Optional") : null),
      h("div", { class: "why" }, "Why I'm asking: ", next.why),
      next.source === "ai" ? h("div", { class: "tiny muted", u: "u-mt-4" }, "AI-generated question · not reviewed by a lawyer") : null,
      next.options ? h("div", { class: "chips" }, next.options.map((o) => { const b = h("button", { class: "chip", onclick: () => sendAnswer(b, next.id, o) }, o); return b; })) : null,
      h("div", { class: "row" }, h("div", { u: "u-flex-1" }, other), otherBtn,
        next.required ? null : (() => { const s = h("button", { class: "btn ghost sm", onclick: () => sendAnswer(s, next.id, "Not provided") }, "Skip"); return s; })())));
    revealQuestion(`${m.id}:${next.id}`);
  }
  const free = h("input", { class: "input", placeholder: next ? "Add anything else relevant…" : "Add more detail, or confirm to continue", "aria-label": "Add detail" });
  const freeBtn = h("button", { class: "btn ai-soft", "aria-label": "Send", onclick: () => !free.value.trim() ? fieldError(free, "Type something to send first.") : busy(freeBtn, async () => { await api(`/matters/${m.id}/answers`, { body: { answers: { additional_detail: free.value.trim() } } }); await reload(); }) }, icon("send"));
  const uploadFromChat = h("button", { class: "btn ai-soft", id: "chat-upload", title: "Upload documents", "aria-label": "Upload documents", onclick: () => $("#documents input[type=file][multiple]")?.click() }, icon("upload"), h("span", { class: "hide-sm" }, "Upload"));

  const openReq = (t?.missing_info ?? []).filter((q) => q.required).length;
  const wanted = (t?.document_request?.documents ?? []).filter((r) => r.required && !r.received);
  const confirm = h("button", { class: "btn ai lg", id: "confirm-analyse", u: "u-w-100p", onclick: () => busy(confirm, async () => { await api(`/matters/${m.id}/analyse`, { body: {} }); await reload(); }), disabled: !t?.country }, icon("spark"), "Confirm and Run Analysis");

  return h("div", { class: "split" },
    h("section", { class: "card ai-card" },
      h("div", { class: "card-head" }, layerTag("ai"), h("h2", null, "AI assistant"), h("span", { class: "sub" }, t ? `${cap(t.document_request?.issue_label ?? t.legal_area_label)}${t.country ? ` · ${t.country}` : ""}` : "")),
      chatBox,
      h("div", { class: "chat-input" }, uploadFromChat, h("div", { u: "u-flex-1" }, free), freeBtn)),
    h("div", { class: "stack" },
      documentsPanel(data, reload),
      factsCard(m),
      h("div", { class: "card card-pad stack", id: "confirm-card" },
        !data.documents.length && wanted.length ? h("div", { class: "notice warn small" }, icon("doc"), h("span", null, `No documents yet. Upload ${wanted[0].label} for a document-based analysis, or continue with your description only.`))
          : openReq ? h("div", { class: "notice warn small" }, `${openReq} key question${openReq === 1 ? "" : "s"} open. You can still continue, but confidence will be lower.`)
          : h("div", { class: "notice ai small" }, icon("check"), "Check the details above, then confirm."),
        !t?.country ? h("div", { class: "small muted" }, "Tell the assistant which country this is about first.") : null,
        confirm,
        h("p", { class: "tiny muted" }, "Reads your documents, researches the law for your jurisdiction, reviews contracts and writes your AI findings. Included in your subscription."))));
}

function factsCard(m) {
  const t = m.triage;
  if (!t) return card("Matter details", loading(3));
  const facts = h("div", { class: "facts", id: "facts" });
  for (const f of t.facts) {
    const row = h("div", { class: "fact" },
      h("div", { class: "k" }, f.label),
      h("div", null, h("div", { class: "v" }, factValue(f)), h("div", { class: "src" }, { document: "From document", description: "From description", answer: "Your answer", customer: "Edited by you" }[f.source]), factExcerpt(f)),
      m.confirmed_at ? h("span") : h("button", { class: "btn ghost sm edit", "aria-label": `Edit ${f.label}`, onclick: () => editFact(m, f) }, icon("pencil")));
    facts.append(row);
  }
  return h("section", { class: "card" },
    h("div", { class: "card-head" }, h("h2", null, "Matter details"), h("div", { class: "right" }, h("span", { class: "tiny muted" }, "Auto-filled · editable"))),
    h("div", { class: "card-body stack" },
      h("div", { class: "row" }, h("span", { class: "pill ai" }, t.legal_area_label), t.country ? h("span", { class: "pill plain" }, t.country) : h("span", { class: "pill warn" }, "Country needed"), h("span", { class: `pill ${t.urgency === "urgent" ? "risk" : t.urgency === "high" ? "warn" : "plain"}` }, `${human(t.urgency)} urgency`), riskPill(t.risk_level)),
      t.flags.length ? h("div", { class: "stack", u: "u-gap-4" }, t.flags.map((f) => h("div", { class: "small row", u: "u-c-warn" }, icon("flag"), f))) : null,
      facts.childNodes.length ? facts : emptyInline("No facts extracted yet."),
      m.confirmed_at ? null : h("button", { class: "btn sm ghost", onclick: () => editFact(m, { key: "", label: "", value: "" }) }, icon("plus"), "Add or correct a fact")));
}

function editFact(m, f) {
  const known = [["country", "Country"], ["deadline", "Deadline"], ["tenure", "Employee tenure"], ["notice_given", "Notice period"], ["severance", "Severance"], ["document_type", "Document"]];
  const key = h("select", { class: "select" }, known.map(([k, l]) => h("option", { value: k, selected: k === f.key }, l)), f.key && !known.some(([k]) => k === f.key) ? h("option", { value: f.key, selected: true }, f.label) : null);
  const text = h("input", { class: "input", value: isSkipped(f) ? "" : f.value || "", "aria-label": "Value" });
  // A country must be one GLD covers, so it's picked from the list rather than typed.
  const countrySel = h("select", { class: "select", "aria-label": "Country" }, h("option", { value: "" }, "Choose…"), GLD.COUNTRIES.map((c) => h("option", { value: c, selected: c === f.value }, c)));
  const val = { get value() { return key.value === "country" ? countrySel.value : text.value; } };
  const swap = () => { const isCountry = key.value === "country"; text.hidden = isCountry; countrySel.hidden = !isCountry; };
  key.addEventListener("change", swap);
  const save = h("button", { class: "btn dark" }, "Save");
  const dlg = modal("Correct a fact", h("div", { class: "stack" }, h("label", { class: "field" }, h("span", null, "Fact"), key), h("label", { class: "field" }, h("span", null, "Value"), text, countrySel), h("p", { class: "help" }, "The analysis is re-run with your correction.")), [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), save]);
  save.onclick = () => busy(save, async () => { if (!val.value.trim()) { fieldError(key.value === "country" ? countrySel : text, "Enter a value first."); return; } await api(`/matters/${m.id}/facts`, { body: { facts: { [key.value]: val.value.trim() } } }); dlg.close(); GLD.renderRoute(); });
  swap();
}

// ---------------------------------------------------------------- AI analysis results
const LEVEL3 = (level) => (level === "critical" ? "high" : level);
function meter(label, level, score, kind) {
  const color = kind === "risk" ? { low: "var(--ok)", medium: "var(--warn)", high: "var(--risk)", critical: "var(--crit)" }[level] : "var(--ai)";
  const shown = cap(LEVEL3(level));
  return h("div", { class: "meter", role: "group", "aria-label": `${label}: ${shown}` }, h("div", { class: "lbl" }, label), h("div", { class: "val", style: { color } }, shown), h("div", { class: "bar" }, h("i", { style: { width: `${score}%`, background: color } })), h("div", { class: "tiny muted" }, kind === "risk" && level === "critical" ? "Critical · act quickly" : `${score}/100`));
}
function withCites(text) {
  const parts = String(text).split(/(\[\d+\])/g);
  return parts.map((p) => (/^\[\d+\]$/.test(p) ? h("span", { class: "cite" }, p.slice(1, -1)) : p));
}
/** The mandatory notice on every AI analysis. Never hidden. */
const disclaimerBanner = () => h("div", { class: "notice warn disclaimer", role: "note", id: "ai-disclaimer" }, icon("shield"), h("div", null, h("b", null, "Important: "), AI_DISCLAIMER));

const CHECK_STATUS = { required: ["Required", "plain"], check: ["Check", "warn"], risk: ["Needs attention", "risk"], ok: ["Covered", "ok"] };

function complianceList(items) {
  return h("div", { class: "clauses", id: "compliance-checklist" }, items.map((c) => h("div", { class: "clause" },
    h("div", { class: "row between" }, h("b", null, c.topic), h("span", { class: `pill ${CHECK_STATUS[c.status]?.[1] ?? "plain"}` }, CHECK_STATUS[c.status]?.[0] ?? c.status)),
    h("div", { class: "small" }, c.detail),
    c.basis || c.source ? h("div", { class: "tiny muted", u: "u-mt-4" },
      c.basis ?? "",
      c.source ? [c.basis ? " · " : "", h("a", { href: c.source.url, target: "_blank", rel: "noopener noreferrer", class: "source-link" }, "Source: ", c.source.title)] : null,
      c.checked_on ? ` · Checked ${day(c.checked_on)}` : null,
      c.reverify ? h("span", { class: "pill warn", u: "u-ml-6" }, "Re-verify: may be out of date") : null) : null)));
}

// ---------------------------------------------------------------- compare countries
// A customer's own question, answered side by side from Pynk Counsel's checked country notes.
const ASK_MAX = 5;
function askAnswerCard(a) {
  const pill = a.status === "answered" ? h("span", { class: "pill ok" }, "From checked notes")
    : a.status === "not_covered" ? h("span", { class: "pill warn" }, "Not covered")
    : h("span", { class: "pill plain" }, "No checked notes yet");
  const body = a.status === "no_notes"
    ? h("p", { class: "small muted" }, `We don't have checked notes for ${a.country} yet, so we can't answer from them. An attorney can.`)
    : a.status === "not_covered"
      ? h("p", { class: "small muted" }, `Our checked notes for ${a.country} don't cover this question. An attorney can answer it.`)
      : h("div", { class: "stack" },
        a.answer ? h("p", { class: "ask-answer" }, a.answer) : h("p", { class: "small muted" }, "The closest checked notes:"),
        h("ul", { class: "ask-points" }, a.points.map((p) => h("li", null,
          h("b", null, p.topic), a.answer ? null : [": ", p.detail],
          h("div", { class: "tiny muted" },
            p.source ? h("a", { href: p.source.url, target: "_blank", rel: "noopener noreferrer" }, p.source.title) : "No source link",
            ` · checked ${day(p.checked_on)}`,
            p.reverify ? h("span", { class: "pill warn", u: "u-ml-6" }, "Re-verify") : null)))));
  return h("article", { class: "ask-card", "data-country": a.country },
    h("div", { class: "row between" }, h("h3", { u: "u-m-0" }, a.country), pill),
    a.scope ? h("p", { class: "tiny muted ask-scope" }, a.scope) : null,
    body,
    a.status === "answered" ? null : h("a", { class: "btn sm", href: "#/ai" }, "Ask an attorney", icon("arrow")));
}

function askCard() {
  const picked = new Set(["Singapore", "India"]);
  const q = h("textarea", { class: "textarea", id: "ask-question", name: "question", rows: "2", maxlength: "500", placeholder: "For example: How much notice must I give an employee with 3 years' service?" });
  const count = h("p", { class: "tiny muted", id: "ask-count", "aria-live": "polite" });
  const chips = h("div", { class: "row", u: "u-fwrap-wrap u-gap-8", role: "group", "aria-labelledby": "ask-countries-label", "data-field": "countries" });
  const sync = () => {
    count.textContent = `${picked.size} of ${ASK_MAX} countries chosen.`;
    for (const b of chips.children) {
      const on = picked.has(b.dataset.country);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      b.disabled = !on && picked.size >= ASK_MAX;
    }
  };
  for (const n of COUNTRIES) {
    const b = h("button", { class: "chip", type: "button", "data-country": n }, n);
    b.onclick = () => { picked.has(n) ? picked.delete(n) : picked.add(n); clearFieldErrors(card); sync(); };
    chips.append(b);
  }
  const out = h("div", { id: "ask-results", "aria-live": "polite" });
  const go = h("button", { class: "btn ai", id: "ask-submit", type: "submit" }, icon("spark"), "Ask");
  const card = h("form", { class: "card card-body stack", id: "ask-countries", novalidate: true },
    h("div", null, h("h2", { u: "u-m-0" }, "Ask your own question"),
      h("p", { class: "small muted", u: "u-mt-4" }, `Choose up to ${ASK_MAX} countries. Answers come only from Pynk Counsel's checked country notes, with their sources. Where the notes don't cover your question, we say so.`)),
    h("div", { class: "field" }, h("label", { for: "ask-question" }, "Your question"), q),
    h("div", { class: "field" }, h("span", { class: "label", id: "ask-countries-label" }, "Countries"), chips, count),
    h("div", { class: "row" }, go),
    out);
  card.onsubmit = async (e) => {
    e.preventDefault();
    clearFieldErrors(card);
    const question = q.value.trim();
    if (question.length < 10) { fieldError(q, "Ask a question of at least 10 characters."); q.focus(); return; }
    if (!picked.size) { fieldError(chips, "Choose at least one country."); return; }
    clear(out).append(loading(3));
    const done = await busy(go, async () => {
      const r = await api("/countries/ask", { body: { question, countries: COUNTRIES.filter((n) => picked.has(n)) } });
      clear(out).append(
        h("p", { class: "tiny muted" }, r.engine === "notes" ? "Showing the checked notes that match your question." : "Written by AI from the checked notes below. Check the sources."),
        h("div", { class: "ask-grid" }, r.answers.map(askAnswerCard)),
        h("div", { class: "notice small" }, icon("shield"), h("div", null, r.disclaimer)));
      return true;
    });
    if (!done) clear(out);
  };
  sync();
  return card;
}

const NOT_IN_NOTES = "Not in our checked notes yet";
route("compare", async () => {
  const chosen = new Set(["Philippines", "Vietnam", "Malaysia", "Japan"]);
  const host = h("div", { id: "compare-table" });
  let seq = 0;
  const draw = async () => {
    const mine = ++seq;
    if (!chosen.size) { clear(host).append(emptyInline("Choose at least one country.")); return; }
    const c = await api(`/countries/compare?c=${encodeURIComponent(COUNTRIES.filter((n) => chosen.has(n)).join(","))}`);
    if (mine !== seq) return; // a newer choice is already loading
    clear(host).append(
      ...c.sections.map((sct) => h("div", { class: "stack", u: "u-mb-18" },
        h("h3", { u: "u-m-0" }, sct.title),
        h("div", { class: "table-wrap" }, h("table", { class: "table compare" },
          h("thead", null, h("tr", null, h("th", { scope: "col" }, ""), c.countries.map((n) => h("th", { scope: "col" }, n)))),
          h("tbody", null, sct.rows.map((row) => h("tr", null, h("th", { scope: "row" }, row.label), row.values.map((v, i) => h("td", { class: v === NOT_IN_NOTES ? "small muted" : "small", "data-label": c.countries[i] }, v))))))))),
      h("div", { class: "stack" },
        h("h3", { u: "u-m-0" }, "Sources"),
        c.sources.map((s) => h("div", { class: "small" }, h("b", null, s.country, ": "),
          s.sources.map((src, i) => [i ? " · " : "", h("a", { href: src.url, target: "_blank", rel: "noopener noreferrer" }, src.title)]),
          s.scope ? h("div", { class: "tiny muted" }, "Covers: ", s.scope) : null))),
      h("p", { class: "tiny muted" }, c.note));
  };
  const picker = h("div", { class: "row", u: "u-fwrap-wrap u-gap-8", role: "group", "aria-label": "Countries to compare" },
    COUNTRIES.map((n) => {
      const b = h("button", { class: `chip${chosen.has(n) ? " on" : ""}`, "aria-pressed": String(chosen.has(n)), type: "button" }, n);
      b.onclick = () => { chosen.has(n) ? chosen.delete(n) : chosen.add(n); b.classList.toggle("on", chosen.has(n)); b.setAttribute("aria-pressed", String(chosen.has(n))); draw(); };
      return b;
    }));
  await draw();
  return h("div", null,
    pageHead("Compare countries", "Ask your own question across countries, or compare hiring, freelancer and debt-recovery rules side by side, from checked sources."),
    askCard(),
    h("section", { class: "card card-body stack", u: "u-mt-18" }, h("h2", { u: "u-m-0" }, "Compare the essentials"), picker, host));
}, { role: "customer", title: "Compare Countries" });

function engagementTable(o) {
  return h("div", { class: "stack", id: "engagement-options" },
    h("div", { class: "table-wrap routes-wrap" }, h("table", { class: "table routes" },
      h("thead", null, h("tr", null, h("th", { scope: "col" }, ""), o.routes.map((r) => h("th", { scope: "col", class: r === o.suggested ? "suggested" : null }, r, r === o.suggested ? h("span", { class: "pill ok", u: "u-ml-6" }, "Fits your answers") : null)))),
      h("tbody", null, o.rows.map((row) => h("tr", null, h("th", { scope: "row" }, row.label), row.values.map((v, i) => h("td", { class: o.routes[i] === o.suggested ? "suggested" : null }, v))))))),
    h("p", { class: "tiny muted" }, o.note));
}

function sampleContractView(sc, i = 0) {
  const sfx = i ? `-${i + 1}` : "";
  const fileBase = sc.title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const copyBtn = h("button", { class: "btn sm ghost", id: `copy-contract${sfx}`, onclick: async () => {
    try { await navigator.clipboard.writeText(sc.text); toast(`${sc.title} copied.`); } catch { toast("Couldn't copy. Select the text and copy it instead.", "error"); }
  } }, "Copy");
  const download = (kind) => {
    const esc = (x) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const blob = kind === "doc"
      ? new Blob([`<html><head><meta charset="utf-8"><title>${esc(sc.title)}</title></head><body style="font-family:Calibri,Arial,sans-serif;font-size:11pt;line-height:1.45">${sc.text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}</body></html>`], { type: "application/msword" })
      : new Blob([sc.text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = h("a", { href: url, download: `${fileBase}-SAMPLE.${kind}` });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };
  return h("div", { class: "stack draft-doc", id: `sample-contract${sfx}` },
    h("div", { class: "notice warn small", role: "note" }, icon("scale"), h("div", null, h("b", null, "Get this checked before use. "), sc.review_note)),
    h("div", { class: "row between" },
      h("div", null, h("b", null, sc.title), h("div", { class: "tiny muted" }, `${sc.placeholders.length} [bracketed] placeholder${sc.placeholders.length === 1 ? "" : "s"} to fill in`)),
      h("div", { class: "row" }, copyBtn,
        h("button", { class: "btn sm ghost", id: `download-contract-doc${sfx}`, onclick: () => download("doc") }, icon("download"), "Word"),
        h("button", { class: "btn sm ghost", id: `download-contract-txt${sfx}`, onclick: () => download("txt") }, icon("download"), "Text"))),
    sc.covers?.length ? h("div", null, h("div", { class: "small", u: "u-fw-600 u-mb-6" }, /\bcontract\b|agreement/i.test(sc.title) ? "This contract covers" : "This draft covers"), h("div", { class: "chips covers" }, sc.covers.map((c) => h("span", { class: "chip static" }, c)))) : null,
    h("pre", { class: "contract-text", tabindex: "0", "aria-label": sc.title }, sc.text));
}

function answerView(data) {
  const m = data.matter;
  const a = m.answer;
  const t = m.triage;
  const reload = reloadMatter(m.id);
  let n = 0;
  const sec = (title, body, id) => h("div", { class: "section", ...(id ? { id } : {}) }, h("h3", null, h("span", { class: "num" }, String(++n)), title), body);
  // Out of scope (Singapore MVP hiring): say so plainly. Nothing was assessed, reviewed or drafted, so no
  // contract clauses, upload prompts, sources, risk or confidence are shown.
  if (a.out_of_scope) {
    const answers = (t?.facts ?? []).filter((f) => !["legal_area", "country"].includes(f.key));
    const card = h("section", { class: "card ai-card", id: "ai-answer" },
      h("div", { class: "card-head" }, h("h2", null, "Not supported in this service")),
      h("div", { class: "card-body" }, h("div", { class: "notice warn", role: "note", id: "out-of-scope" }, icon("scale"), h("div", null, h("b", null, "This hire is outside the Singapore service. "), a.short_answer ?? a.executive_summary))),
      sec("Your answers", answers.length ? h("div", { class: "facts" }, answers.map((f) => h("div", { class: "fact" }, h("div", { class: "k" }, f.label), h("div", null, h("div", { class: "v" }, factValue(f))), h("span")))) : emptyInline("No answers were recorded.")),
      sec("Recommended next steps", h("ol", { class: "steps-list" }, a.next_steps.map((x) => h("li", null, x)))),
      sec("Disclaimer", h("p", { class: "small" }, a.disclaimer.startsWith(AI_DISCLAIMER) ? a.disclaimer : `${AI_DISCLAIMER} ${a.disclaimer}`)));
    return h("div", { class: "stack", u: "u-gap-18" }, card, decision(data));
  }
  const research = a.research;
  const facts = (t?.facts ?? []).filter((f) => !["legal_area", "country"].includes(f.key));
  const srcLabel = { document: "From your documents", description: "From your description", answer: "Your answer", customer: "Edited by you" };
  const clauses = a.contract_clauses?.length ? a.contract_clauses : null;
  const hiring = !!a.sample_contract || !!a.compliance_checklist?.length;
  const extraDocs = a.additional_documents ?? (t?.document_request?.documents ?? []).filter((d) => !d.received).map((d) => d.label);
  const newDocs = data.documents.filter((d) => !a.supporting_documents.some((s) => s.id === d.id));
  const canUpload = !m.ticket_id && m.status !== "processing";
  const openUpload = () => $("#documents input[type=file][multiple]")?.click();
  const rerunBtn = h("button", { class: "btn ai", id: "rerun-analysis", onclick: () => busy(rerunBtn, async () => { await api(`/matters/${m.id}/analyse`, { body: {} }); toast("Analysis updated with your new documents."); await reload(); }) }, icon("spark"), "Re-run analysis");

  const answerCard = h("section", { class: "card ai-card", id: "ai-answer" },
    h("div", { class: "card-head" }, layerTag("ai"), h("h2", null, a.provenance.engine === "rules" ? "Analysis" : "AI Analysis"),
      h("div", { class: "right" }, h("span", { class: `prov ${a.provenance.engine === "rules" ? "" : "real"}` }, provLabel(a.provenance)), research ? h("span", { class: "prov" }, researchLabel(research)) : null, h("span", { class: "tiny muted nowrap" }, day(a.generated_at)))),
    h("div", { class: "card-body" }, disclaimerBanner(),
      h("div", { class: "row wrap", u: "u-mt-10" }, h("a", { class: "btn sm at-soft", href: "#ai-recommendation", onclick: (e) => { e.preventDefault(); const t = $("#ai-recommendation"); t?.scrollIntoView({ behavior: scrollBehavior(), block: "start" }); $("#consult-attorney", t)?.focus({ preventScroll: true }); } }, icon("scale"), a.attorney_recommended ? "Recommended: consult an attorney" : "Consult an attorney"), h("span", { class: "tiny muted" }, "Jump to the recommendation and next step"))),
    h("div", { class: "card-body answer-hero" },
      h("div", { u: "u-flex-1-1-360" }, h("div", { class: "label" }, "Matter summary"), h("p", { class: "summary" }, withCites(a.executive_summary))),
      h("div", { class: "row meters" }, meter("Risk level", a.risk.level, a.risk.score, "risk"), meter("AI confidence", a.confidence.level, a.confidence.score, "conf"))),
    h("div", { class: "card-body" }, h("dl", { class: "issue-grid" },
      h("div", null, h("dt", null, "Identified legal issue"), h("dd", null, cap(t?.document_request?.issue_label ?? `${a.matter_overview.find((o) => o.label === "Legal area")?.value ?? ""} matter`))),
      h("div", null, h("dt", null, "Legal area"), h("dd", null, t?.legal_area_label ?? "—")),
      h("div", null, h("dt", null, "Country"), h("dd", null, t?.country ?? "Not identified")),
      h("div", null, h("dt", null, "Jurisdiction"), h("dd", null, t?.jurisdiction ?? t?.country ?? "Not identified")),
      h("div", null, h("dt", null, "Matter type"), h("dd", null, cap(human(t?.matter_type ?? "")))),
      h("div", null, h("dt", null, "Urgency"), h("dd", null, cap(t?.urgency ?? "—"))))),
    newDocs.length && canUpload ? h("div", { class: "card-body" }, h("div", { class: "notice ai", id: "rerun-notice" }, icon("spark"), h("div", { u: "u-flex-1" }, h("b", null, `${newDocs.length} new document${newDocs.length === 1 ? "" : "s"} since this analysis. `), "Run it again to include ", newDocs.map((d) => d.filename).join(", "), "."), rerunBtn)) : null,
    hiring && a.short_answer ? sec("Short answer", h("p", { class: "short-answer", id: "short-answer" }, a.short_answer)) : null,
    sec("Relevant facts extracted", facts.length ? h("div", { class: "facts" }, facts.map((f) => h("div", { class: "fact" }, h("div", { class: "k" }, f.label), h("div", null, h("div", { class: "v" }, factValue(f)), h("div", { class: "src" }, srcLabel[f.source] ?? ""), factExcerpt(f)), h("span")))) : emptyInline("No specific facts were extracted. Upload the relevant documents for a more specific analysis.")),
    hiring && a.engagement_options ? sec("Ways to engage", engagementTable(a.engagement_options)) : null,
    hiring ? sec(a.engagement_options || t?.document_request?.issue === "hiring" ? "Compliance checklist" : "Points to check", a.compliance_checklist?.length ? complianceList(a.compliance_checklist) : emptyInline("No points were identified.")) : null,
    hiring && a.sample_contract ? sec(a.sample_contract.section ?? "Sample contract", sampleContractView(a.sample_contract)) : null,
    ...(hiring ? (a.additional_drafts ?? []).map((d, i) => sec(d.section ?? "Draft", sampleContractView(d, i + 1))) : []),
    hiring ? null : sec("Important contract clauses", clauses
      ? h("div", { class: "clauses" }, clauses.map((c) => h("div", { class: "clause" }, h("div", { class: "row between" }, h("b", null, c.title, c.clause ? h("span", { class: "muted small" }, ` · ${c.clause}`) : null), h("span", { class: `pill ${c.severity === "high" || c.severity === "critical" ? "risk" : c.severity === "medium" ? "warn" : "plain"}` }, cap(c.severity))), h("div", { class: "small muted" }, c.issue))))
      : a.contract_review ? (a.contract_review.top_issues.length ? h("ul", null, a.contract_review.top_issues.map((i) => h("li", null, i))) : h("div", { class: "notice small" }, icon("alert"), h("span", null, h("b", null, "No issues detected by the automatic checks. "), "That is not a clean bill of health: the checks cover common clauses only. Have an attorney read the contract before you sign.")))
      : h("div", { class: "row" }, emptyInline("No contract was reviewed for this matter. Upload the agreement to have its clauses checked."), canUpload ? h("button", { class: "btn sm ai-soft", onclick: openUpload }, icon("upload"), "Upload agreement") : null)),
    sec("Potential legal risks", h("div", { class: "stack" }, h("div", { class: "row" }, riskPill(LEVEL3(a.risk.level)), h("span", { class: "small muted" }, "How serious the matter is, separate from how sure the analysis is.")), h("ul", null, a.risk.reasons.map((r) => h("li", null, r))), research?.changing_law?.length ? h("div", { class: "notice warn small" }, icon("clock"), h("div", null, h("b", null, "Changing law. "), research.changing_law.map((c) => c.message).join(" "))) : null)),
    sec("Important findings", a.legal_findings.length ? a.legal_findings.map((f) => h("div", null, h("div", { class: "small muted", u: "u-mb-6" }, f.jurisdiction), h("ul", null, f.points.map((p) => h("li", null, p.text, p.citations.map((c) => h("span", { class: "cite" }, String(c)))))))) : h("p", { class: "muted" }, research?.interpretation || "No verified legal research was available for this matter, so no findings are stated. The limitations below explain why.")),
    sec("Recommended next steps", h("ol", { class: "steps-list" }, a.next_steps.map((s) => h("li", null, withCites(s))))),
    a.knowledge_note ? sec("Singapore knowledge base", h("div", { class: "stack", id: "sg-knowledge" },
      h("div", { class: `notice small ${a.knowledge_sources?.length ? "ai" : "warn"}` }, a.knowledge_note),
      (a.knowledge_sources ?? []).map((k) => h("div", { class: "law" }, h("span", { class: "cite", u: "u-ws-nowrap" }, k.ref), h("div", null,
        h("div", { u: "u-fw-600" }, k.title),
        h("div", { class: "small muted" }, k.basis, k.section ? ` · ${k.section}` : ""),
        h("div", { class: "tiny muted" }, k.document, " · ", k.status, " · ", h("a", { href: k.url, target: "_blank", rel: "noopener noreferrer", class: "source-link" }, "Source"))))))) : null,
    sec("Sources and citations", a.applicable_laws.length ? h("div", null, a.applicable_laws.map((l) => h("div", { class: "law" }, h("span", { class: "cite" }, String(l.n)), h("div", null, h("div", { u: "u-fw-600" }, l.citation), h("div", { class: "small muted" }, `${l.title} · ${human(l.source_type)} · ${l.jurisdiction}`), l.url ? h("a", { class: "tiny", href: l.url, target: "_blank", rel: "noopener noreferrer" }, "Official source") : h("span", { class: "tiny faint" }, "No link available")), h("div", { class: "tiny muted nowrap" }, human(l.status), l.last_verified_on ? ` · ${research?.provenance.engine === "sample-data" ? "library date" : "retrieved"} ${l.last_verified_on}` : ""))),
      research?.provenance.engine === "sample-data" ? h("p", { class: "tiny muted" }, "These come from a sample legal library used for demonstration. They have not been verified against official sources.") : null)
      : emptyInline("No sources were found for this jurisdiction and legal area. Pynk Counsel only cites sources it can link to, so none are listed.")),
    sec("AI confidence", h("div", { class: "stack" }, h("div", { class: "row" }, confPill(a.confidence.level), h("span", { class: "small muted" }, "How well the analysis is supported by sources and facts.")), h("ul", null, a.confidence.reasons.map((r) => h("li", null, r))),
      research?.provenance.engine === "sample-data" ? h("p", { class: "tiny muted" }, "Sources here come from a sample library for demonstration, so “verified” above means checked against that library, not against official sources.") : null)),
    hiring ? null : sec("Additional documents required", extraDocs.length
      ? h("div", { class: "stack" }, h("ul", null, extraDocs.map((d) => h("li", null, cap(d)))), canUpload ? h("div", null, h("button", { class: "btn sm ai-soft", id: "upload-additional", onclick: openUpload }, icon("upload"), "Upload documents")) : null)
      : h("p", { class: "small muted" }, "None. The AI had the documents it asked for.")),
    sec("Limitations", h("ul", null, a.limitations.map((l) => h("li", null, l)))),
    sec("Disclaimer", h("p", { class: "small" }, a.disclaimer.startsWith(AI_DISCLAIMER) ? a.disclaimer : `${AI_DISCLAIMER} ${a.disclaimer}`)));

  return h("div", { class: "stack", u: "u-gap-18" },
    answerCard,
    h("div", { class: "split" }, decision(data), documentsPanel(data, reload)));
}

function decision(data) {
  const m = data.matter;
  const a = m.answer;
  const t = m.triage;
  if (data.ticket) {
    const tk = data.ticket;
    return h("section", { class: "card at-card" }, h("div", { class: "card-body row between" }, h("div", null, layerTag("at"), h("h2", { u: "u-m-8-0-4" }, `Attorney consultation ${tk.ticket.number}`), h("p", { class: "muted small" }, `${tk.attorney?.name ?? ""} · `, statusPill(tk.status))), h("a", { class: "btn at", href: `#/tickets/${tk.ticket.id}` }, "Open conversation", icon("arrow"))));
  }
  if (data.pending) {
    const p = data.pending;
    const go2 = h("button", { class: "btn at", id: "resume-payment", onclick: () => payDialog(p.ticket, p.quote) }, "Continue to payment");
    return h("section", { class: "card at-card" }, h("div", { class: "card-body row between" }, h("div", null, layerTag("at"), h("h2", { u: "u-m-8-0-4" }, "Confirm payment to start your consultation"), h("p", { class: "muted small" }, `${p.attorney} · written opinion within ${p.quote.sla_hours} hours of confirmation`)), go2));
  }
  const area = (t?.legal_area_label ?? "legal").toLowerCase();
  const message = a.attorney_message ?? (a.attorney_recommended ? `Based on the issues identified in this matter, I recommend consulting a qualified ${area} attorney${t?.country ? ` in ${t.country}` : ""} for further guidance.` : null);
  const host = h("div", { id: "attorney-flow" });
  const consultBtn = h("button", { class: message ? "btn at" : "btn at-soft", id: "consult-attorney", onclick: () => busy(consultBtn, () => attorneyFlow(m, host)) }, icon("scale"), "Consult an Attorney");
  const saveBtn = h("button", { class: "btn ghost", id: "continue-ai", disabled: m.saved, onclick: () => busy(saveBtn, async () => { await api(`/matters/${m.id}/save`, { body: {} }); toast("Saved to My Matters."); GLD.renderRoute(); }) }, m.saved ? [icon("check"), "Saved to My Matters"] : "Save to My Matters");
  return h("div", { class: "stack", u: "u-gap-18 u-minw-0" },
    h("section", { class: `card ai-rec ${message ? "recommend" : ""}`, id: "ai-recommendation" },
      h("div", { class: "card-body rec" },
        h("div", { class: "avatar ai", "aria-hidden": "true" }, "AI"),
        h("div", { u: "u-flex-1 u-minw-0" },
          h("div", { class: "row", u: "u-mb-6" }, layerTag("ai"), h("h2", { class: "tiny muted", u: "u-fs-12 u-fw-500" }, "AI recommendation")),
          h("p", { class: "rec-text" }, message ?? "Based on this analysis, you can act on the next steps yourself. If you would still like a qualified attorney's view, you can consult one."),
          message && a.attorney_reasons.length ? h("ul", { class: "small muted", u: "u-m-0-0-12" }, a.attorney_reasons.map((r) => h("li", null, r))) : null,
          h("div", { class: "row" }, consultBtn, saveBtn),
          h("p", { class: "tiny muted", u: "u-mt-10" }, "You'll see attorneys matched to this matter's jurisdiction and legal area. Nothing is shared with an attorney until you confirm.")))),
    host);
}

async function attorneyFlow(m, host, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  const r = await api(`/matters/${m.id}/attorneys${qs ? `?${qs}` : ""}`);
  clear(host);
  const countries = [...new Set([r.matter_country, ...r.countries])];
  const countrySel = h("select", { class: "select", id: "match-country", "aria-label": "Country" }, countries.map((c) => h("option", { value: c, selected: c === r.country }, c === r.matter_country ? `${c} (this matter)` : c)));
  const regionSel = h("select", { class: "select", id: "match-region", "aria-label": "Region" }, h("option", { value: "" }, "All regions"), r.regions.map((x) => h("option", { value: x, selected: x === r.region }, x)));
  const refresh = (region) => attorneyFlow(m, host, { country: countrySel.value, region }).catch((e) => toast(e.message, "error"));
  countrySel.onchange = () => refresh("");
  regionSel.onchange = () => refresh(regionSel.value);
  const quoteHost = h("div", { id: "engagement" });
  let chosen = null;
  const cards = r.recommendations.map((a) => {
    const sel = h("button", { class: "btn at-soft sm", onclick: () => busy(sel, async () => {
      chosen?.classList.remove("selected");
      chosen = el; el.classList.add("selected");
      const q = await api(`/matters/${m.id}/quote`, { body: { attorney_id: a.attorney_id } });
      clear(quoteHost).append(engagementCard(q, a));
      quoteHost.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
    }) }, "Select attorney");
    const avail = { available: ["ok", "Available now"], limited: ["warn", "Limited availability"], unavailable: ["risk", "Unavailable"] }[a.availability] ?? ["plain", human(a.availability)];
    const el = h("div", { class: "lawyer", "data-attorney": a.attorney_id },
      h("div", { class: "lawyer-top" },
        h("div", { class: "avatar at lg", "aria-hidden": "true" }, initials(a.name)),
        h("div", { u: "u-flex-1 u-minw-0" }, h("div", { class: "name" }, a.name), h("div", { class: "tiny muted" }, a.qualification ?? a.headline)),
        h("div", { class: "match", title: "How well this attorney matches your matter" }, h("b", null, `${a.score}%`), h("span", null, "match"))),
      a.sample ? samplePill("Sample profile · demo") : null,
      h("dl", { class: "lawyer-facts" },
        h("dt", null, "Location"), h("dd", null, [a.regions.join(", "), a.countries.join(", ")].filter(Boolean).join(", ")),
        h("dt", null, "Admitted in"), h("dd", null, (a.jurisdictions.length ? a.jurisdictions : a.countries).join(", ")),
        h("dt", null, "Experience"), h("dd", null, a.years_experience != null ? `${a.years_experience} years in practice` : "Not stated"),
        h("dt", null, "Availability"), h("dd", null, h("span", { class: `pill ${avail[0]}` }, avail[1])),
        h("dt", null, "Languages"), h("dd", null, a.languages.join(", "))),
      h("div", { class: "row wrap" }, a.practice_areas.map((p) => h("span", { class: "pill at plain" }, p))),
      h("ul", { class: "tiny muted reasons" }, a.reasons.map((x) => h("li", null, x))),
      h("div", null, sel));
    return el;
  });
  const anySample = r.recommendations.some((a) => a.sample);
  host.append(h("section", { class: "card at-card", id: "attorney-matches" },
    h("div", { class: "card-head" }, layerTag("at"), h("h2", null, "Attorneys matched to your matter"), h("span", { class: "sub" }, `${r.legal_area} · ranked by jurisdiction, region, expertise, experience and availability`)),
    h("div", { class: "card-body stack" },
      h("div", { class: "match-filters" },
        h("label", { class: "field" }, h("span", null, "Country"), countrySel),
        h("label", { class: "field" }, h("span", null, "Region"), regionSel),
        h("div", { class: "tiny muted", u: "u-as-end u-pb-8" }, `${r.recommendations.length} match${r.recommendations.length === 1 ? "" : "es"}`)),
      anySample ? h("div", { class: "notice small" }, icon("flag"), h("span", null, h("b", null, "Sample profiles for demonstration. "), "These attorneys and their credentials are illustrative. They are not real lawyers.")) : null,
      cards.length ? h("div", { class: "lawyer-grid" }, cards) : emptyInline(`No attorney is available for ${r.legal_area.toLowerCase()} in ${r.country}${r.region ? ` (${r.region})` : ""} yet. Try all regions or another country. Pynk Counsel operations have been notified.`, "at"),
      quoteHost)));
  host.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  $("h2", host)?.setAttribute("tabindex", "-1");
  $("h2", host)?.focus({ preventScroll: true });
}

/** What the chosen attorney will do, and the fixed fee, before the client accepts. */
function engagementCard(q, a) {
  // No price set for this service: it is free for now, so accepting starts the consultation directly.
  const accept = q.free
    ? h("button", { class: "btn at lg", id: "accept-quote", onclick: () => busy(accept, async () => { const r = await api(`/quotes/${q.id}/accept`, { body: {} }); toast("Your attorney consultation has started. It is free for now."); await GLD.refreshMe(); go(`#/tickets/${r.ticket.id}`); }) }, "Start consultation (free for now)", icon("arrow"))
    : h("button", { class: "btn at lg", id: "accept-quote", onclick: () => busy(accept, async () => { const r = await api(`/quotes/${q.id}/accept`, { body: {} }); payDialog(r.ticket, q); }) }, "Continue to secure payment", icon("arrow"));
  return h("div", { class: "quote", id: "quote" },
    h("div", { class: "qhead" }, h("div", null, h("div", { class: "small muted" }, "Your consultation"), h("div", { u: "u-fw-600" }, `${a.name} · ${human(q.escalation_quote.matter_type)}`))),
    h("div", { class: "qbody" },
      h("div", null, h("div", { class: "label" }, "What the attorney will do"), h("p", { class: "small" }, q.scope)),
      q.free ? null : h("div", { class: "line-item total", id: "quote-fee" }, h("span", null, "Fixed fee, incl. tax"), h("span", null, money(q.total_minor, q.currency))),
      h("div", { class: "row small muted" }, icon("clock"), `Written opinion within ${q.sla_hours} hours of confirmation · offer valid until ${day(q.valid_until)}`),
      q.free ? h("div", { class: "notice at small", id: "free-notice" }, h("span", null, h("b", null, "Free for now. "), "No price is set for this service yet, so you won't be charged and no payment is requested. The attorney sees your matter and documents once you start.")) : null,
      q.free ? null : h("div", { class: "notice small" }, icon("lock"), "The attorney sees your matter and documents only after you pay. Nothing is charged until you confirm the payment on the next step."),
      h("div", null, accept)));
}

function payDialog(ticket, quote) {
  const err = h("div");
  const pay = h("button", { class: "btn at", id: "pay-now" }, `Pay ${money(quote.total_minor, quote.currency)}`);
  // The sandbox "declined" outcome is offered only where the server allows it (never in production).
  const outcomes = GLD.state.meta?.payments?.outcome_selectable !== false;
  const decline = outcomes ? h("button", { class: "btn ghost", id: "pay-decline" }, "Simulate a declined payment") : null;
  const cancelPay = h("button", { class: "btn ghost", type: "button", onclick: () => dlg.close() }, "Cancel");
  const dlg = modal("Confirm and pay", h("div", { class: "stack" },
    GLD.state.meta?.payments?.mode === "disabled"
      ? h("div", { class: "notice warn small" }, icon("card"), h("div", null, h("b", null, "Online payment is not available yet. "), "No payment provider is configured. Please contact Pynk Counsel support to arrange payment."))
      : h("div", { class: "notice warn small" }, icon("card"), h("div", null, h("b", null, "Sandbox payment. "), "No real money moves and no card details are collected. A live provider would open its own secure checkout here.")),
    h("div", { class: "line-item total", u: "u-bt-0" }, h("span", null, `Consultation ${ticket.number}, incl. tax`), h("span", null, money(quote.total_minor, quote.currency))),
    err), decline ? [cancelPay, decline, pay] : [cancelPay, pay], { focus: null });
  dlg.el.querySelector("h2")?.focus();
  const run = (btn, scenario) => busy(btn, async () => {
    clear(err);
    const r = await api(`/tickets/${ticket.id}/pay`, { body: { scenario } });
    if (r.payment.status === "succeeded") { dlg.close(); toast("Payment received. Your attorney consultation has started."); await GLD.refreshMe(); go(`#/tickets/${ticket.id}`); }
    else err.append(errorBox(new Error(`${r.payment.failure_reason} Your consultation stays pending until payment succeeds; you can try again.`)));
  });
  pay.onclick = () => run(pay, "succeed");
  if (decline) decline.onclick = () => run(decline, "decline");
  if (GLD.state.meta?.payments?.mode === "disabled") pay.disabled = true;
}

// ---------------------------------------------------------------- my matters
route("matters", async () => {
  const rows = await api("/matters");
  const q = h("input", { class: "input", type: "search", placeholder: "Filter matters", u: "u-maxw-260", "aria-label": "Filter matters" });
  const host = h("div");
  const count = h("span", { class: "sub", "aria-live": "polite" });
  const draw = () => {
    const f = q.value.trim().toLowerCase();
    const list = rows.filter((m) => !f || `${m.title} ${m.number} ${m.legal_area} ${m.country}`.toLowerCase().includes(f));
    count.textContent = f ? `${list.length} of ${rows.length} matters` : `${rows.length} matter${rows.length === 1 ? "" : "s"}`;
    clear(host).append(list.length ? table([
      { label: "Matter", render: (m) => h("div", null, h("div", { class: "t-title" }, m.title), h("div", { class: "tiny muted" }, `${m.number} · via ${m.channel}`)) },
      { label: "Area", render: (m) => m.legal_area ? h("span", { class: "pill ai" }, m.legal_area) : "—" },
      { label: "Jurisdiction", render: (m) => m.country ?? "—" },
      { label: "Status", render: (m) => statusPill(m.status) },
      { label: "Risk", render: (m) => riskPill(m.risk) },
      { label: "Updated", render: (m) => h("span", { class: "small muted nowrap" }, ago(m.updated_at)) },
    ], list, (m) => go(`#/ai/${m.id}`), { rowLabel: (m) => `Open ${m.title}` }) : empty(rows.length ? "No matching matters" : "No matters yet", rows.length ? `Nothing matches “${q.value.trim()}”.` : "Start a legal matter to see it here.", rows.length ? h("button", { class: "btn sm", type: "button", onclick: () => { q.value = ""; draw(); q.focus(); } }, "Clear filter") : h("a", { class: "btn ai", href: "#/ai" }, "Start a legal matter")));
  };
  q.oninput = draw;
  draw();
  return h("div", null, pageHead("My Matters", "Every matter, its AI answer and any attorney ticket, linked by matter ID.", h("a", { class: "btn ai", href: "#/ai" }, icon("plus"), "New matter")), h("section", { class: "card" }, h("div", { class: "card-head" }, q, count), host));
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
  const q = h("input", { class: "input", type: "search", placeholder: "Search documents (full text)", u: "u-maxw-320", "aria-label": "Search documents" });
  const listHost = h("div");
  const count = h("span", { class: "sub", "aria-live": "polite" });
  const file = h("input", { type: "file", class: "sr-only", tabindex: "-1", "aria-hidden": "true", id: "vault-file", accept: GLD.UPLOAD_ACCEPT, onchange: async () => {
    try { const f = file.files[0]; const text = await readTextFile(f); await api("/documents", { body: { title: f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "), filename: f.name, text, mime_type: f.type || "text/plain" } }); toast("Uploaded and encrypted."); GLD.renderRoute(); }
    catch (e) { toast(e.message, "error"); }
  } });
  const draw = (rows, term = "") => { count.textContent = term ? `${rows.length} of ${docs.length} documents` : `${docs.length} document${docs.length === 1 ? "" : "s"}`; clear(listHost).append(rows.length ? table([
    { label: "Document", render: (d) => h("div", null, h("div", { class: "t-title" }, d.title), h("div", { class: "tiny muted" }, d.filename)) },
    { label: "Type", render: (d) => h("span", { class: "pill plain" }, GLD.state.meta?.doc_kinds?.[d.doc_type] ?? human(d.doc_type)) },
    { label: "Key terms", render: (d) => h("span", { class: "small muted" }, [d.terms.governing_law && `Law: ${d.terms.governing_law}`, d.terms.renewal_date && `Renews ${day(d.terms.renewal_date)}`, d.terms.liability_cap && "Liability cap"].filter(Boolean).join(" · ") || "—") },
    { label: "Shared", render: (d) => d.shared_with_attorneys.length ? h("span", { class: "pill at" }, `${d.shared_with_attorneys.length} attorney`) : h("span", { class: "tiny muted" }, "Organisation only") },
    { label: "Added", render: (d) => h("span", { class: "small muted nowrap" }, day(d.created_at)) },
  ], rows, (d) => openDocument(d.id), { rowLabel: (d) => `Open ${d.title}` }) : term ? empty("No matching documents", `Nothing in your vault matches “${term}”.`, h("button", { class: "btn sm", type: "button", onclick: () => { q.value = ""; draw(docs); q.focus(); } }, "Clear search"), { icon: "search" }) : empty("No documents yet", "Upload contracts, letters and policies to search them and track renewals.", null, { icon: "doc" })); };
  let timer;
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(async () => { const term = q.value.trim(); draw(await api(`/documents${term ? `?q=${encodeURIComponent(term)}` : ""}`), term); }, 220); };
  draw(docs);
  return h("div", null,
    pageHead("Document Vault", "Your organisation's legal record: encrypted documents, extracted terms, renewal alerts and attorney opinions.", [file, h("button", { class: "btn ai", onclick: () => file.click() }, icon("upload"), "Upload document")]),
    h("div", { class: "split" },
      h("section", { class: "card" }, h("div", { class: "card-head" }, q, count), listHost),
      h("div", { class: "stack" },
        card("Renewal & expiry alerts", alerts.length ? h("div", { class: "stack" }, alerts.map((a) => h("div", { class: "row between" }, h("div", null, h("div", { class: "small", u: "u-fw-600" }, a.title), h("div", { class: "tiny muted" }, `${a.label} · ${day(a.date)}`)), h("span", { class: `pill ${a.days <= 30 ? "warn" : "plain"}` }, `${a.days} d`)))) : emptyInline("No renewals or expiries in the next 120 days.")),
        card("Legal record: opinions & advice", records.length ? h("div", { class: "stack" }, records.map((r) => h("div", null, h("div", { class: "small", u: "u-fw-600" }, r.title), h("div", { class: "tiny muted" }, `${human(r.source_type)}${r.advised_by ? ` · ${r.advised_by}` : ""} · ${day(r.created_at)}`), r.summary ? h("p", { class: "small", u: "u-mt-4" }, r.summary) : null))) : emptyInline("Final attorney opinions are saved here automatically.", "at"), { kind: "at" }))));
}, { role: "customer", title: "Document Vault" });

// ---------------------------------------------------------------- messages: attorney conversations (customer)
route("messages", async () => {
  const tickets = await api("/tickets");
  return h("div", null,
    pageHead("Messages", "Your conversations with attorneys on your matters. Every message, document and opinion stays with the matter."),
    h("div", { class: "notice ai", u: "u-mb-16" }, icon("spark"), h("span", { class: "small" }, "An attorney consultation starts from an AI analysis that recommends one. Open a matter's analysis and choose “Consult an Attorney”.")),
    h("section", { class: "card at-card" }, h("div", { class: "card-head" }, layerTag("at"), h("h2", null, "Attorney conversations")),
      tickets.length ? table([
        { label: "Matter", render: (t) => h("div", null, h("div", { class: "t-title" }, t.matter.title), h("div", { class: "tiny muted" }, `${t.ticket.number} · matter ${t.matter.number}`)) },
        { label: "Attorney", render: (t) => t.attorney ? h("div", { class: "row" }, h("span", null, t.attorney.name), t.attorney.sample ? samplePill() : null) : "—" },
        { label: "Status", render: (t) => statusPill(t.status) },
        { label: "Response time", render: (t) => slaText(t) },
      ], tickets, (t) => go(`#/tickets/${t.ticket.id}`), { rowLabel: (t) => `Open ${t.ticket.number}, ${t.matter.title}` }) : empty("No conversations yet", "When an AI analysis recommends an attorney and you consult one, the conversation appears here.", h("a", { class: "btn ai-soft", href: "#/matters" }, "Go to My Matters"), { kind: "at", icon: "chat" })));
}, { role: "customer", title: "Messages" });

// Old links (notifications, bookmarks) to the former attorney page land on Messages.
route("attorneys", async () => { location.replace("#/messages"); return h("div"); }, { role: "customer", title: "Messages" });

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

/** The ticket's messages. A log region, so new messages are announced without moving focus. */
function threadView(v) {
  return h("div", { class: "thread", id: "thread", role: "log", "aria-label": "Messages" }, v.messages.length ? v.messages.map((m) => h("div", { class: `tmsg ${m.kind === "system" ? "system" : m.kind === "info_request" ? "info" : ""}` },
    h("div", { class: `avatar ${m.author_role === "attorney" ? "at" : ""}`, "aria-hidden": "true" }, m.author_role === "system" ? "G" : initials(m.author_name)),
    h("div", null, h("div", { class: "head" }, h("b", null, m.author_name), m.kind === "info_request" ? h("span", { class: "pill warn" }, "Information requested") : null, h("span", { class: "tiny muted" }, when(m.at))), h("div", { class: "body" }, m.body)))) : h("p", { class: "muted small" }, v.status === "payment_pending" ? "The conversation opens once payment is confirmed." : "No messages yet."));
}

function ticketPage(v) {
  const role = GLD.state.me.user.role;
  const t = v.ticket;
  // The assigned lawyer confirms confidentiality and no conflict of interest before the matter opens.
  if (role === "attorney" && v.acknowledgement?.required) return acknowledgementPage(v);
  const active = ["open", "in_progress", "awaiting_client"].includes(v.status);
  const refresh = (nv) => clear($("#page")).append(ticketPage(nv));
  // Resolves true when the action succeeded (busy() reports any error).
  const act = (btn, path, body) => busy(btn, async () => { refresh(await api(`/tickets/${t.id}/${path}`, { body: body || {} })); return true; });
  watchTicket(v, refresh);

  const thread = threadView(v);
  const canPost = active && role !== "admin";
  const box = h("textarea", { class: "textarea", id: "ticket-message", name: "body", placeholder: role === "attorney" ? "Message the client…" : "Message your attorney…", u: "u-minh-70", "aria-label": "Message" });
  const send = h("button", { class: "btn dark", id: "send-message", onclick: () => (box.value.trim() ? act(send, "messages", { body: box.value.trim() }) : fieldError(box, "Type a message first.")) }, icon("send"), "Send");
  const file = h("input", { type: "file", class: "sr-only", tabindex: "-1", "aria-hidden": "true", accept: GLD.UPLOAD_ACCEPT, onchange: async () => {
    try { const f = file.files[0]; const text = await readTextFile(f); refresh(await api(`/tickets/${t.id}/attachments`, { body: { title: f.name.replace(/\.[^.]+$/, ""), filename: f.name, text } })); toast("Document shared in the ticket."); }
    catch (e) { toast(e.message, "error"); }
  } });
  const composer = canPost ? h("div", { class: "chat-input", u: "u-fdir-column" }, box, h("div", { class: "row between" }, h("div", { class: "row" }, h("button", { class: "btn ghost sm", onclick: () => file.click() }, icon("upload"), "Share a document"), file), send)) : null;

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
      actions.push(h("button", { class: "btn", id: "request-info", onclick: () => textDialog("Request information", "The SLA pauses until the client replies.", "Send request", (body, btn) => act(btn, "request-info", { body }), { label: "What do you need from the client?", name: "body" }) }, "Request information"));
      actions.push(h("button", { class: "btn at", id: "deliver-opinion", onclick: () => opinionDialog(t, refresh) }, "Deliver final opinion"));
    }
  }
  if (role === "admin") {
    if (active) actions.push(h("button", { class: "btn sm", id: "reassign-ticket", onclick: () => reassignDialog(t, refresh, v.matter.country) }, "Reassign"));
    if (v.status === "resolved") { const b = h("button", { class: "btn sm danger", id: "admin-close-ticket", onclick: async () => { if (await confirmDialog({ title: `Close ticket ${t.number}?`, body: "The ticket is closed for the client and the attorney. Messages and documents stay in the record, but nobody can post or raise a dispute on it afterwards.", confirm: "Close ticket", danger: true })) act(b, "close"); } }, "Close ticket"); actions.push(b); }
  }

  const ai = v.ai;
  return h("div", null,
    pageHead(v.matter.title, null, h("div", { class: "row wrap" }, statusPill(v.status), h("span", { class: "pill plain mono" }, t.number), slaText(v))),
    v.status === "awaiting_client" && role === "customer" ? h("div", { class: "notice warn", u: "u-mb-14" }, icon("flag"), h("span", { class: "small" }, "Your attorney needs more information. Reply below; the SLA restarts when you do.")) : null,
    v.status === "awaiting_client" && role === "attorney" ? h("div", { class: "notice", id: "awaiting-client", u: "u-mb-14" }, icon("clock"), h("span", { class: "small" }, h("b", null, "Waiting for the client. "), "You asked for more information, so the SLA clock is paused. You'll be notified when the client replies, and the clock restarts then. You can still send a message below.")) : null,
    role === "admin" && (v.documents.length || v.opinion) ? h("div", { class: "notice", id: "confidential-notice", u: "u-mb-14" }, icon("lock"), h("span", { class: "small" }, h("b", null, "Confidential client information. "), "Open documents only when you need to. Your access is recorded in the audit log.")) : null,
    v.status === "payment_pending" ? h("div", { class: "notice warn", u: "u-mb-14" }, icon("card"), h("span", { class: "small" }, "This ticket is not active until payment succeeds. The attorney can't see it yet.")) : null,
    role === "admin" && v.needs_reassignment ? h("div", { class: "notice warn", id: "needs-reassignment", u: "u-mb-14" }, icon("flag"), h("span", { class: "small" }, v.needs_reassignment)) : null,
    h("div", { class: "split" },
      h("div", { class: "stack" },
        v.opinion ? h("div", { class: "opinion", id: "opinion" }, h("div", { class: "row" }, layerTag("at"), h("h2", null, "Final opinion"), h("span", { class: "tiny muted", u: "u-ml-auto" }, `${v.opinion.attorney_name} · ${when(v.opinion.issued_at)}`)), h("p", { u: "u-fw-600" }, v.opinion.summary), h("p", { u: "u-ws-pre-wrap" }, v.opinion.advice), v.opinion.caveats.length ? h("ul", { class: "small muted" }, v.opinion.caveats.map((c) => h("li", null, c))) : null, h("p", { class: "tiny muted" }, "Saved to the customer's legal record (Document Vault).")) : null,
        h("section", { class: "card at-card" }, h("div", { class: "card-head" }, h("h2", null, "Conversation"), h("span", { class: "sub" }, "All communication stays in this ticket"), actions.length ? h("div", { class: "right ticket-actions" }, actions) : null), thread, composer)),
      h("div", { class: "stack" },
        card("Engagement", h("dl", { class: "kv" },
          h("dt", null, "Customer"), h("dd", null, `${v.customer.name}, ${v.customer.organisation}`),
          h("dt", null, "Attorney"), h("dd", null, v.attorney ? [v.attorney.name, v.attorney.sample ? " " : "", v.attorney.sample ? samplePill() : null] : "—"),
          h("dt", null, "Matter"), h("dd", null, `${v.matter.number} · ${v.matter.legal_area ?? ""} · ${v.matter.country ?? ""}`),
          v.quote && GLD.state.me.user.role !== "customer" ? [h("dt", null, "Fixed fee"), h("dd", null, v.quote.free ? "Free for now (no price set)" : `${money(v.quote.total_minor, v.quote.currency)} incl. tax`)] : null,
          v.quote ? [h("dt", null, "SLA"), h("dd", null, `${v.quote.sla_hours} hours`)] : null,
          h("dt", null, "Payment"), h("dd", null, v.payments.length ? [statusPill(v.payments.at(-1).status), h("div", { class: "tiny muted mono" }, v.payments.at(-1).reference)] : "—"),
          v.sla ? [h("dt", null, "Due"), h("dd", null, when(v.sla.due_at))] : null)),
        ai ? card("AI brief", h("div", { class: "stack" },
          h("div", { class: "notice warn small", id: "ai-brief-disclaimer", role: "note" }, icon("shield"), h("span", null, role === "customer" ? "AI-generated summary of your matter. Not legal advice, and not reviewed by your attorney." : "AI-generated from the client's description and documents. A starting point only: verify every fact and source before relying on it.")),
          h("p", { class: "small" }, withCites(ai.summary)),
          ai.facts.length ? h("div", null, h("div", { class: "label" }, "Facts"), h("ul", { class: "small", u: "u-m-4-0-0 u-pl-18" }, ai.facts.slice(0, 8).map((f) => h("li", null, f)))) : null,
          ai.laws.length ? h("div", null, h("div", { class: "label" }, "Research memo"), h("ul", { class: "small", u: "u-m-4-0-0 u-pl-18" }, ai.laws.map((l) => h("li", null, h("span", { class: "cite" }, String(l.n)), " ", l.citation))), ai.research_label ? h("div", { class: "tiny muted", u: "u-mt-4" }, ai.research_label) : null) : null), { kind: "ai", tag: layerTag("ai") }) : null,
        ai?.contract && (role === "attorney" || role === "admin") ? contractReviewCard(ai.contract) : null,
        ai && (role === "attorney" || role === "admin") ? sourceFeedbackCard(t.id) : null,
        card("Documents", v.documents.length ? h("div", { class: "stack" }, v.documents.map((d) => h("button", { class: "file-chip", u: "u-jc-flex-start", onclick: () => openDocument(d.id) }, icon("doc"), d.title))) : emptyInline("No documents yet.")),
        card("Timeline", h("div", { class: "timeline" }, v.history.map((x) => h("div", { class: `tl ${["open", "in_progress", "resolved", "closed"].includes(x.to) ? "at" : ""}` }, h("span", { class: "dot" }), h("div", null, h("div", { class: "small", u: "u-fw-600" }, STATUS_LABEL(x.to)), h("div", { class: "tiny muted" }, `${when(x.at)}${x.by ? ` · ${x.by}` : ""}${x.note ? ` · ${x.note}` : ""}`)))))),
        v.disputes.length ? card("Disputes", h("div", { class: "stack" }, v.disputes.map((d) => h("div", null, statusPill(d.status === "open" ? "pending" : "resolved"), h("p", { class: "small" }, d.reason), d.resolution ? h("p", { class: "small muted" }, `Resolution: ${d.resolution}`) : null)))) : null)));
}
/**
 * Lawyer feedback on a Singapore answer's knowledge-base sources (assigned attorney; admins read).
 * The form opens in a dialog so the ticket's automatic refresh leaves it alone.
 */
// The contract review the customer saw, for the assigned attorney (and admins): every finding with
// its guidance, so the attorney can check the automatic Singapore law checks against the contract.
const overallLabel = (o) => (!o || o === "none" ? "No risk identified" : `${human(o)} risk`);
const RECOMMENDATION = {
  no_issues_detected: ["No issues detected · not a full review", "plain"],
  negotiate: ["Negotiate before signing", "warn"],
  escalate_to_counsel: ["Attorney review needed before signing", "risk"],
};
function contractReviewCard(c) {
  const SOURCE = { agent: "Singapore law check (automatic, not lawyer-reviewed)", playbook: "GLD contract rules", local_law: "GLD local-law rules" };
  const sev = (x) => (x === "high" || x === "critical" ? "risk" : x === "medium" ? "warn" : "plain");
  return card("Contract review the client saw", h("div", { class: "stack" },
    h("div", { class: "row" }, h("span", { class: `pill ${sev(c.overall)}` }, overallLabel(c.overall)), h("span", { class: `pill ${RECOMMENDATION[c.recommendation]?.[1] ?? "plain"}` }, RECOMMENDATION[c.recommendation]?.[0] ?? human(c.recommendation))),
    h("p", { class: "small" }, c.summary),
    c.findings.length
      ? h("div", { class: "clauses" }, c.findings.map((x) => h("div", { class: "clause" },
          h("div", { class: "row between" }, h("b", null, x.title, x.clause ? h("span", { class: "muted small" }, ` · clause ${x.clause}`) : null), h("span", { class: `pill ${sev(x.severity)}` }, human(x.severity))),
          h("div", { class: "small" }, x.issue),
          x.guidance ? h("div", { class: "tiny muted", u: "u-mt-4" }, x.guidance) : null,
          x.source ? h("div", { class: "tiny muted" }, SOURCE[x.source] ?? x.source) : null)))
      : emptyInline("No issues were found in the contract."),
    h("div", { class: "tiny muted" }, "Automatic checks, not legal advice. Confirm each point against the contract before relying on it.")), { kind: "ai", tag: layerTag("ai") });
}

function sourceFeedbackCard(ticketId) {
  const host = h("div");
  const draw = async () => {
    let o;
    try { o = await api(`/tickets/${ticketId}/source-feedback`); } catch { host.remove(); return; }
    if (!o.applicable) { host.remove(); return; }
    const fb = o.feedback;
    const verdictOf = (id) => fb?.sources.find((x) => x.provision_id === id)?.verdict;
    const titleOf = (id) => o.catalogue.find((c) => c.id === id)?.title ?? id;
    const found = o.retrieval ? (o.retrieval.method === "agent" ? `Found by the research agent (${o.retrieval.engine})` : "Found by the keyword search") : null;
    const body = h("div", { class: "stack" },
      found ? h("div", { class: "tiny muted" }, found) : null,
      o.sources.length ? h("ul", { class: "small", u: "u-m-0 u-pl-18" }, o.sources.map((s) => {
        const v = verdictOf(s.provision_id);
        return h("li", null, h("span", { class: "cite" }, s.ref), " ", s.title, v ? h("span", { class: `pill ${v === "right" ? "ok" : "risk"}`, u: "u-ml-6" }, v === "right" ? "Right" : "Wrong") : null);
      })) : emptyInline("The answer cited no knowledge-base provision."),
      fb?.missing.length ? h("div", { class: "small" }, h("b", null, "Missing (added by the lawyer): "), fb.missing.map(titleOf).join("; ")) : null,
      fb ? h("p", { class: "tiny muted", u: "u-m-0" }, `Reviewed by ${fb.attorney_name}, ${when(fb.updated_at)}${fb.status === "disabled" ? " · switched off by an admin" : ""}. Used to guide similar questions.`) : null,
      o.editable ? h("button", { class: "btn sm", id: "review-sources", onclick: () => sourceFeedbackDialog(ticketId, o, draw) }, icon("check"), fb ? "Edit source review" : "Review sources") : (!fb ? emptyInline("Not reviewed by the lawyer yet.") : null));
    clear(host).append(card("Sources check", body, { kind: "ai", tag: layerTag("ai") }));
  };
  draw();
  return host;
}
function sourceFeedbackDialog(ticketId, o, done) {
  const fb = o.feedback;
  const radios = o.sources.map((s) => {
    const v = fb?.sources.find((x) => x.provision_id === s.provision_id)?.verdict ?? "";
    const name = `v-${s.provision_id}`;
    const opt = (val, label) => h("label", { class: "row", u: "u-gap-4" }, h("input", { type: "radio", name, value: val, checked: v === val }), label);
    return { id: s.provision_id, el: h("fieldset", { class: "field row between", "data-field": name, u: "u-gap-10 u-p-6-0 u-border-bottom-1-solid-line" }, h("legend", { class: "sr-only" }, `${s.ref} ${s.title}`), h("div", { class: "small", "aria-hidden": "true" }, h("span", { class: "cite" }, s.ref), " ", s.title), h("div", { class: "row small", u: "u-gap-12" }, opt("right", "Right"), opt("wrong", "Wrong"))) };
  });
  const missing = [...(fb?.missing ?? [])];
  const chips = h("div", { class: "row", u: "u-fwrap-wrap u-gap-6" });
  const cited = new Set(o.sources.map((s) => s.provision_id));
  const pick = h("select", { class: "select", "aria-label": "Missing provision" }, h("option", { value: "" }, "Add a provision the answer missed…"), o.catalogue.filter((c) => !cited.has(c.id)).map((c) => h("option", { value: c.id }, c.title)));
  const drawChips = () => clear(chips).append(...missing.map((id) => h("span", { class: "pill plain" }, o.catalogue.find((c) => c.id === id)?.title ?? id, h("button", { class: "btn ghost icon-btn", "aria-label": "Remove", u: "u-ml-4 u-p-0", onclick: () => { missing.splice(missing.indexOf(id), 1); drawChips(); } }, icon("x")))));
  pick.onchange = () => { if (pick.value && !missing.includes(pick.value) && missing.length < 5) missing.push(pick.value); pick.value = ""; drawChips(); };
  drawChips();
  const summary = h("textarea", { class: "textarea", name: "case_summary", rows: 3, maxlength: 500 }, fb?.case_summary ?? o.summary_suggestion);
  const note = h("textarea", { class: "textarea", name: "note", rows: 2, maxlength: 1000, placeholder: "Optional: why a source is wrong, or anything to know" }, fb?.note ?? "");
  const body = h("div", { class: "stack" },
    h("p", { class: "small muted", u: "u-m-0" }, "Mark each provision the answer cited. Your review guides the research agent for similar questions and becomes a test case. The client does not see it."),
    radios.length ? h("div", null, radios.map((r) => r.el)) : emptyInline("The answer cited no provision."),
    h("label", { class: "field" }, h("span", null, "Missing provisions (up to 5)"), pick), chips,
    h("label", { class: "field" }, h("span", null, "Case summary"), summary),
    h("p", { class: "tiny muted", u: "u-m-0" }, "Describe the question in general terms. Remove names and anything that identifies the client: the summary is shown to the AI model for other questions. Emails, phone and ID numbers are removed automatically."),
    h("label", { class: "field" }, h("span", null, "Note"), note));
  const b = h("button", { class: "btn at" }, "Save review");
  const dlg = modal("Review the answer's sources", body, [h("button", { class: "btn ghost", onclick: () => dlg.dismiss() }, "Cancel"), b], { wide: true, guard: () => note.value.trim().length > 0 || missing.length > 0 });
  b.onclick = () => busy(b, async () => {
    const sources = radios.map((r) => ({ provision_id: r.id, verdict: dlg.el.querySelector(`input[name="v-${r.id}"]:checked`)?.value })).filter((x) => x.verdict);
    if (sources.length < radios.length) { const first = radios.find((r) => !dlg.el.querySelector(`input[name="v-${r.id}"]:checked`)); fieldError(first.el, "Mark this provision as right or wrong."); first.el.querySelector("input")?.focus(); return; }
    await api(`/tickets/${ticketId}/source-feedback`, { body: { sources, missing, case_summary: summary.value.trim(), note: note.value.trim() || null } });
    dlg.close(); toast("Source review saved. Similar questions will use it."); done();
  });
}
const STATUS_LABEL = (s) => ({ payment_pending: "Quote accepted · payment pending", open: "Paid · ticket open", in_progress: "In progress", awaiting_client: "Awaiting client", resolved: "Resolved · opinion delivered", closed: "Closed", cancelled: "Cancelled" })[s] || human(s);

/**
 * Keeps an open ticket current: the other side's messages, documents and status changes appear
 * without a reload. Checks every 15 seconds while the tab is visible, and when it regains focus;
 * leaves the page alone while a dialog is open, and keeps any message being typed.
 */
const ticketSig = (v) => [v.status, v.documents.length, v.disputes.length, v.opinion ? 1 : 0, v.attorney?.name ?? ""].join("|");
function watchTicket(v, refresh) {
  clearInterval(GLD.state.ticketTimer);
  const id = v.ticket.id;
  const sig = ticketSig(v);
  let seen = v.messages.length;
  const onTicket = () => location.hash === `#/tickets/${id}` && GLD.state.me;
  const typing = () => { const a = document.activeElement; return !!a && a.matches?.("#page textarea, #page input, #page select") && !!a.value; };
  const check = async () => {
    if (!onTicket()) { clearInterval(GLD.state.ticketTimer); return; }
    if (document.visibilityState !== "visible" || $("dialog[open]")) return;
    let nv;
    try { nv = await api(`/tickets/${id}`); } catch { return; }
    if (!onTicket() || $("dialog[open]")) return;
    if (ticketSig(nv) === sig) {
      // Only new messages: swap the thread in place. Focus and anything typed are untouched.
      if (nv.messages.length !== seen) { seen = nv.messages.length; $("#thread")?.replaceWith(threadView(nv)); }
      return;
    }
    if (typing()) return; // try again on the next check, once the user has finished
    const focusId = document.activeElement?.id;
    const draft = $("#ticket-message")?.value ?? "";
    refresh(nv);
    const box = $("#ticket-message");
    if (box && draft) box.value = draft;
    (focusId && document.getElementById(focusId))?.focus({ preventScroll: true });
  };
  GLD.state.ticketTimer = setInterval(check, 15_000);
  GLD.state.ticketCheck = check;
}
window.addEventListener("focus", () => GLD.state.ticketCheck?.());

/**
 * Before a ticket's details open, the assigned lawyer sees who the parties are and confirms
 * confidentiality and that they have no conflict of interest, or declares a conflict.
 */
function acknowledgementPage(v) {
  const t = v.ticket;
  const agree = h("input", { type: "checkbox", id: "ack-confidential" });
  const none = h("input", { type: "radio", name: "ack-conflict", id: "ack-no-conflict", value: "none" });
  const some = h("input", { type: "radio", name: "ack-conflict", id: "ack-conflict", value: "conflict" });
  const note = h("textarea", { class: "textarea", id: "ack-note", u: "u-minh-60" });
  const noteField = h("label", { class: "field", style: { display: "none" } }, h("span", null, "What is the conflict? (optional, seen by Pynk admins only)"), note);
  some.onchange = none.onchange = () => { clearFieldErrors(card_); noteField.style.display = some.checked ? "" : "none"; go.textContent = some.checked ? "Declare a conflict" : "Confirm and open the matter"; };
  agree.onchange = () => clearFieldErrors(card_);
  const go = h("button", { class: "btn at", id: "ack-submit", onclick: () => busy(go, async () => {
    if (!none.checked && !some.checked) { fieldError(conflictSet, "Say whether you have a conflict of interest."); none.focus(); return; }
    if (none.checked && !agree.checked) { fieldError(agreeField, "Confirm that you will keep the matter confidential."); agree.focus(); return; }
    const r = await api(`/tickets/${t.id}/acknowledge`, { body: { confidentiality: true, conflict: some.checked, ...(some.checked && note.value.trim() ? { note: note.value.trim() } : {}) } });
    if (r.conflict_declared) { toast(r.message); await GLD.refreshMe(); location.hash = "#/"; return; }
    clear($("#page")).append(ticketPage(r));
  }) }, "Confirm and open the matter");
  const opt = (input, text) => h("label", { class: "small check-row" }, input, h("span", null, text));
  const agreeField = h("div", { class: "field", "data-field": "ack-confidential" }, opt(agree, "I will keep everything about this matter, including the client's documents and information, confidential, and use it only to advise the client through Pynk Counsel."));
  const conflictSet = h("fieldset", { class: "field stack", "data-field": "ack-conflict", u: "u-gap-6" },
    h("legend", null, "Conflict of interest"),
    opt(none, "I have no conflict of interest with any of these parties."),
    opt(some, "I have a conflict of interest, or may have one. Pynk Counsel will reassign the matter and my access will end."));
  const sla = v.quote ? `Written opinion due within ${v.quote.sla_hours} hours of payment${v.sla ? `, by ${when(v.sla.due_at)}` : ""}. The clock is already running.` : null;
  const card_ = h("section", { class: "card at-card", id: "acknowledgement", u: "u-maxw-720" }, h("div", { class: "card-body stack" },
      h("h2", { u: "u-m-0" }, "Before you open this matter"),
      h("p", { class: "small" }, `You have been assigned ${v.matter.number}${v.matter.legal_area ? `, ${v.matter.legal_area}` : ""}${v.matter.country ? ` in ${v.matter.country}` : ""}. Check that you can act before you see the details and documents.`),
      sla ? h("div", { class: "notice small", id: "ack-sla" }, icon("clock"), h("span", null, sla)) : null,
      h("div", null, h("div", { class: "label" }, "Parties"), h("ul", { class: "small", u: "u-m-4-0-0 u-pl-18" }, (v.acknowledgement.parties.length ? v.acknowledgement.parties : ["The client"]).map((p) => h("li", null, p)))),
      agreeField,
      conflictSet,
      noteField,
      h("div", { class: "row" }, go)));
  return h("div", null,
    pageHead(v.matter.title, null, h("div", { class: "row wrap" }, statusPill(v.status), h("span", { class: "pill plain mono" }, t.number), slaText(v))),
    card_);
}

function textDialog(title, help, cta, fn, opts = {}) {
  const ta = h("textarea", { class: "textarea", id: "dialog-text", name: opts.name || "text", "aria-describedby": "dialog-help" });
  const b = h("button", { class: `btn ${opts.style || "dark"}`, id: "dialog-submit" }, cta);
  const dlg = modal(title, h("div", { class: "stack" }, h("label", { class: "field" }, h("span", null, opts.label || title), ta), h("p", { class: "help", id: "dialog-help" }, help)), [h("button", { class: "btn ghost", onclick: () => dlg.dismiss() }, "Cancel"), b], { guard: () => ta.value.trim().length > 0 });
  b.onclick = async () => {
    if (!ta.value.trim()) { fieldError(ta, opts.emptyText || "This field is required."); return; }
    if (await fn(ta.value.trim(), b)) dlg.close();
  };
}
function disputeDialog(t) {
  textDialog("Raise a dispute", "Pynk Counsel operations review the ticket and reply here.", "Submit dispute", (reason, btn) => busy(btn, async () => { await api(`/tickets/${t.id}/disputes`, { body: { reason } }); toast("Dispute raised. Pynk Counsel operations will be in touch."); GLD.renderRoute(); return true; }), { label: "What went wrong?", name: "reason", emptyText: "Describe what went wrong." });
}
function opinionDialog(t, refresh) {
  // The draft is kept for this browser tab only (sessionStorage), so closing the dialog loses nothing.
  const key = `gld.opinion.${t.id}`;
  let draft = {};
  try { draft = JSON.parse(sessionStorage.getItem(key) || "{}"); } catch { draft = {}; }
  const summary = h("input", { class: "input", id: "opinion-summary", name: "summary", value: draft.summary ?? "", required: true, "aria-describedby": "opinion-summary-help" });
  const advice = h("textarea", { class: "textarea", id: "opinion-advice", name: "advice", required: true, u: "u-minh-180" }, draft.advice ?? "");
  const caveats = h("textarea", { class: "textarea", id: "opinion-caveats", name: "caveats", u: "u-minh-60", "aria-describedby": "opinion-caveats-help" }, draft.caveats ?? "");
  const saved = h("span", { class: "tiny muted", id: "opinion-draft-state", "aria-live": "polite" }, draft.summary || draft.advice ? "Draft restored" : "");
  let timer;
  const keep = () => { clearTimeout(timer); timer = setTimeout(() => { try { sessionStorage.setItem(key, JSON.stringify({ summary: summary.value, advice: advice.value, caveats: caveats.value })); saved.textContent = "Draft saved in this tab"; } catch { /* storage blocked */ } }, 400); };
  for (const el of [summary, advice, caveats]) el.addEventListener("input", keep);
  const b = h("button", { class: "btn at", id: "opinion-submit" }, "Review and deliver");
  const dlg = modal("Final opinion", h("div", { class: "stack" },
    field("Summary", summary, null), h("span", { class: "help", id: "opinion-summary-help" }, "A one-line conclusion."),
    field("Opinion", advice, null),
    field("Caveats (optional)", caveats, null), h("span", { class: "help", id: "opinion-caveats-help" }, "One per line."),
    h("p", { class: "help" }, "Delivering saves the opinion to the client's legal record and marks the ticket resolved. It can't be edited afterwards."), saved),
    [h("button", { class: "btn ghost", onclick: () => dlg.dismiss() }, "Close"), b],
    { wide: true, guard: () => !!(summary.value.trim() || advice.value.trim()) && !storageWorks() });
  b.onclick = async () => {
    clearFieldErrors(dlg.el);
    // Say which field needs work, rather than "Invalid final opinion".
    if (summary.value.trim().length < 5) { fieldError(summary, "Add a one-line summary (at least 5 characters)."); return; }
    if (advice.value.trim().length < 20) { fieldError(advice, "Write the opinion itself (at least 20 characters)."); return; }
    const ok = await confirmDialog({ title: "Deliver this opinion?", body: h("div", { class: "stack" }, h("p", { class: "small" }, h("b", null, summary.value.trim())), h("p", { class: "small" }, "The client is notified, the opinion is saved to their legal record and the ticket is marked resolved. You can't edit it afterwards.")), confirm: "Deliver opinion", cancel: "Keep editing" });
    if (!ok) return;
    await busy(b, async () => {
      const v = await api(`/tickets/${t.id}/resolve`, { body: { summary: summary.value.trim(), advice: advice.value.trim(), caveats: caveats.value.split("\n").map((s) => s.trim()).filter(Boolean) } });
      try { sessionStorage.removeItem(key); } catch { /* storage blocked */ }
      dlg.close(); refresh(v); toast("Opinion delivered.");
    });
  };
}
function storageWorks() { try { sessionStorage.setItem("gld.t", "1"); sessionStorage.removeItem("gld.t"); return true; } catch { return false; } }
async function reassignDialog(t, refresh, country) {
  const list = await api("/admin/attorneys");
  const candidates = list.filter((a) => a.verification.status === "verified" && a.id !== t.attorney_id);
  const local = candidates.filter((a) => country && a.countries.includes(country));
  const other = candidates.filter((a) => !local.includes(a));
  const optionFor = (a) => h("option", { value: a.id }, `${a.name} (${a.countries.join(", ")})${a.stats ? ` · ${a.stats.availability.open_tickets}/${a.stats.availability.max_open_tickets} open` : ""}`);
  const sel = h("select", { class: "select", name: "attorney_id", id: "reassign-attorney" }, h("option", { value: "" }, "Choose an attorney…"),
    local.length ? h("optgroup", { label: `Covers ${country}` }, local.map(optionFor)) : null,
    other.length ? h("optgroup", { label: local.length ? "Other jurisdictions" : "Verified attorneys" }, other.map(optionFor)) : null);
  const b = h("button", { class: "btn dark", disabled: true }, "Reassign");
  sel.onchange = () => { b.disabled = !sel.value; };
  const dlg = modal("Reassign ticket", h("div", { class: "stack" }, h("label", { class: "field" }, h("span", null, "New attorney"), sel), h("p", { class: "help" }, candidates.length ? "Only verified attorneys are listed. The current attorney loses access to the ticket." : "No other verified attorney is available. Verify one in Attorneys first.")), [h("button", { class: "btn ghost", onclick: () => dlg.close() }, "Cancel"), b]);
  b.onclick = () => busy(b, async () => { refresh(await api(`/tickets/${t.id}/reassign`, { body: { attorney_id: sel.value } })); dlg.close(); toast("Ticket reassigned."); });
}

// ---------------------------------------------------------------- billing
route("billing", async () => {
  const b = await api("/billing");
  const s = b.subscription;
  return h("div", null,
    pageHead("Billing", "Your AI subscription and attorney engagements."),
    h("div", { class: "grid g2", u: "u-mb-18" },
      card("Subscription", s ? h("div", { class: "stack" }, h("div", { class: "row between" }, h("div", null, h("div", { u: "u-fs-18 u-fw-600" }, human(s.plan)), h("div", { class: "small muted" }, `${s.seats} seats · renews ${day(s.renews_at)}`)), statusPill(s.status)), h("div", { class: "fee" }, money(s.price_minor, s.currency), h("span", { class: "small muted", u: "u-fw-500" }, ` / ${s.interval}`)), h("p", { class: "small muted" }, "Includes the AI Legal Engine: triage, research, draft & review, document vault and AI answers."), samplePill("Demo plan")) : empty("No subscription", "Contact Pynk Counsel to activate a plan."), { kind: "ai", tag: layerTag("ai") }),
      card("Attorney consultation payments", h("div", { class: "stack" }, h("p", { class: "small muted" }, "Receipts for attorney consultations you have confirmed. The amount is shown at the payment step, before anything is charged."), h("div", { class: "notice warn small" }, icon("card"), `Payments run through: ${b.adapter.label}. Card details are never collected or stored by Pynk Counsel.`)), { kind: "at", tag: layerTag("at") })),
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
  const theme = themeSwitch({ labels: true });
  return h("div", null, pageHead("Settings"),
    h("div", { class: "grid g2" },
      card("Profile", h("dl", { class: "kv" }, h("dt", null, "Name"), h("dd", null, me.user.name), h("dt", null, "Email"), h("dd", null, me.user.email), h("dt", null, "Role"), h("dd", null, `${human(me.user.role)}${me.user.org_role ? ` (${me.user.org_role})` : ""}`), me.user.title ? [h("dt", null, "Title"), h("dd", null, me.user.title)] : null)),
      card("Organisation", me.organisation ? h("dl", { class: "kv" }, h("dt", null, "Name"), h("dd", null, me.organisation.name), h("dt", null, "Type"), h("dd", null, human(me.organisation.type)), h("dt", null, "Country"), h("dd", null, me.organisation.country), h("dt", null, "Entities"), h("dd", null, me.organisation.entities.join(", "))) : h("p", { class: "muted" }, "Not part of an organisation.")),
      card("Appearance", h("div", { class: "stack" }, h("div", { class: "row" }, theme), h("p", { class: "small muted" }, "System follows your device's light or dark setting."))),
      card("Security & privacy", h("ul", { class: "small", style: { margin: 0, paddingLeft: "18px", display: "grid", gap: "6px" } }, h("li", null, "Documents are encrypted at rest (AES-256-GCM)."), h("li", null, "Your data is isolated to your organisation; attorneys see only matters you engage them on."), h("li", null, "Downloads use short-lived signed links."), h("li", null, "Every access and change is recorded in an audit log."))),
      GLD.passwordCard()));
}, { role: "customer", title: "Settings" });

GLD.ticketPage = ticketPage;
GLD.openDocument = openDocument;
GLD.slaText = slaText;
