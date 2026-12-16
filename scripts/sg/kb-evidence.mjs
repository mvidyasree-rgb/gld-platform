// Generates docs/sg/KB_EVIDENCE.md from the Singapore knowledge packs. Not production code.
// Every number in the report is computed here from src/gld/knowledge/sg/*.json.
//
// Run:  node scripts/sg/kb-evidence.mjs                 (re-requests every source URL live)
//       node scripts/sg/kb-evidence.mjs --write         (also records each provision's link_checked result in the packs)
//       node scripts/sg/kb-evidence.mjs --no-url-check  (offline; link_checked shown as stored)
//
// Verification levels are kept separate and none of them means "legally verified":
//   source_checked  - rule written from an official page that was fetched and read
//   link_checked    - stored URL returned HTTP 2xx on the date recorded
//   section_cited   - basis names a statute section / guideline paragraph (copied from guidance, not read on SSO)
//   lawyer_reviewed - reviewed by a qualified Singapore lawyer (not done for any provision)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = path.join(root, "src/gld/knowledge/sg");
const today = new Date().toISOString().slice(0, 10);
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
const all = files.map((f) => ({ f, j: JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }));
const packs = all.filter((x) => x.j.provisions).map((x) => ({ file: `src/gld/knowledge/sg/${x.f}`, raw: x.j, ...x.j }));
const rateTables = all.find((x) => x.j.topic === "cpf_rate_tables")?.j ?? null;
const checkUrls = !process.argv.includes("--no-url-check");
const write = process.argv.includes("--write");
if (write && !checkUrls) { console.error("--write needs the live URL check"); process.exit(2); }

const host = (u) => new URL(u).hostname.replace(/^www\./, "");
async function check(url) {
  let last = "no response";
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const method of ["HEAD", "GET"]) {
      try {
        const r = await fetch(url, { method, redirect: "follow", signal: AbortSignal.timeout(30000), headers: { "user-agent": "Mozilla/5.0 (compatible; kb-evidence link check)" } });
        if (r.ok) return r.status;
        last = r.status;
      } catch { /* retry */ }
    }
  }
  return last;
}
const urlStatus = new Map();
if (checkUrls) {
  const urls = [...new Set(packs.flatMap((p) => p.provisions.flatMap((x) => [x.url, ...(x.additional_sources ?? [])])))];
  await Promise.all(urls.map(async (u) => urlStatus.set(u, await check(u))));
}
const ok2xx = (s) => typeof s === "number" && s >= 200 && s < 300;
const linkOf = (x) => (checkUrls ? { status: ok2xx(urlStatus.get(x.url)) ? "ok" : "failed", on: today, http_status: urlStatus.get(x.url) } : x.verification.link_checked);

if (write) {
  for (const p of packs) {
    for (const x of p.raw.provisions) x.verification.link_checked = linkOf(x);
    fs.writeFileSync(path.join(root, p.file), JSON.stringify(p.raw, null, 2) + "\n");
  }
}

// ---- integrity checks
const problems = [];
for (const p of packs) {
  const ids = new Set();
  for (const x of p.provisions) {
    if (ids.has(x.id)) problems.push(`${p.topic}: duplicate provision id ${x.id}`);
    ids.add(x.id);
    if (!x.url?.startsWith("https://")) problems.push(`${p.topic}/${x.id}: missing https URL`);
    const v = x.verification;
    if (!v?.source_checked || !v.link_checked || !v.section_cited || !v.lawyer_reviewed) problems.push(`${p.topic}/${x.id}: verification levels incomplete`);
    if (v?.lawyer_reviewed?.status === "yes" && !v.lawyer_reviewed.reviewer) problems.push(`${p.topic}/${x.id}: lawyer_reviewed without a named reviewer`);
    if (/legally verified/i.test(JSON.stringify({ ...x, legal_status: undefined, verification: undefined }))) problems.push(`${p.topic}/${x.id}: text claims "legally verified"`);
  }
  for (const c of p.checklist) for (const pid of c.provision_ids) if (!ids.has(pid)) problems.push(`${p.topic}/${c.id}: cites unknown provision ${pid}`);
  for (const d of p.deadlines ?? []) for (const pid of d.provision_ids) if (!ids.has(pid)) problems.push(`${p.topic}/${d.id}: cites unknown provision ${pid}`);
  for (const c of p.checklist) if (!["required", "recommended"].includes(c.severity)) problems.push(`${p.topic}/${c.id}: severity ${c.severity}`);
}
if (rateTables) for (const y of Object.values(rateTables.years ?? {})) if (!y.sha256 || !y.source_url) problems.push(`cpf_rate_tables: year ${y.year} lacks source hash or URL`);

