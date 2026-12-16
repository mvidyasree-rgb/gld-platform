// Knowledge-pack loader for the Singapore prototype. Not production code.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const KB_DIR = path.join(ROOT, "src/gld/knowledge/sg");

export function loadKb() {
  const packs = {};
  let rateTables = null;
  for (const f of fs.readdirSync(KB_DIR).filter((f) => f.endsWith(".json"))) {
    const j = JSON.parse(fs.readFileSync(path.join(KB_DIR, f), "utf8"));
    if (j.topic === "cpf_rate_tables") rateTables = j; else packs[j.topic] = j;
  }
  if (!rateTables) throw new Error("cpf_rate_tables.json missing");
  return { packs, rateTables };
}

/** A source reference with its verification levels. Never says "verified". */
export function sourceRef(kb, ref) {
  const [topic, id] = ref.split("/");
  const p = kb.packs[topic]?.provisions.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown provision ${ref}: a result may only cite provisions that exist`);
  const v = p.verification;
  return {
    ref, title: p.title, basis: p.basis, url: p.url, effective_from: p.effective_from ?? null,
    source_checked_on: v.source_checked.on, link_check: v.link_checked.status, section_cited: v.section_cited.status === "yes" ? v.section_cited.citation : null,
    lawyer_reviewed: v.lawyer_reviewed.status === "yes", legal_status: p.legal_status,
  };
}
