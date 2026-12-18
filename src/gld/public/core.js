// GLD client core: DOM helpers, API client, router, app shell and sign-in.
// No framework. All user content is inserted as text nodes (never innerHTML).
"use strict";

const GLD = (window.GLD = { routes: [], navs: {}, state: { me: null, demo: null, meta: null } });

// ---------------------------------------------------------------- DOM helpers
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "u") continue; // utility classes, added after `class` below
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, String(v));
    }
    if (attrs.u) el.classList.add(...attrs.u.split(" "));
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  folder: "M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z",
  doc: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm7 0v5h5M9 13h6M9 17h6",
  scale: "M12 3v18M5 21h14M6 7h12M6 7l-3 7a3 3 0 0 0 6 0zm12 0-3 7a3 3 0 0 0 6 0z",
  card: "M3 6.5A1.5 1.5 0 0 1 4.5 5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5zM3 10h18M7 15h4",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-5l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h5l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
  inbox: "M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 0h5l1 3h6l1-3h5",
  ticket: "M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4zM10 6v12",
  chat: "M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1z",
  coins: "M12 7c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 4v6c0 1.7 3.6 3 8 3s8-1.3 8-3V4M4 10v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 9a8 8 0 0 1 16 0",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.1a4 4 0 0 1 0 7.8M18 14a7 7 0 0 1 4 7",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  cpu: "M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3M6 6h12v12H6zM9 9h6v6H9z",
  tag: "M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9zM7.5 7.5h.01",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 21h4",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  out: "M9 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4M16 17l5-5-5-5M21 12H9",
  menu: "M3 6h18M3 12h18M3 18h18",
  mic: "M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM5 11a7 7 0 0 0 14 0M12 18v3",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  download: "M12 4v12M7 11l5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  send: "M21 3 10 14M21 3l-7 18-4-7-7-4z",
  check: "M4 12l5 5L20 6",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9s1.3-6.5 3.8-9z",
  x: "M6 6l12 12M18 6 6 18",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 3",
  arrow: "M5 12h14M13 6l6 6-6 6",
  pencil: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3",
  plus: "M12 5v14M5 12h14",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
  flag: "M5 21V4M5 4h11l-2 4 2 4H5",
  monitor: "M3 5h18v11H3zM8 21h8M12 16v5",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  eyeOff: "M3 3l18 18M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4M6.6 6.6C3.8 8.5 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2",
  alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
};
function icon(name, cls = "ico") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name] || ICONS.doc);
  svg.append(path);
  return svg;
}

// ---------------------------------------------------------------- formatting
const money = (minor, currency) => {
  try { return new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100); }
  catch { return `${(minor / 100).toFixed(2)} ${currency}`; }
};
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const ago = (iso) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
};
const human = (s) => String(s ?? "").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const initials = (name) => String(name || "?").replace(/^(Adv\.|Dr\.)\s*/, "").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

const STATUS = {
  intake: ["Intake", "ai"], awaiting_details: ["Needs details", "warn"], processing: ["Analysing", "ai"], answered: ["AI answer ready", "ai"], escalated: ["With attorney", "at"], closed: ["Closed", ""],
  payment_pending: ["Payment pending", "warn"], open: ["Open", "at"], in_progress: ["In progress", "at"], awaiting_client: ["Awaiting client", "warn"], resolved: ["Resolved", "ok"], cancelled: ["Cancelled", ""],
  verified: ["Verified", "ok"], pending: ["Pending verification", "warn"], rejected: ["Rejected", "risk"],
  succeeded: ["Paid", "ok"], failed: ["Failed", "risk"], requires_confirmation: ["Payment pending", "warn"], refunded: ["Refunded", ""],
  active: ["Active", "ok"], trialing: ["Trial", "info"],
};
const statusPill = (s) => { const [l, c] = STATUS[s] || [human(s), ""]; return h("span", { class: `pill ${c}` }, l); };
const RISK = { low: "ok", medium: "warn", high: "risk", critical: "crit" };
const riskPill = (r) => (r ? h("span", { class: `pill ${RISK[r] || ""}` }, `${human(r)} risk`) : null);
// Confidence describes the AI's analysis, so it uses the AI colour; risk uses status colours.
const confPill = (c) => (c ? h("span", { class: "pill ai" }, `${human(c)} confidence`) : null);
const samplePill = (label = "Sample") => h("span", { class: "pill sample", title: "Demo data, not a real record" }, label);
const layerTag = (kind) => h("span", { class: `layer-tag ${kind}` }, kind === "ai" ? "AI Legal Engine" : "Attorney support");