const n = (a) => a.length;
const rows = packs.map((p) => {
  const prov = p.provisions;
  const lv = (k, s) => prov.filter((x) => (k === "link_checked" ? linkOf(x).status : x.verification[k].status) === s).length;
  return {
    file: p.file, topic: p.topic, source_checked_on: p.source_checked_on,
    provisions: n(prov), checklist: n(p.checklist),
    required: p.checklist.filter((c) => c.severity === "required").length,
    recommended: p.checklist.filter((c) => c.severity === "recommended").length,
    deadlines: n(p.deadlines ?? []), escalate: n(p.escalate_when ?? []), unverified: n(p.unverified ?? []),
    withEffective: prov.filter((x) => x.effective_from).length,
    sourceChecked: lv("source_checked", "yes"), linkOk: lv("link_checked", "ok"), sectionCited: lv("section_cited", "yes"), lawyerReviewed: lv("lawyer_reviewed", "yes"),
    directRead: prov.filter((x) => /downloaded and its text read directly/.test(x.verification.source_checked.method)).length,
    hosts: Object.entries(prov.reduce((a, x) => ((a[host(x.url)] = (a[host(x.url)] || 0) + 1), a), {})).map(([h, c]) => `${h} ${c}`).join(", "),
  };
});
const tot = (k) => rows.reduce((s, r) => s + r[k], 0);
const distinctUrls = checkUrls ? urlStatus.size : null;
const okUrls = [...urlStatus.values()].filter(ok2xx).length;
const failedUrls = [...urlStatus.entries()].filter(([, s]) => !ok2xx(s));
const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const linkCell = (x) => { const l = linkOf(x); return l.status === "not_run" ? "not run" : `${l.status} (${l.http_status}, ${l.on})`; };

let md = `# Singapore knowledge packs: evidence report

Generated by \`node scripts/sg/kb-evidence.mjs${write ? " --write" : ""}\` on ${today}. Every figure below is computed
from the JSON files listed; nothing is typed by hand. Source URLs were ${checkUrls ? "re-requested live while generating this report" : "not re-checked in this run (stored link-check results shown)"}.

> **Legal status: not legally verified.** No provision has been reviewed by a qualified Singapore lawyer. The product
> must not describe any of this content as legally verified or confirmed until that review is recorded per provision.

## Verification levels (kept separate; none of them means "legally verified")

| Level | Meaning | Provisions at this level |
|---|---|---|
| Source-checked | The rule was written from an official page (MOM, CPF Board, IRAS, PDPC, TAL, Judiciary) that was fetched and read; the URL is stored | **${tot("sourceChecked")} of ${tot("provisions")}**. ${tot("directRead")} were re-read directly from the downloaded page or PDF on 16 Dec 2026 with a verbatim \`source_quote\`; the rest were read by research agents on ${packs[0].source_checked_on} |
| Link-checked | The stored URL returned HTTP 2xx on the date recorded | ${checkUrls ? `**${tot("linkOk")} of ${tot("provisions")}** (${okUrls} of ${distinctUrls} distinct URLs, including additional sources, returned 2xx today)` : "stored results only"} |
| Section-cited | The basis names a statute section, schedule or guideline paragraph | **${tot("sectionCited")} of ${tot("provisions")}**. Copied from official guidance pages that quote them; none was read on Singapore Statutes Online (sso.agc.gov.sg), which refused automated access (HTTP 403) |
| Lawyer-reviewed | A qualified Singapore lawyer has reviewed the rule wording and coverage | **${tot("lawyerReviewed")} of ${tot("provisions")}. Not done for any provision.** |

## Counts by file

| File | Topic | Provisions | Checklist (required / recommended) | Deadlines | Escalation triggers | Unverified (held back) | Effective date recorded | Source-checked | Link OK | Section-cited | Lawyer-reviewed | Sources |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
${rows.map((r) => `| \`${r.file}\` | ${r.topic} | ${r.provisions} | ${r.checklist} (${r.required} / ${r.recommended}) | ${r.deadlines} | ${r.escalate} | ${r.unverified} | ${r.withEffective} | ${r.sourceChecked} | ${checkUrls ? r.linkOk : "-"} | ${r.sectionCited} | ${r.lawyerReviewed} | ${r.hosts} |`).join("\n")}
| **Total** | | **${tot("provisions")}** | **${tot("checklist")}** (${tot("required")} / ${tot("recommended")}) | **${tot("deadlines")}** | ${tot("escalate")} | **${tot("unverified")}** | ${tot("withEffective")} | ${tot("sourceChecked")} | ${checkUrls ? tot("linkOk") : "-"} | ${tot("sectionCited")} | **${tot("lawyerReviewed")}** | |

