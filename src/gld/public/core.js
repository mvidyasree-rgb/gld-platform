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
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, String(v));
    }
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
  succeeded: ["Paid", "ok"], failed: ["Failed", "risk"], requires_confirmation: ["Awaiting confirmation", "warn"], refunded: ["Refunded", ""],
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
function errorBox(err) {
  const issues = err?.body?.issues;
  return h("div", { class: "error", role: "alert" }, err?.message || String(err), issues?.length ? h("ul", { style: { margin: "6px 0 0", paddingLeft: "18px" } }, issues.map((i) => h("li", null, `${i.path ? i.path + ": " : ""}${i.message}`))) : null);
}
function toast(text, kind = "") {
  const t = h("div", { class: `toast ${kind}` }, text);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 4200);
}
/** Runs an async action with the button busy; shows errors as a toast. Returns the result or undefined. */
async function busy(btn, fn) {
  const label = [...btn.childNodes];
  btn.disabled = true;
  btn.replaceChildren(h("span", { class: "spinner" }), " Working…");
  try { return await fn(); }
  catch (e) {
    const issue = e.body?.issues?.[0];
    if (e.status !== 401) toast(issue ? `${e.message} ${issue.path ? human(issue.path.split(".")[0]) + ": " : ""}${issue.message}` : e.message || String(e), "error");
    return undefined;
  }
  finally { btn.disabled = false; btn.replaceChildren(...label); }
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
function modal(title, body, foot, wide) {
  const close = () => ov.remove();
  const ov = h("div", { class: "overlay", onclick: (e) => { if (e.target === ov) close(); } },
    h("div", { class: `modal${wide ? " wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": title },
      h("div", { class: "modal-head" }, h("h2", null, title), h("button", { class: "btn ghost icon-btn", style: { marginLeft: "auto" }, "aria-label": "Close", onclick: close }, icon("x"))),
      h("div", { class: "modal-body" }, body),
      foot ? h("div", { class: "modal-foot" }, foot) : null));
  document.addEventListener("keydown", function esc(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc); } });
  document.body.append(ov);
  setTimeout(() => ov.querySelector("input, textarea, select, button.btn:not(.ghost)")?.focus(), 30);
  return { close, el: ov };
}
function table(cols, rows, onRow) {
  return h("div", { class: "table-wrap" }, h("table", { class: "table" },
    h("thead", null, h("tr", null, cols.map((c) => h("th", { style: c.width ? { width: c.width } : null }, c.label)))),
    // data-label lets narrow screens show each row as a labelled card (see app.css).
    h("tbody", null, rows.map((r) => h("tr", { class: onRow ? "click" : "", tabindex: onRow ? "0" : null, onclick: onRow ? () => onRow(r) : null, onkeydown: onRow ? (e) => { if (e.key === "Enter") onRow(r); } : null }, cols.map((c) => h("td", { "data-label": c.label || "" }, c.render(r))))))));
}
/** A KPI tile. opts.kind: "ai" (AI Legal Engine), "at" (Attorney Services), "warn" (needs action); opts.icon names an icon. */
function stat(label, value, hint, opts = {}) {
  return h("div", { class: `card stat ${opts.kind || ""}` },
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
  const hash = location.hash || "#/";
  const m = match(hash) || match("#/");
  const seq = ++renderSeq;
  const page = $("#page");
  if (!page) return renderShell();
  highlightNav(hash);
  $(".side")?.classList.remove("open");
  clear(page).append(loading());
  $("#crumb").textContent = m?.r.title || "";
  try {
    const node = await m.r.render(m.params);
    if (seq !== renderSeq) return;
    clear(page).append(node);
    page.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } catch (e) {
    if (seq !== renderSeq || e.status === 401) return;
    clear(page).append(pageHead("Something went wrong"), errorBox(e));
  }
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
function highlightNav(hash) {
  const path = hash.split("?")[0];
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
  const roleLabel = { customer: me.organisation ? `${me.organisation.name}` : "Customer", attorney: "Counsel · Attorney", admin: "Pynk Admin · GLD Ops" }[role];
  const bellDot = h("span", { class: "dot", hidden: !me.unread }, String(me.unread || ""));
  const drawerHost = h("div");
  const root = $("#root");
  document.title = APP_TITLE;
  clear(root).append(
    h("div", { class: "app" },
      h("aside", { class: "side", "aria-label": "Main navigation" },
        h("a", { class: "brand", href: "#/", "aria-label": "Global Legal Desk by Pynk, home" }, pynkLogo(), h("div", { class: "brand-name" }, "Global Legal Desk")),
        h("nav", { class: "nav" }, nav.map((n) => (n.section ? h("div", { class: "nav-label" }, n.section) : h("a", { href: n.href, class: n.layer ? `${n.layer}-link` : "" }, icon(n.icon), n.label)))),
        h("div", { class: "side-foot" },
          h("div", { class: "who" }, h("div", { class: `avatar ${role === "attorney" ? "at" : ""}` }, initials(me.user.name)), h("div", { style: { minWidth: 0 } }, h("div", { class: "who-name" }, me.user.name), h("div", { class: "who-role" }, roleLabel))),
          h("div", { class: "row between" }, themeSwitch(), h("button", { class: "btn ghost sm", onclick: signOut }, icon("out"), "Sign out")))),
      h("div", { class: "main" },
        h("header", { class: "top" },
          h("button", { class: "btn ghost icon-btn menu-btn", "aria-label": "Open menu", onclick: () => $(".side").classList.toggle("open") }, icon("menu")),
          h("div", { class: "crumbs" }, h("b", { id: "crumb" })),
          h("div", { class: "spacer" }),
          role === "customer" ? h("a", { class: "btn ai sm top-cta", href: "#/ai", "aria-label": "Start a legal matter" }, icon("plus"), h("span", { class: "cta-long" }, "Start a legal matter"), h("span", { class: "cta-short" }, "New")) : null,
          h("div", { class: "bell" }, h("button", { class: "btn ghost icon-btn", "aria-label": "Notifications", onclick: () => toggleNotifications(drawerHost, bellDot) }, icon("bell")), bellDot),
          drawerHost),
        h("main", { class: "page", id: "page", tabindex: "-1" }))));
  renderRoute();
}
async function toggleNotifications(host, dot) {
  if (host.firstChild) return clear(host);
  const list = await api("/notifications");
  const box = h("div", { class: "card drawer" },
    h("div", { class: "card-head" }, h("h2", null, "Notifications"), h("div", { class: "right" }, h("button", { class: "btn sm ghost", onclick: async () => { await api("/notifications/read", { body: { id: "all" } }); dot.hidden = true; clear(host); } }, "Mark all read"))),
    list.length ? list.map((n) => h("div", { class: `notif ${n.read ? "" : "unread"}`, onclick: async () => { await api("/notifications/read", { body: { id: n.id } }); clear(host); if (n.link) go(n.link); } }, h("b", { class: "small" }, n.title), h("span", { class: "small muted" }, n.body), h("span", { class: "tiny faint" }, ago(n.created_at)))) : empty("No notifications", "You're all caught up."));
  host.append(box);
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
const field = (label, input, help) => h("label", { class: "field" }, h("span", null, label), input, help ? h("span", { class: "help" }, help) : null);
const input = (attrs) => h("input", { class: "input", ...attrs });
const backToSignIn = () => h("a", { class: "small", href: "#/" }, "Back to sign in");

const APP_TITLE = document.title;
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
  const pwF = loginField({ id: "login-password", label: "Password", control: pw, body: h("div", { class: "pw-wrap" }, pw, eye), after: caps,
    aside: h("a", { class: "lf-link", href: "#/forgot", id: "forgot-link" }, "Forgot password?") });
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
    alert, emailF.wrap, pwF.wrap, submit,
    cfg.signup ? h("div", { class: "login-alt" },
      h("div", null, "New to Pynk Counsel? ", h("a", { href: "#/signup", id: "signup-link" }, "Create a business account")),
      h("div", null, "Are you a lawyer? ", h("a", { href: "#/apply", id: "apply-link" }, "Apply to join as an attorney"))) : null);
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
  } }, h("div", null, h("h1", null, title), h("p", { class: "muted", style: { marginTop: "4px" } }, lead)), ...fields, err, submit, backToSignIn());
  return form;
}

function signUpView(cfg) {
  if (!cfg.signup) return { node: h("div", { class: "login-box" }, h("h1", null, "Sign-up is closed"), h("p", { class: "muted" }, "Ask GLD for an account."), backToSignIn()) };
  const org = input({ required: true, autocomplete: "organization", id: "su-org" });
  const country = h("select", { class: "select", id: "su-country", required: true }, h("option", { value: "" }, "Choose…"), COUNTRIES.map((c) => h("option", null, c)));
  const name = input({ required: true, autocomplete: "name", id: "su-name" });
  const title = input({ autocomplete: "organization-title", id: "su-title", placeholder: "Optional, e.g. Head of HR" });
  const email = input({ type: "email", required: true, autocomplete: "email", id: "su-email" });
  const pw = passwordPair(cfg);
  const node = accountForm("Create a business account", "Your organisation gets its own private workspace. The AI legal engine is included in a 14-day trial.",
    [field("Organisation name", org), field("Country", country, "Where your organisation is based. You can ask about other jurisdictions."), field("Your name", name), field("Job title", title), field("Work email", email), ...pw.nodes],
    "Create account",
    async (err) => {
      const problem = pw.check();
      if (problem) return err.append(errorBox(problem));
      await api("/auth/signup/business", { body: { organisation: org.value, country: country.value, name: name.value, ...(title.value.trim() ? { title: title.value } : {}), email: email.value, password: pw.value() } });
      location.hash = "#/";
      announceSession();
      await boot();
      toast("Welcome to GLD. Start by describing a legal issue.");
    });
  return { node, focus: org };
}

function applyView(cfg) {
  if (!cfg.signup) return { node: h("div", { class: "login-box" }, h("h1", null, "Applications are closed"), h("p", { class: "muted" }, "Contact GLD to join the attorney network."), backToSignIn()) };
  const name = input({ required: true, autocomplete: "name", id: "ap-name", placeholder: "e.g. Adv. Priya Sharma" });
  const email = input({ type: "email", required: true, autocomplete: "email", id: "ap-email" });
  const countries = h("select", { class: "select", id: "ap-country", required: true }, h("option", { value: "" }, "Choose…"), COUNTRIES.map((c) => h("option", null, c)));
  const areas = h("div", { class: "row", style: { flexWrap: "wrap", gap: "8px" } }, (GLD.state.meta?.legal_areas ?? []).map((a) => h("label", { class: "row small" }, h("input", { type: "checkbox", value: a.id }), a.label)));
  const bar = input({ required: true, id: "ap-bar", placeholder: "e.g. Enrolled, Bar Council of Delhi" });
  const year = input({ type: "number", required: true, min: "1950", max: String(new Date().getFullYear()), id: "ap-year" });
  const headline = input({ id: "ap-headline", placeholder: "Optional, e.g. Employment disputes, Mumbai" });
  const pw = passwordPair(cfg);
  const node = accountForm("Apply as an attorney", "GLD checks your bar admission before matching you with clients. Until then you can sign in and complete your profile.",
    [field("Full name", name), field("Email", email), field("Jurisdiction you're admitted in", countries), h("div", { class: "field" }, h("span", null, "Practice areas"), areas), field("Bar admission", bar), field("Year admitted", year), field("Headline", headline), ...pw.nodes],
    "Submit application",
    async (err) => {
      const problem = pw.check();
      if (problem) return err.append(errorBox(problem));
      const practice = $$("input:checked", areas).map((c) => c.value);
      if (!practice.length) return err.append(errorBox("Choose at least one practice area."));
      await api("/auth/signup/attorney", { body: { name: name.value, email: email.value, password: pw.value(), countries: [countries.value], practice_areas: practice, bar_admission: bar.value, year_admitted: Number(year.value), headline: headline.value } });
      location.hash = "#/profile";
      announceSession();
      await boot();
      toast("Application received. GLD will verify your bar admission.");
    });
  return { node, focus: name };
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
        clear(box).append(h("div", null, h("h1", null, "Request received"), h("p", { class: "muted", id: "fp-done", style: { marginTop: "4px" } }, "If an account exists for that email, GLD's team has been asked to send you a one-time reset link. It works for one hour.")), backToSignIn());
      } catch (x) { err.append(errorBox(x)); }
    });
  } }, h("div", null, h("h1", null, "Forgot your password?"), h("p", { class: "muted", style: { marginTop: "4px" } }, "Enter your account email and we'll arrange a one-time reset link.")), field("Email", email), err, submit, backToSignIn());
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
    : hash === "#/signup" ? signUpView(cfg)
    : hash === "#/apply" ? applyView(cfg)
    : hash === "#/forgot" ? forgotView()
    : signInView(cfg);
  const signingIn = !(hash.startsWith("#/reset/") || ["#/signup", "#/apply", "#/forgot"].includes(hash));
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
        signingIn && !cfg.signup ? h("p", { class: "login-note" }, "Need access? Your Pynk Counsel administrator can create an account for you.") : null))));
  view.focus?.focus();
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
  return card("Password", form);
};

async function boot() {
  try { GLD.state.me = (await api("/session", { allow401: true })).signed_in ? await api("/me", { allow401: true }) : null; }
  catch { GLD.state.me = null; }
  if (!GLD.state.me) return renderLogin();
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
}
GLD.start = boot;
Object.assign(GLD, { COUNTRIES, h, append, $, $$, clear, icon, money, when, day, ago, human, initials, statusPill, riskPill, confPill, samplePill, layerTag, api, errorBox, toast, busy, loading, empty, emptyInline, modal, table, stat, pageHead, card, readTextFile, UPLOAD_ACCEPT, route, go, refreshMe, renderRoute });