// ---------------------------------------------------------------- API
class ApiError extends Error {
  constructor(status, body) { super(body?.error || `Request failed (${status})`); this.status = status; this.body = body; }
}
async function api(path, options = {}) {
  const init = { method: options.method || (options.body ? "POST" : "GET"), headers: { accept: "application/json" }, credentials: "same-origin" };
  if (init.method !== "GET") { init.headers["content-type"] = "application/json"; init.headers["x-gld-request"] = "1"; init.body = JSON.stringify(options.body || {}); }
  const res = await fetch(`/api/v1${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && !options.allow401) { GLD.state.me = null; renderLogin(); throw new ApiError(401, body); }
  // A refusal can mean another tab signed in as someone else (one browser shares one session).
  // Check that first, so the tester sees the account switch rather than "Your role can't do this."
  if (res.status === 403 && !options.noSync && GLD.state.me && (await syncSession())) {
    throw new ApiError(409, { error: "This browser is now signed in as a different account (changed in another tab), so this page was reloaded for that account." });
  }
  if (!res.ok) throw new ApiError(res.status, body);
  return body;
}
/** A validation message in plain language (the API's schema messages are written for developers). */
function plainIssue(msg) {
  const m = String(msg || "");
  let x;
  if (/expected string to have >=\s*1\b|String must contain at least 1 char|^Required$|received undefined|received null/i.test(m)) return "This field is required.";
  if (/expected number to be >0|greater than 0/i.test(m)) return "Enter a number greater than 0.";
  if ((x = m.match(/expected string to have >=\s*(\d+)/i))) return `Enter at least ${x[1]} characters.`;
  if ((x = m.match(/expected string to have <=\s*(\d+)/i))) return `Use at most ${x[1]} characters.`;
  if ((x = m.match(/expected number to be >=\s*(\d+)/i))) return `Enter ${x[1]} or more.`;
  if ((x = m.match(/expected number to be <=\s*(\d+)/i))) return `Enter ${x[1]} or less.`;
  if (/invalid email/i.test(m)) return "Enter a valid email address, like name@company.com.";
  if (/expected array to have >=\s*1/i.test(m)) return "Choose at least one.";
  if (/^Too small|^Too big|^Invalid input|expected [a-z]+, received/i.test(m)) return "Check this value.";
  return m;
}
const issueField = (i) => human(String(i.path || "").split(".")[0]);
function errorBox(err) {
  const issues = err?.body?.issues;
  const head = issues?.length ? "Some details need attention:" : err?.message || String(err);
  return h("div", { class: "error", role: "alert" }, head, issues?.length ? h("ul", { u: "u-m-6-0-0 u-pl-18" }, issues.map((i) => h("li", null, `${i.path ? issueField(i) + ": " : ""}${plainIssue(i.message)}`))) : null);
}
/** Marks the controls of a form that the API rejected, with an inline message under each one. */
function markFields(root, issues) {
  if (!root) return 0;
  clearFieldErrors(root);
  let n = 0;
  for (const i of issues || []) {
    const key = String(i.path || "").split(".")[0];
    if (!key) continue;
    const el = root.querySelector(`[name="${key}"], [data-field="${key}"]`);
    if (!el) continue;
    const id = `err-${key}-${Math.random().toString(36).slice(2, 7)}`;
    el.setAttribute("aria-invalid", "true");
    el.setAttribute("aria-describedby", [el.getAttribute("aria-describedby"), id].filter(Boolean).join(" "));
    const msg = h("div", { class: "field-error", id, "data-field-error": "" }, icon("alert"), h("span", null, plainIssue(i.message)));
    (el.closest(".field") || el.parentElement).append(msg);
    if (!n) el.focus?.();
    n++;
  }
  return n;
}
function clearFieldErrors(root) {
  for (const m of $$("[data-field-error]", root)) m.remove();
  for (const el of $$("[aria-invalid]", root)) {
    el.removeAttribute("aria-invalid");
    const d = (el.getAttribute("aria-describedby") || "").split(" ").filter((x) => x && !x.startsWith("err-")).join(" ");
    if (d) el.setAttribute("aria-describedby", d); else el.removeAttribute("aria-describedby");
  }
}
/** Shows one control's own error (a check made in the page), linked to the control for screen readers. */
function fieldError(el, text) {
  const root = el.closest("form, dialog, .card, #page") || document.body;
  if (!el.getAttribute("name") && !el.dataset.field) el.dataset.field = el.id || `f${Math.random().toString(36).slice(2, 7)}`;
  markFields(root, [{ path: el.getAttribute("name") || el.dataset.field, message: text }]);
}
function toast(text, kind = "") {
  // Errors are announced at once (alert), stay longer and can be dismissed.
  const t = h("div", { class: `toast ${kind}`, role: kind === "error" ? "alert" : null }, h("span", null, text),
    kind === "error" ? h("button", { class: "toast-x", type: "button", "aria-label": "Dismiss", onclick: () => t.remove() }, icon("x")) : null);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), kind === "error" ? 9000 : 4500);
}
/**
 * Runs an async action with the button busy. A validation error is shown on the form's own fields
 * when they can be found, otherwise as a toast in plain language. Returns the result or undefined.
 */
async function busy(btn, fn) {
  const label = [...btn.childNodes];
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  btn.replaceChildren(h("span", { class: "spinner", "aria-hidden": "true" }), " Working…");
  const form = btn.closest("form, dialog");
  try { return await fn(); }
  catch (e) {
    if (e.status === 401) return undefined;
    const issues = e.body?.issues;
    const marked = issues?.length ? markFields(form, issues) : 0;
    if (marked) toast(marked > 1 ? "Some details need attention. Check the highlighted fields." : "Check the highlighted field.", "error");
    else if (issues?.length) toast(`${issues[0].path ? issueField(issues[0]) + ": " : ""}${plainIssue(issues[0].message)}`, "error");
    else toast(e.message || String(e), "error");
    return undefined;
  }
  finally { btn.disabled = false; btn.removeAttribute("aria-busy"); btn.replaceChildren(...label); }
}
function loading(lines = 4) {
  return h("div", { class: "loading-block", "aria-busy": "true" }, Array.from({ length: lines }, (_, i) => h("div", { class: "skeleton", style: { width: `${92 - i * 13}%` } })));
}
/** Empty state: an icon, what's missing and what happens next. opts.kind "ai" or "at" tints it to its layer. */
function empty(title, text, action, opts = {}) {
  return h("div", { class: `empty ${opts.kind || ""}` }, h("div", { class: "empty-ico", "aria-hidden": "true" }, icon(opts.icon || "inbox")), h("h3", null, title), h("p", null, text), action || null);
}
/** A one-line empty note inside a card or answer section. */
function emptyInline(text, kind) {
  return h("p", { class: `empty-inline ${kind || ""}` }, text);
}
/**
 * A dialog (native <dialog>: the page behind is inert and Tab stays inside). Focus returns to the
 * control that opened it. opts: { wide, guard: () => bool (ask before discarding unsaved text),
 * focus: the element to focus first, onClose }. The 4th argument may also be `true` for a wide dialog.
 * Returns { close() (closes now), dismiss() (as Esc/Close: asks first when guarded), el }.
 */
let dialogSeq = 0;
function modal(title, body, foot, opts) {
  if (typeof opts !== "object" || opts === null) opts = { wide: !!opts };
  const opener = document.activeElement;
  const id = `dlg-${++dialogSeq}`;
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    if (dlg.open) dlg.close();
    dlg.remove();
    opts.onClose?.();
    if (opener && opener.isConnected && typeof opener.focus === "function") opener.focus();
    else $("#page")?.focus({ preventScroll: true });
  };
  const dismiss = async () => {
    if (closed) return;
    if (opts.guard && opts.guard()) {
      const ok = await confirmDialog({ title: "Discard what you've written?", body: "Your text in this dialog hasn't been saved or sent.", confirm: "Discard", cancel: "Keep editing", danger: true });
      if (!ok) return;
    }
    finish();
  };
  const heading = h("h2", { id: `${id}-title`, tabindex: "-1" }, title);
  const dlg = h("dialog", { class: `modal${opts.wide ? " wide" : ""}`, "aria-labelledby": `${id}-title` },
    h("div", { class: "modal-head" }, heading, h("button", { class: "btn ghost icon-btn", type: "button", u: "u-ml-auto", "aria-label": "Close dialog", onclick: () => dismiss() }, icon("x"))),
    h("div", { class: "modal-body" }, body),
    foot ? h("div", { class: "modal-foot" }, foot) : null);
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); dismiss(); });
  // A click on the backdrop (the dialog element itself, outside its box) closes it, like Esc.
  let downOnBackdrop = false;
  dlg.addEventListener("mousedown", (e) => { downOnBackdrop = e.target === dlg; });
  dlg.addEventListener("click", (e) => { if (e.target === dlg && downOnBackdrop) dismiss(); });
  document.body.append(dlg);
  dlg.showModal();
  const first = opts.focus || dlg.querySelector(".modal-body input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([readonly]):not(.sr-only), .modal-body textarea, .modal-body select");
  (first || heading).focus();
  return { close: finish, dismiss, el: dlg };
}
/** Asks for confirmation. Resolves true when confirmed. o: { title, body, confirm, cancel, danger }. */
function confirmDialog(o) {
  return new Promise((resolve) => {
    let answered = false;
    const yes = h("button", { class: `btn ${o.danger ? "danger-solid" : "dark"}`, type: "button", id: "confirm-yes" }, o.confirm || "Confirm");
    const no = h("button", { class: "btn ghost", type: "button", id: "confirm-no" }, o.cancel || "Cancel");
    const d = modal(o.title, typeof o.body === "string" ? h("p", { class: "small" }, o.body) : o.body, [no, yes], { focus: no, onClose: () => { if (!answered) resolve(false); } });
    yes.onclick = () => { answered = true; d.close(); resolve(true); };
    no.onclick = () => { answered = true; d.close(); resolve(false); };
  });
}
/**
 * A table. With onRow, a row opens on click anywhere, and its first cell is a real button, so
 * keyboard (Enter or Space) and screen-reader users can open it too. opts: { caption, rowLabel }.
 */
function table(cols, rows, onRow, opts = {}) {
  const thLabel = (c) => c.label || h("span", { class: "sr-only" }, c.srLabel || "Actions");
  const cell = (c, r, i) => {
    const content = c.render(r);
    if (!onRow || i !== 0) return content;
    const label = opts.rowLabel ? opts.rowLabel(r) : null;
    return h("button", { type: "button", class: "row-link", ...(label ? { "aria-label": label } : {}), onclick: (e) => { e.stopPropagation(); onRow(r); } }, content);
  };
  return h("div", { class: "table-wrap" }, h("table", { class: "table" },
    opts.caption ? h("caption", { class: "sr-only" }, opts.caption) : null,
    h("thead", null, h("tr", null, cols.map((c) => h("th", { scope: "col", style: c.width ? { width: c.width } : null }, thLabel(c))))),
    // data-label lets narrow screens show each row as a labelled card (see app.css).
    h("tbody", null, rows.map((r) => h("tr", { class: onRow ? "click" : "", onclick: onRow ? (e) => { if (!e.target.closest("a, button, input, select, textarea, label")) onRow(r); } : null }, cols.map((c, i) => h("td", { "data-label": c.label || "" }, cell(c, r, i))))))));
}
/**
 * A long list as a table with search, filters, sortable columns and pages.
 * cfg: { cols (a column may have sort: (r) => value), rows, onRow, search: (r) => text, searchLabel,
 *        filters: [{ label, options: [[value, label]], test: (r, value) => bool, initial }], pageSize,
 *        empty (node when there are no rows at all), caption, rowLabel, noun: [singular, plural] }
 * Returns { tools (a card header with the controls), body }.
 */
function dataTable(cfg) {
  const pageSize = cfg.pageSize ?? 25;
  const state = { q: "", filters: (cfg.filters ?? []).map((f) => f.initial ?? ""), sort: null, dir: 1, page: 0 };
  const host = h("div");
  const count = h("span", { class: "sub table-count", "aria-live": "polite" });
  const noun = cfg.noun ?? ["item", "items"];
  const search = cfg.search ? h("input", { class: "input table-search", type: "search", placeholder: cfg.searchLabel ?? "Search", "aria-label": cfg.searchLabel ?? "Search" }) : null;
  const selects = (cfg.filters ?? []).map((f, i) => {
    const s = h("select", { class: "select table-filter", "aria-label": f.label }, h("option", { value: "" }, `${f.label}: all`), f.options.map(([v, l]) => h("option", { value: v, selected: v === state.filters[i] }, l)));
    s.onchange = () => { state.filters[i] = s.value; state.page = 0; draw(); };
    return s;
  });
  if (search) search.oninput = () => { state.q = search.value.trim().toLowerCase(); state.page = 0; draw(); };
  const reset = () => { state.q = ""; if (search) search.value = ""; state.filters = state.filters.map(() => ""); selects.forEach((s) => (s.value = "")); state.page = 0; draw(); };
  function draw() {
    let rows = cfg.rows.filter((r) => (!state.q || cfg.search(r).toLowerCase().includes(state.q)) && (cfg.filters ?? []).every((f, i) => !state.filters[i] || f.test(r, state.filters[i])));
    if (state.sort !== null) {
      const key = cfg.cols[state.sort].sort;
      rows = [...rows].sort((a, b) => { const x = key(a), y = key(b); return (x > y ? 1 : x < y ? -1 : 0) * state.dir; });
    }
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    state.page = Math.min(state.page, pages - 1);
    const shown = rows.slice(state.page * pageSize, (state.page + 1) * pageSize);
    const filtered = rows.length !== cfg.rows.length;
    count.textContent = filtered ? `${rows.length} of ${cfg.rows.length} ${noun[1]}` : `${rows.length} ${rows.length === 1 ? noun[0] : noun[1]}`;
    let body;
    if (shown.length) {
      body = table(cfg.cols, shown, cfg.onRow, { caption: cfg.caption, rowLabel: cfg.rowLabel });
      $$("thead th", body).forEach((th, i) => {
        const c = cfg.cols[i];
        if (!c.sort) return;
        const on = state.sort === i;
        th.setAttribute("aria-sort", on ? (state.dir === 1 ? "ascending" : "descending") : "none");
        const b = h("button", { type: "button", class: "th-sort" }, c.label, h("span", { class: "sort-ind", "aria-hidden": "true" }, on ? (state.dir === 1 ? "▲" : "▼") : "↕"));
        b.onclick = () => { if (state.sort === i) state.dir = -state.dir; else { state.sort = i; state.dir = 1; } draw(); $(`thead th:nth-child(${i + 1}) .th-sort`, host)?.focus(); };
        th.replaceChildren(b);
      });
    } else body = filtered ? empty("No matches", state.q ? `Nothing matches “${search.value.trim()}”.` : "Nothing matches these filters.", h("button", { class: "btn sm", type: "button", onclick: reset }, "Clear search and filters"), { icon: "search" }) : cfg.empty ?? empty("Nothing here yet", "");
    const pager = pages > 1 ? h("nav", { class: "pager", "aria-label": "Pages" },
      h("span", { class: "small muted" }, `Page ${state.page + 1} of ${pages}`),
      h("button", { class: "btn sm", type: "button", disabled: state.page === 0, onclick: () => { state.page--; draw(); } }, "Previous"),
      h("button", { class: "btn sm", type: "button", disabled: state.page >= pages - 1, onclick: () => { state.page++; draw(); } }, "Next")) : null;
    clear(host).append(body, pager);
  }
  draw();
  const tools = h("div", { class: "card-head table-tools" }, search, ...selects, count, cfg.tools ?? null);
  return { tools, body: host, redraw: draw };
}
/** A KPI tile. opts.kind: "ai" (AI Legal Engine), "at" (Attorney Services), "warn" (needs action); opts.icon names an icon. */
function stat(label, value, hint, opts = {}) {
  return h(opts.href ? "a" : "div", { class: `card stat ${opts.kind || ""}${opts.href ? " stat-link" : ""}`, ...(opts.href ? { href: opts.href } : {}) },
    h("div", { class: "stat-top" }, h("div", { class: "label" }, label), opts.icon ? h("span", { class: "stat-ico", "aria-hidden": "true" }, icon(opts.icon)) : null),
    h("div", { class: "value" }, value), hint ? h("div", { class: "hint" }, hint) : null);
}
function pageHead(title, lead, actions) {
  return h("div", { class: "page-head" }, h("div", null, h("h1", null, title), lead ? h("p", { class: "lead" }, lead) : null), actions ? h("div", { class: "actions" }, actions) : null);
}
function card(title, body, opts = {}) {
  return h("section", { class: `card ${opts.kind ? opts.kind + "-card" : ""}` },
    title ? h("div", { class: "card-head" }, opts.tag || null, h("h2", null, title), opts.sub ? h("span", { class: "sub" }, opts.sub) : null, opts.right ? h("div", { class: "right" }, opts.right) : null) : null,
    h("div", { class: opts.flush ? "" : "card-body" }, body));
}
const UPLOAD_ACCEPT = ".pdf,.doc,.docx,.txt,.md,.eml,.csv,.json,.html,.htm,.rtf,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword";
/** Reads an upload as text. PDF and Word (.docx) are converted on the server; only the text is kept. */
async function readTextFile(file) {
  if (/\.(pdf|docx?)$/i.test(file.name)) {
    if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is larger than 10 MB.`);
    const data = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
      r.onerror = () => reject(new Error(`Could not read ${file.name}.`));
      r.readAsDataURL(file);
    });
    const out = await api("/extract", { body: { filename: file.name, data_base64: data } });
    if (out.truncated) toast(`${file.name} is long: only the first 400,000 characters were kept.`);
    return out.text;
  }
  const ok = /\.(txt|md|eml|csv|json|html?|rtf)$/i.test(file.name) || file.type.startsWith("text/");
  if (!ok) throw new Error(`${file.name}: upload a PDF, Word (.doc or .docx) or text file.`);
  if (file.size > 400_000) throw new Error(`${file.name} is larger than 400 KB.`);
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    r.readAsText(file);
  });
}