${failedUrls.length ? `URLs that did not return 2xx today:\n${failedUrls.map(([u, s]) => `- ${u} (${s})`).join("\n")}\n` : ""}
Integrity checks (every checklist item and deadline cites a provision that exists; no duplicate ids; every URL is https;
all four verification levels present on every provision; no provision text claims "legally verified"; severity is required/recommended only; rate tables carry a source hash):
${problems.length ? problems.map((p) => `- FAIL: ${p}`).join("\n") : "**all passed.**"}
`;

if (rateTables) {
  md += `\n## CPF rate tables (\`src/gld/knowledge/sg/cpf_rate_tables.json\`)\n\nExtracted by \`node scripts/sg/extract-cpf-tables.mjs\` from the official CPF Board PDFs. Each row was cross-checked against the PDF's printed maximum contribution on the $8,000 OW ceiling.\n\n| Year | Effective from | Source PDF | SHA-256 (first 16) | Schemes |\n|---|---|---|---|---|\n`;
  md += Object.values(rateTables.years).map((y) => `| ${y.year} | ${y.effective_from} | [${path.basename(new URL(y.source_url).pathname)}](${y.source_url}) | \`${y.sha256.slice(0, 16)}\` | ${Object.keys(y.tables).join(", ")} |`).join("\n") + "\n";
}

md += `
## Gaps (what the counts do not show)

1. **Not lawyer-reviewed.** A Singapore employment and data-protection lawyer must review each provision and record the review (\`verification.lawyer_reviewed\`) before the product may present it as confirmed.
2. **Statute sections are mostly missing** (${tot("provisions") - tot("sectionCited")} of ${tot("provisions")} provisions). SSO returned HTTP 403 to automated requests; a person must add sections from SSO.
3. **Effective dates:** ${tot("withEffective")} of ${tot("provisions")} provisions carry \`effective_from\`. The rest describe the rule as published on the source-check date.
4. **The employment terms pack has no deadlines list.** Its time limits (KETs within 14 days, salary within 7 days, overtime within 14 days) sit inside provision text and checklist items.
5. **No provision states that Singapore PRs do not need a work pass.** The routing rule that skips the work-pass agent for PRs is internal.
6. **The ${tot("unverified")} unverified items below are held back** and are never shown as facts.
7. **Coverage is curated, not exhaustive.** Anything outside the five topics must be answered as "not covered".
`;

for (const p of packs) {
  md += `\n---\n\n## ${p.topic} (\`${p.file}\`, source-checked ${p.source_checked_on})\n\n### Provisions (${n(p.provisions)})\n\n| id | Title | Basis cited | Effective from | Source | Source-checked | Link check | Section cited | Lawyer-reviewed |\n|---|---|---|---|---|---|---|---|---|\n`;
  md += p.provisions.map((x) => { const v = x.verification; return `| \`${x.id}\` | ${esc(x.title)} | ${esc(x.basis)} | ${x.effective_from ?? "not recorded"} | [${host(x.url)}](${x.url}) | ${v.source_checked.status} (${v.source_checked.on}${/directly/.test(v.source_checked.method) ? ", direct read, quote stored" : ", research agent"}) | ${linkCell(x)} | ${v.section_cited.status === "yes" ? esc(v.section_cited.citation) : "no"} | ${v.lawyer_reviewed.status} |`; }).join("\n");
  md += `\n\n### Checklist items (${n(p.checklist)})\n\n| id | Severity | Scope / stage | Check | Provisions |\n|---|---|---|---|---|\n`;
  md += p.checklist.map((c) => `| \`${c.id}\` | ${c.severity} | ${c.scope ? c.scope + (c.condition ? ` (if: ${esc(c.condition.question)})` : "") : c.applies_at ? `stage: ${c.applies_at.join(", ")}` : "employee"} | ${esc(c.check)} | ${c.provision_ids.map((i) => `\`${i}\``).join(", ")} |`).join("\n");
  md += `\n\n### Deadlines (${n(p.deadlines ?? [])})\n\n`;
  md += (p.deadlines ?? []).length ? `| id | What | When |\n|---|---|---|\n` + p.deadlines.map((d) => `| \`${d.id}\` | ${esc(d.what)} | ${esc(d.when)} |`).join("\n") : "_None stored for this topic (see gap 4)._";
  md += `\n\n### Unverified, held back (${n(p.unverified ?? [])})\n\n| Claim | Why it is not used |\n|---|---|\n`;
  md += (p.unverified ?? []).map((u) => `| ${esc(u.claim)} | ${esc(u.note)} |`).join("\n") + "\n";
}

fs.mkdirSync(path.join(root, "docs/sg"), { recursive: true });
fs.writeFileSync(path.join(root, "docs/sg/KB_EVIDENCE.md"), md);
console.log(JSON.stringify({ totals: { provisions: tot("provisions"), checklist: tot("checklist"), required: tot("required"), recommended: tot("recommended"), deadlines: tot("deadlines"), unverified: tot("unverified"), source_checked: tot("sourceChecked"), link_ok: checkUrls ? tot("linkOk") : null, section_cited: tot("sectionCited"), lawyer_reviewed: tot("lawyerReviewed"), withEffective: tot("withEffective") }, urls: { distinct: distinctUrls, ok: okUrls, failed: failedUrls }, wrote_link_checks: write, problems }, null, 1));