/** The Pynk wordmark: dark ink on light themes, white on dark (switched in CSS). */
function pynkLogo() {
  return h("span", { class: "pynk-logo-wrap" },
    h("img", { class: "pynk-logo on-light", src: "/assets/pynk-logo-dark.png", alt: "Pynk" }),
    h("img", { class: "pynk-logo on-dark", src: "/assets/pynk-logo-light.png", alt: "", "aria-hidden": "true" }));
}

// ---------------------------------------------------------------- router
function route(pattern, render, opts = {}) { GLD.routes.push({ parts: pattern.split("/").filter(Boolean), render, ...opts }); }
function go(hash) { if (location.hash === hash) renderRoute(); else location.hash = hash; }
function match(hash) {
  const parts = hash.replace(/^#/, "").split("?")[0].split("/").filter(Boolean);
  const role = GLD.state.me?.user.role;
  for (const r of GLD.routes) {
    if (r.role && r.role !== role) continue;
    if (r.parts.length !== parts.length) continue;
    const params = {};
    if (r.parts.every((p, i) => (p.startsWith(":") ? ((params[p.slice(1)] = decodeURIComponent(parts[i])), true) : p === parts[i]))) return { r, params };
  }
  return null;
}
let renderSeq = 0;
async function renderRoute() {
  if (!GLD.state.me) return renderLogin();
  if (GLD.state.me.user.must_change_password) return renderFirstLogin();
  const hash = location.hash || "#/";
  const m = match(hash) || match("#/");
  const seq = ++renderSeq;
  const page = $("#page");
  if (!page) return renderShell();
  const known = match(hash);
  highlightNav(hash);
  setNav(false);
  clear(page).append(loading());
  const title = known ? known.r.title || "Overview" : "Page not found";
  $("#crumb").textContent = title;
  document.title = `${title} · ${APP_TITLE}`;
  try {
    const node = known ? await m.r.render(m.params) : notFound();
    if (seq !== renderSeq) return;
    clear(page).append(node);
    // Name the page after its heading, tell screen readers it changed, and move focus to it.
    const h1 = $("h1", page);
    if (h1 && known) document.title = `${h1.textContent.slice(0, 70)} · ${APP_TITLE}`;
    const status = $("#route-status");
    if (status) status.textContent = `${h1?.textContent || title}`;
    page.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } catch (e) {
    if (seq !== renderSeq || e.status === 401) return;
    const missing = e.status === 404;
    document.title = `${missing ? "Not found" : "Error"} · ${APP_TITLE}`;
    clear(page).append(pageHead(missing ? "We couldn't find that" : "Something went wrong", missing ? "It may have been removed, or your account may not have access to it." : null), errorBox(e),
      h("div", { class: "row", u: "u-mt-16" }, h("button", { class: "btn", type: "button", onclick: () => history.back() }, "Go back"), h("a", { class: "btn dark", href: "#/" }, "Go to overview")));
  }
}
function notFound() {
  return h("div", null, pageHead("Page not found", "This address doesn't match a page in Pynk Counsel."), h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => history.back() }, "Go back"), h("a", { class: "btn dark", href: "#/" }, "Go to overview")));
}
window.addEventListener("hashchange", renderRoute);

// ---------------------------------------------------------------- shell
// ---------------------------------------------------------------- theme
// One preference, "light", "dark" or "system", kept in localStorage as gld.theme. boot.js applies
// it in <head> before first paint; this keeps it applied when the preference or the OS changes.
const THEMES = [["light", "sun", "Light"], ["dark", "moon", "Dark"], ["system", "monitor", "System"]];
const systemDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function themePref() {
  try { const v = localStorage.getItem("gld.theme"); return v === "light" || v === "dark" ? v : "system"; } catch { return "system"; }
}
function applyTheme(pref = themePref()) {
  const dark = pref === "dark" || (pref === "system" && !!systemDark?.matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  document.documentElement.setAttribute("data-theme-pref", pref);
  for (const b of $$(".theme-switch [data-value]")) {
    const on = b.dataset.value === pref;
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  }
}
function setTheme(pref) {
  try { localStorage.setItem("gld.theme", pref); } catch { /* storage blocked: applies to this page only */ }
  applyTheme(pref);
}
systemDark?.addEventListener?.("change", () => { if (themePref() === "system") applyTheme("system"); });
window.addEventListener("storage", (e) => { if (e.key === "gld.theme") applyTheme(); });
/** Light / Dark / System selector (a radio group; arrow keys move between options). */
function themeSwitch({ labels = false } = {}) {
  const pref = themePref();
  const group = h("div", { class: `theme-switch${labels ? " labelled" : ""}`, role: "radiogroup", "aria-label": "Colour theme" },
    THEMES.map(([value, ic, label]) => h("button", { type: "button", role: "radio", "data-value": value, "aria-checked": String(value === pref), tabindex: value === pref ? "0" : "-1", "aria-label": `${label} theme`, title: `${label} theme`, onclick: () => setTheme(value) }, icon(ic), labels ? h("span", null, label) : null)));
  group.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = (THEMES.findIndex(([v]) => v === themePref()) + step + THEMES.length) % THEMES.length;
    setTheme(THEMES[i][0]);
    group.querySelector(`[data-value="${THEMES[i][0]}"]`).focus();
  });
  return group;
}
// Detail pages light up the list they belong to.
const NAV_PARENT = { customer: [[/^#\/tickets\//, "#/messages"], [/^#\/ai\/./, "#/matters"]], attorney: [[/^#\/tickets\//, "#/my-tickets"]], admin: [[/^#\/tickets\//, "#/admin-tickets"]] };
function highlightNav(hash) {
  let path = hash.split("?")[0];
  for (const [re, parent] of NAV_PARENT[GLD.state.me?.user.role] ?? []) if (re.test(hash)) { path = parent; break; }
  let best = null;
  for (const a of $$(".nav a")) {
    a.removeAttribute("aria-current");
    const href = a.getAttribute("href");
    if (path === href || (href !== "#/" && path.startsWith(href + "/")) || path === href) if (!best || href.length > best.getAttribute("href").length) best = a;
  }
  if (!best) best = $$(".nav a").find((a) => a.getAttribute("href") === "#/");
  best?.setAttribute("aria-current", "page");
}
function renderShell() {
  const me = GLD.state.me;
  const role = me.user.role;
  const nav = GLD.navs[role] || [];
  const roleLabel = { customer: me.organisation ? `${me.organisation.name}` : "Customer", attorney: "Attorney", admin: "Pynk Admin · Operations" }[role];
  const bellDot = h("span", { class: "dot", hidden: !me.unread, "aria-hidden": "true" }, String(me.unread || ""));
  const drawerHost = h("div");
  const root = $("#root");
  document.title = APP_TITLE;
  const menuBtn = h("button", { class: "btn ghost icon-btn menu-btn", type: "button", "aria-label": "Open menu", "aria-expanded": "false", "aria-controls": "side-nav", onclick: () => setNav(!$(".side").classList.contains("open"), true) }, icon("menu"));
  const bellBtn = h("button", { class: "btn ghost icon-btn", type: "button", id: "bell-btn", "aria-label": bellLabel(me.unread), "aria-expanded": "false", onclick: () => toggleNotifications(drawerHost, bellDot) }, icon("bell"));
  clear(root).append(
    h("a", { class: "skip-link", href: "#page", onclick: (e) => { e.preventDefault(); $("#page").focus(); } }, "Skip to main content"),
    h("div", { class: "app" },
      h("aside", { class: "side", id: "side-nav", "aria-label": "Main navigation" },
        h("a", { class: "brand", href: "#/", "aria-label": "Pynk Counsel, home" }, pynkLogo(), h("div", { class: "brand-name" }, "Counsel")),
        h("nav", { class: "nav", "aria-label": "Sections" }, nav.map((n) => (n.section ? h("div", { class: "nav-label" }, n.section) : h("a", { href: n.href, class: n.layer ? `${n.layer}-link` : "" }, icon(n.icon), n.label)))),
        h("div", { class: "side-foot" },
          h("div", { class: "who" }, h("div", { class: "avatar me", "aria-hidden": "true" }, initials(me.user.name)), h("div", { u: "u-minw-0" }, h("div", { class: "who-name" }, me.user.name), h("div", { class: "who-role" }, roleLabel))),
          h("div", { class: "row between" }, themeSwitch(), h("button", { class: "btn ghost sm", type: "button", onclick: signOut }, icon("out"), "Sign out")))),
      h("div", { class: "scrim", "aria-hidden": "true", onclick: () => setNav(false, true) }),
      h("div", { class: "main" },
        h("header", { class: "top" },
          menuBtn,
          h("div", { class: "crumbs" }, h("b", { id: "crumb" })),
          h("div", { class: "spacer" }),
          role === "customer" ? h("a", { class: "btn ai sm top-cta", href: "#/ai", "aria-label": "Start a legal matter" }, icon("plus"), h("span", { class: "cta-long" }, "Start a legal matter"), h("span", { class: "cta-short", "aria-hidden": "true" }, "New matter")) : null,
          h("div", { class: "bell" }, bellBtn, bellDot),
          drawerHost),
        h("main", { class: "page", id: "page", tabindex: "-1" }))),
    h("div", { class: "sr-only", id: "route-status", role: "status", "aria-live": "polite" }));
  setNav(false);
  renderRoute();
}
const bellLabel = (n) => (n ? `Notifications, ${n} unread` : "Notifications");
// On narrow screens the navigation is a drawer. While closed it is inert (out of the tab order).
const narrowScreen = window.matchMedia("(max-width: 860px)");
function setNav(open, moveFocus) {
  const side = $(".side");
  if (!side) return;
  const isNarrow = narrowScreen.matches;
  const on = open && isNarrow;
  side.classList.toggle("open", on);
  document.body.classList.toggle("nav-open", on);
  side.inert = isNarrow && !open;
  const btn = $(".menu-btn");
  btn?.setAttribute("aria-expanded", String(on));
  btn?.setAttribute("aria-label", on ? "Close menu" : "Open menu");
  if (moveFocus) (on ? $(".nav a", side) : btn)?.focus();
}
narrowScreen.addEventListener?.("change", () => setNav(false));
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || $("dialog[open]")) return;
  if ($(".side.open")) setNav(false, true);
  else if ($("#notif-drawer")) closeNotifications(true);
});
document.addEventListener("click", (e) => {
  const d = $("#notif-drawer");
  if (d && !d.contains(e.target) && !e.target.closest("#bell-btn")) closeNotifications(false);
});
function closeNotifications(focusBell) {
  const d = $("#notif-drawer");
  if (!d) return;
  d.remove();
  $("#bell-btn")?.setAttribute("aria-expanded", "false");
  if (focusBell) $("#bell-btn")?.focus();
}
async function toggleNotifications(host, dot) {
  if ($("#notif-drawer")) return closeNotifications(true);
  const list = await api("/notifications");
  const setUnread = (n) => { dot.hidden = !n; dot.textContent = String(n || ""); $("#bell-btn")?.setAttribute("aria-label", bellLabel(n)); };
  const item = (n) => h("li", null, h("button", { type: "button", class: `notif ${n.read ? "" : "unread"}`, onclick: async () => {
    await api("/notifications/read", { body: { id: n.id } }).catch(() => {});
    await refreshMe().catch(() => {});
    closeNotifications(false);
    if (n.link) go(n.link);
  } }, h("span", { class: "row between" }, h("b", { class: "small" }, n.title), n.read ? null : h("span", { class: "pill pk plain" }, "New")), h("span", { class: "small muted" }, n.body), h("span", { class: "tiny muted" }, ago(n.created_at), n.link ? " · Open" : "")));
  const box = h("div", { class: "card drawer", id: "notif-drawer", role: "region", "aria-label": "Notifications" },
    h("div", { class: "card-head" }, h("h2", { tabindex: "-1" }, "Notifications"), h("div", { class: "right" }, list.some((n) => !n.read) ? h("button", { class: "btn sm ghost", type: "button", onclick: async () => { await api("/notifications/read", { body: { id: "all" } }); setUnread(0); closeNotifications(true); } }, "Mark all read") : null)),
    list.length ? h("ul", { class: "notif-list" }, list.map(item)) : empty("No notifications", "You're all caught up."));
  host.append(box);
  $("#bell-btn")?.setAttribute("aria-expanded", "true");
  ($("button.notif", box) || $("h2", box))?.focus?.();
}
async function signOut() {
  await api("/auth/logout", { body: {} }).catch(() => {});
  announceSession();
  GLD.state.me = null;
  location.hash = "";
  renderLogin();
}

// ---------------------------------------------------------------- sign-in
// ---------------------------------------------------------------- public screens (signed out)
const COUNTRIES = ["India", "United Kingdom", "Germany", "France", "Ireland", "Singapore", "United States", "Australia", "Canada", "Netherlands", "Spain", "United Arab Emirates", "Philippines", "Malaysia", "Thailand", "Vietnam", "Japan"];
const field = (label, input, help) => h("label", { class: "field" }, h("span", null, label, input?.required ? h("span", { class: "req-mark", "aria-hidden": "true" }, " *") : null), input, help ? h("span", { class: "help" }, help) : null);
const input = (attrs) => h("input", { class: "input", ...attrs });
const backToSignIn = () => h("a", { class: "small", href: "#/" }, "Back to sign in");

const APP_TITLE = "Pynk Counsel";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Plain-language text for a failed sign-in. */
function signInError(x) {
  if (!(x instanceof ApiError)) return "We couldn't reach Pynk Counsel. Check your internet connection and try again.";
  if (x.status === 401) return "The email or password you entered is incorrect. Check them and try again.";
  if (x.status >= 500) return "Something went wrong on our side. Please try again in a moment.";
  return x.message; // e.g. too many attempts
}
/** A labelled control with an inline error message linked by aria-describedby. */
function loginField({ id, label, control, body, aside, after }) {
  const msg = h("div", { class: "field-error", id: `${id}-error`, hidden: true });
  control.setAttribute("aria-describedby", `${id}-error`);
  return {
    wrap: h("div", { class: "lf" }, h("div", { class: "lf-head" }, h("label", { for: id }, label), aside || null), body || control, after || null, msg),
    setError(text) {
      msg.replaceChildren(...(text ? [icon("alert"), h("span", null, text)] : []));
      msg.hidden = !text;
      if (text) control.setAttribute("aria-invalid", "true"); else control.removeAttribute("aria-invalid");
    },
  };
}

function signInView(cfg) {
  const email = h("input", { class: "input", type: "email", name: "email", id: "login-email", autocomplete: "username", inputmode: "email", autocapitalize: "none", spellcheck: "false", placeholder: "name@company.com", required: true });
  const pw = h("input", { class: "input", type: "password", name: "password", id: "login-password", autocomplete: "current-password", placeholder: "Enter your password", required: true });
  const eye = h("button", { type: "button", class: "pw-toggle", id: "toggle-password", "aria-controls": "login-password", "aria-pressed": "false", "aria-label": "Show password", title: "Show password" }, icon("eye"));
  eye.addEventListener("click", () => {
    const show = pw.type === "password";
    pw.type = show ? "text" : "password";
    const label = show ? "Hide password" : "Show password";
    eye.setAttribute("aria-pressed", String(show));
    eye.setAttribute("aria-label", label);
    eye.title = label;
    eye.replaceChildren(icon(show ? "eyeOff" : "eye"));
  });
  const caps = h("div", { class: "field-hint", id: "caps-hint", hidden: true }, icon("alert"), "Caps Lock is on");
  const capsCheck = (e) => { if (e.getModifierState) caps.hidden = !e.getModifierState("CapsLock"); };
  pw.addEventListener("keydown", capsCheck);
  pw.addEventListener("keyup", capsCheck);
  pw.addEventListener("blur", () => { caps.hidden = true; });

  const emailF = loginField({ id: "login-email", label: "Email address", control: email });
  const pwF = loginField({ id: "login-password", label: "Password", control: pw, body: h("div", { class: "pw-wrap" }, pw, eye), after: [caps, h("div", { class: "lf-after" }, h("a", { class: "lf-link", href: "#/forgot", id: "forgot-link" }, "Forgot password?"))] });
  const alert = h("div", { class: "form-alert", id: "login-alert", role: "alert" });
  const showAlert = (text) => alert.replaceChildren(icon("alert"), h("span", null, text));
  const submit = h("button", { class: "btn dark lg login-submit", type: "submit", id: "login-submit" }, "Sign in");

  let tried = false;
  let pending = false;
  const validate = () => {
    const value = email.value.trim();
    const emailMsg = !value ? "Enter your email address." : !EMAIL_RE.test(value) ? "Enter a valid email address, like name@company.com." : "";
    const pwMsg = pw.value ? "" : "Enter your password.";
    emailF.setError(emailMsg);
    pwF.setError(pwMsg);
    return emailMsg ? email : pwMsg ? pw : null;
  };
  const setLoading = (on) => {
    pending = on;
    submit.disabled = on;
    submit.setAttribute("aria-busy", String(on));
    submit.replaceChildren(...(on ? [h("span", { class: "spinner", "aria-hidden": "true" }), "Signing in…"] : ["Sign in"]));
    email.readOnly = on;
    pw.readOnly = on;
  };
  for (const el of [email, pw]) el.addEventListener("input", () => { alert.replaceChildren(); if (tried) validate(); });

  const form = h("form", { class: "login-box", id: "login-form", novalidate: true, "aria-labelledby": "login-title", onsubmit: async (e) => {
    e.preventDefault();
    if (pending) return; // one request at a time
    tried = true;
    alert.replaceChildren();
    const invalid = validate();
    if (invalid) return invalid.focus();
    setLoading(true);
    try {
      await api("/auth/login", { body: { email: email.value.trim(), password: pw.value }, allow401: true });
      announceSession();
      history.replaceState(null, "", location.pathname + location.search + "#/"); // no hashchange: the form stays busy until the app opens
      await boot();
    } catch (x) {
      setLoading(false);
      showAlert(signInError(x));
      if (x instanceof ApiError && x.status === 401) { pw.focus(); pw.select(); }
    }
  } },
    h("div", { class: "login-head" }, h("h1", { id: "login-title" }, "Welcome back"), h("p", null, "Sign in to your Pynk Counsel workspace.")),
    alert, emailF.wrap, pwF.wrap, submit);
  return { node: form, focus: email };
}

/** Password + confirmation fields with a shared check. */
function passwordPair(cfg, label = "Password") {
  const pw = input({ type: "password", autocomplete: "new-password", required: true, minlength: String(cfg.password_min), id: "new-password" });
  const confirm = input({ type: "password", autocomplete: "new-password", required: true, id: "confirm-password" });
  return {
    nodes: [field(label, pw, `At least ${cfg.password_min} characters. A short sentence works well.`), field("Confirm password", confirm)],
    value: () => pw.value,
    check: () => (pw.value !== confirm.value ? "The passwords don't match." : pw.value.length < cfg.password_min ? `Use at least ${cfg.password_min} characters.` : null),
  };
}

function accountForm(title, lead, fields, submitLabel, onSubmit) {
  const err = h("div");
  const submit = h("button", { class: "btn dark lg", type: "submit", id: "account-submit" }, submitLabel);
  const form = h("form", { class: "login-box", onsubmit: async (e) => {
    e.preventDefault();
    clear(err);
    await busy(submit, async () => {
      try { await onSubmit(err); } catch (x) { err.append(errorBox(x)); }
    });
  } }, h("div", null, h("h1", null, title), h("p", { class: "muted", u: "u-mt-4" }, lead)), ...fields, err, submit, backToSignIn());
  return form;
}

function forgotView() {
  const email = input({ type: "email", required: true, autocomplete: "email", id: "fp-email" });
  const err = h("div");
  const submit = h("button", { class: "btn dark lg", type: "submit", id: "fp-submit" }, "Request a reset");
  const box = h("form", { class: "login-box", onsubmit: async (e) => {
    e.preventDefault();
    clear(err);
    await busy(submit, async () => {
      try {
        await api("/auth/forgot", { body: { email: email.value } });
        clear(box).append(h("div", null, h("h1", null, "Request received"), h("p", { class: "muted", id: "fp-done", u: "u-mt-4" }, "If an account exists for that email, GLD's team has been asked to send you a one-time reset link. It works for one hour.")), backToSignIn());
      } catch (x) { err.append(errorBox(x)); }
    });
  } }, h("div", null, h("h1", null, "Forgot your password?"), h("p", { class: "muted", u: "u-mt-4" }, "Enter your account email and we'll arrange a one-time reset link.")), field("Email", email), err, submit, backToSignIn());
  return { node: box, focus: email };
}

function resetView(cfg, token) {
  const pw = passwordPair(cfg, "New password");
  const node = accountForm("Choose a new password", "This link works once. You'll be signed out everywhere else.", pw.nodes, "Set new password", async (err) => {
    const problem = pw.check();
    if (problem) return err.append(errorBox(problem));
    await api("/auth/reset", { body: { token, password: pw.value() } });
    history.replaceState(null, "", location.pathname + "#/");
    await renderLogin();
    toast("Password updated. Sign in with your new password.");
  });
  return { node, focus: $("input", node) };
}

async function renderLogin() {
  const root = $("#root");
  if (!GLD.state.authConfig) GLD.state.authConfig = await api("/auth/config", { allow401: true }).catch(() => ({ signup: false, password_min: 12 }));
  if (!GLD.state.meta) GLD.state.meta = await api("/meta", { allow401: true }).catch(() => null);
  const cfg = GLD.state.authConfig;
  const hash = location.hash || "#/";
  const view = hash.startsWith("#/reset/") ? resetView(cfg, decodeURIComponent(hash.slice(8)))
    : hash === "#/forgot" ? forgotView()
    : signInView(cfg);
  // Old #/signup and #/apply links show sign-in: only a PYNK Admin creates accounts.
  const signingIn = !(hash.startsWith("#/reset/") || hash === "#/forgot");
  document.title = `${signingIn ? "Sign in" : "Account"} · Pynk Counsel`;
  clear(root).append(h("div", { class: "login" },
    h("aside", { class: "login-art", "aria-label": "About Pynk Counsel" },
      loginBrand(),
      h("div", { class: "login-pitch" },
        h("p", { class: "login-eyebrow" }, "AI legal workspace for business"),
        h("h2", { class: "login-headline" }, h("span", null, "Legal clarity."), " ", h("span", null, "Smarter decisions.")),
        h("p", { class: "login-lead" }, "Upload contracts and legal documents for a structured AI analysis of the issues, risks and next steps, then consult a qualified attorney in your jurisdiction when the matter needs one."),
        loginVisual()),
      h("p", { class: "login-legal" }, `© ${new Date().getFullYear()} Pynk. AI analysis is information, not legal advice.`)),
    h("main", { class: "login-main" },
      h("div", { class: "login-top" }, loginBrand(), themeSwitch({ labels: true })),
      h("div", { class: "login-center" },
        h("div", { class: "login-card" }, view.node),
        signingIn ? h("p", { class: "login-note", id: "login-access-note" }, "Need access? Your Pynk Counsel administrator can create an account for you.") : null))));
  view.focus?.focus();
}

/**
 * First sign-in of an account a PYNK Admin created: the temporary password must be replaced before
 * anything else (the API refuses other requests until then). Uses the normal password change.
 */
async function renderFirstLogin() {
  const root = $("#root");
  if (!GLD.state.authConfig) GLD.state.authConfig = await api("/auth/config", { allow401: true }).catch(() => ({ signup: false, password_min: 12 }));
  const cfg = GLD.state.authConfig;
  const me = GLD.state.me.user;
  const current = input({ type: "password", autocomplete: "current-password", required: true, id: "fl-current" });
  const pw = passwordPair(cfg, "New password");
  const err = h("div");
  const submit = h("button", { class: "btn dark lg", type: "submit", id: "fl-submit" }, "Set password and continue");
  const form = h("form", { class: "login-box", id: "first-login-form", onsubmit: async (e) => {
    e.preventDefault();
    clear(err);
    const problem = pw.check();
    if (problem) return err.append(errorBox(problem));
    await busy(submit, async () => {
      try {
        await api("/me/password", { body: { current_password: current.value, new_password: pw.value() } });
        await boot();
        toast("Password changed. Welcome to Pynk Counsel.");
      } catch (x) { err.append(errorBox(x)); }
    });
  } },
    h("div", null, h("h1", null, "Choose your own password"),
      h("p", { class: "muted", u: "u-mt-4" }, `Welcome, ${me.name}. Your account (${me.email}) was created by a PYNK Admin with a temporary password. Enter it below, then choose your own password to continue.${me.temporary_password_expires_at ? ` The temporary password works until ${new Date(me.temporary_password_expires_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.` : ""}`)),
    field("Temporary password", current), ...pw.nodes, err, submit,
    h("button", { type: "button", class: "btn ghost sm", id: "fl-signout", onclick: () => signOut() }, "Sign out"));
  document.title = "Choose your password · Pynk Counsel";
  clear(root).append(h("div", { class: "login login-single" },
    h("main", { class: "login-main" },
      h("div", { class: "login-top" }, loginBrand(), themeSwitch({ labels: true })),
      h("div", { class: "login-center" }, h("div", { class: "login-card" }, form)))));
  current.focus();
}

function loginBrand() {
  return h("div", { class: "login-brand" }, pynkLogo(), h("span", { class: "login-brand-name" }, "Counsel"));
}
/** A quiet product illustration: a document mid-analysis and attorney support. Decorative only. */
function loginVisual() {
  const line = (w) => h("span", { class: "lv-line", style: { width: w } });
  return h("div", { class: "lv", "aria-hidden": "true" },
    h("div", { class: "lv-card" },
      h("div", { class: "lv-head" },
        h("span", { class: "lv-doc" }, icon("doc")),
        h("div", { class: "lv-title" }, h("b", null, "Master services agreement"), h("span", null, "PDF · 12 pages")),
        h("span", { class: "lv-pill" }, icon("spark"), "Analysed")),
      h("div", { class: "lv-body" },
        line("92%"), line("80%"),
        h("div", { class: "lv-flag" }, h("span", { class: "lv-tag" }, "Clause 9.2 · Limitation of liability"), line("86%"), line("58%")),
        line("88%"), line("46%")),
      h("div", { class: "lv-stats" },
        h("div", { class: "lv-stat" }, h("span", null, "Risk level"), h("b", null, h("i", { class: "lv-dot" }), "Medium")),
        h("div", { class: "lv-stat" }, h("span", null, "Clauses"), h("b", null, "18 reviewed")),
        h("div", { class: "lv-stat" }, h("span", null, "Jurisdiction"), h("b", null, "United Kingdom")))),
    h("div", { class: "lv-float" },
      h("span", { class: "lv-avatar" }, icon("scale")),
      h("div", null, h("b", null, "Attorney review"), h("span", null, "Qualified counsel when you need it"))));
}

/** Change-password card, shared by every role's settings page. */
GLD.passwordCard = function passwordCard() {
  const cfg = { password_min: GLD.state.authConfig?.password_min ?? 12 };
  const current = input({ type: "password", autocomplete: "current-password", required: true, id: "cp-current" });
  const pw = passwordPair(cfg, "New password");
  const err = h("div");
  const submit = h("button", { class: "btn dark", type: "submit", id: "cp-submit" }, "Change password");
  const form = h("form", { class: "stack", onsubmit: async (e) => {
    e.preventDefault();
    clear(err);
    const problem = pw.check();
    if (problem) return err.append(errorBox(problem));
    await busy(submit, async () => {
      try { await api("/me/password", { body: { current_password: current.value, new_password: pw.value() } }); form.reset(); toast("Password changed. Other sessions were signed out."); }
      catch (x) { err.append(errorBox(x)); }
    });
  } }, field("Current password", current), ...pw.nodes, err, h("div", null, submit));
  form.classList.add("pw-form");
  return card("Password", form);
};

async function boot() {
  try { GLD.state.me = (await api("/session", { allow401: true })).signed_in ? await api("/me", { allow401: true }) : null; }
  catch { GLD.state.me = null; }
  if (!GLD.state.me) return renderLogin();
  if (GLD.state.me.user.must_change_password) return renderFirstLogin();
  if (!GLD.state.meta) GLD.state.meta = await api("/meta");
  renderShell();
}
/**
 * Makes this tab follow the browser's session. All tabs share one sign-in cookie, so signing in
 * as another user (or signing out) in one tab changes who every other tab acts as.
 * Returns true when the signed-in user changed and the page was re-rendered.
 */
let syncing = null;
function syncSession() {
  if (!syncing) syncing = (async () => {
    const before = GLD.state.me?.user;
    let now = null;
    try { now = (await api("/session", { allow401: true, noSync: true })).signed_in ? await api("/me", { allow401: true, noSync: true }) : null; }
    catch { return false; }
    if (!before) return false;
    if (!now) { GLD.state.me = null; location.hash = ""; renderLogin(); toast("You were signed out in another tab."); return true; }
    if (now.user.id === before.id) return false;
    GLD.state.me = now;
    location.hash = "#/";
    renderShell();
    toast(`Another tab signed in as ${now.user.name} (${now.user.role}). This tab now shows that account.`);
    return true;
  })().finally(() => { syncing = null; });
  return syncing;
}
/** Tells other open tabs that the sign-in changed, so they follow at once. */
function announceSession() { try { localStorage.setItem("gld-session", String(Date.now())); } catch { /* storage blocked */ } }
window.addEventListener("storage", (e) => { if (e.key === "gld-session" && GLD.state.me) syncSession(); });
window.addEventListener("focus", () => { if (GLD.state.me) syncSession(); });
async function refreshMe() {
  GLD.state.me = await api("/me");
  const dot = $(".bell .dot");
  if (dot) { dot.hidden = !GLD.state.me.unread; dot.textContent = String(GLD.state.me.unread || ""); }
  $("#bell-btn")?.setAttribute("aria-label", bellLabel(GLD.state.me.unread));
}
GLD.start = boot;
Object.assign(GLD, { COUNTRIES, h, append, $, $, clear, icon, money, when, day, ago, human, initials, statusPill, riskPill, confPill, samplePill, layerTag, api, errorBox, toast, busy, loading, empty, emptyInline, modal, confirmDialog, table, dataTable, stat, pageHead, card, readTextFile, UPLOAD_ACCEPT, route, go, refreshMe, renderRoute, fieldError, clearFieldErrors, plainIssue });
