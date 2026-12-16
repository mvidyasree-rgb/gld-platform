# Pynk Counsel: Singapore-first legal AI (design)

Status: design for stakeholder review (revision 3). No production code has been changed. **Not production-ready.**
Date: 16 December 2026 (revision 3 and revision 2; revision 1: 15 December 2026). Scope: Singapore only.
Topics: **five proposed topics, pending stakeholder confirmation**: employment terms, CPF and
payroll, termination and retrenchment, work passes, PDPA. The stakeholder asked for five agents; the
choice of these five topics is our proposal and has not been confirmed.

Companion documents for this review:
- [docs/sg/KB_EVIDENCE.md](sg/KB_EVIDENCE.md): evidence for the knowledge-pack counts, per-provision
  sources, verification status, link checks and gaps (generated from the JSON files).
- [docs/sg/PR_HIRE_WORKING_FLOW.md](sg/PR_HIRE_WORKING_FLOW.md): one complete working flow (hiring a
  Singapore PR), mandatory-coverage mechanism, and the four kinds of output.

### Changes in revision 3 (review findings on the PR-hire demo)
| Finding | Correction | Where |
|---|---|---|
| CPF age band changed on the birthday | Rates change from the first day of the month after the 55th/60th/65th/70th birthday (CPF Board wording) | `scripts/sg/lib/cpf.mjs`, provision `cpf-age-band-change` |
| 2027 CPF rates missing | Official 2027 tables extracted from CPF Board's PDF, effective 1 Jan 2027, with source hash | `cpf_rate_tables.json`, provision `cpf-rates-2027` |
| Year-to-date OW not used for the AW ceiling | AW ceiling = $102,000 minus this employer's OW subject to CPF for the year, recomputed at each AW payment and finalised in December or the last month; tested against CPF Board's worked examples | `cpf.mjs`, provision `cpf-aw-ceiling-method` |
| Severity mixed with status | `severity` (required / recommended) is separate from `status` (compliant / risk / needs_fact / not_applicable / unverified) | Section 3.7; `scripts/sg/lib/status.mjs` |
| KETs marked compliant with fields missing | Every MOM KET item checked one by one; one missing applicable item makes the KETs "risk" | `scripts/sg/lib/kets.mjs` |
| PDPA organisation duties marked "not triggered" | Employee-specific and organisation-wide checks separated; organisation items are never closed by default | `pdpa.json` `scope`, `pipeline.mjs` |
| "Verified" label unclear | Four separate levels per provision: source-checked, link-checked, section-cited, lawyer-reviewed. Nothing is called legally verified | Section 3.6; `docs/sg/KB_EVIDENCE.md` |
| Cost model not validated | Price source and date, multiplier check, cache minimum and TTL stated; estimated, counted and measured kept apart (measured: none) | Section 6; `scripts/sg/cost-model.mjs`, `measure-tokens.mjs` |
| Unsafe continuation | Missing facts, unsupported years and failed validations stop the calculation; no partial CPF figures are shown | `pipeline.mjs` release gate |
| Tests | 54 tests (52 pass, 2 marked todo), including CPF Board examples | `docs/sg/demo/test-results.txt` |

Remaining legal and technical gaps, including everything that needs a Singapore lawyer: [docs/sg/GAPS.md](sg/GAPS.md).

### Changes in revision 2
| Review point | Where addressed |
|---|---|
| 1. Topics are proposed, not approved | This header; section 2 |
| 2. How the agents are created and how they talk to the product | New section 3.0 |
| 3. Evidence for 119 / 74 / 35 | Section 4 and `docs/sg/KB_EVIDENCE.md` |
| 4. End-to-end PR-hire scenario | `docs/sg/PR_HIRE_WORKING_FLOW.md` sections 1 to 4 |
| 5. How mandatory requirements cannot be missed | Section 3.7 (summary); working flow section 5 |
| 6. Verified sources vs unverified vs calculations vs LLM text | Section 3.8 (summary); working flow section 6 |
| 7. Cost recalculated from actual pricing and measured token sizes | Section 6 (rewritten) |
| 8. Approved UI unchanged | Section 3.0 and working flow section 7: no screen, route or component changes |

This document covers the seven deliverables in section 8 of the brief:
1. existing architecture audit, 2. the five topics, 3. the five-agent architecture,
4. Singapore source list, 5. implementation roadmap, 6. API and infrastructure estimate,
7. testing strategy.

---

## 1. Existing architecture audit

### What happens to a customer question today

```
create matter (text / upload / voice)
  -> TriageService (rules)          area by keyword regex, country, facts, risk, follow-up questions
  -> [customer answers questions; re-triage each time]
  -> analyse():
       ResearchService               live web research (Claude + web search on official domains) when
                                     Claude is configured, else a sample library
       DraftReviewService (rules)    contract review against a default vendor playbook
       AIAnswerService               structure, risk and confidence from rules; the LLM writes only
                                     the executive summary
  -> AnswerOutput rendered by customer.js (laws, findings, risk, checklist, next steps, attorney CTA)
```

Code: `src/gld/services/matters.ts` (`analyse`), `triage.ts`, `research.ts`, `live_research.ts`,
`draft_review.ts`, `answer.ts`, `country_law.ts`, `scenarios.ts`; provider layer `src/gld/ai.ts`.

### Strengths to keep

| Area | Finding |
|---|---|
| Output contract | `AnswerOutput` is versioned and already has applicable laws with URL and effective date, findings with citation numbers, risk, confidence, compliance checklist, attorney recommendation and disclaimer. The UI renders all of it. New agents can fill the same shape, so **no UI change is needed**. |
| Honesty | Provenance on every output (`engine`, `verified`); a failed AI call falls back to rules and the failure is recorded, not hidden; disclaimer on every answer. |
| Provider layer | Claude (default `claude-opus-5-5`) then Gemini then rules, switchable with `GLD_AI`. JSON completer abstraction already exists. |
| Grounding pattern | `live_research.ts` already restricts web research to official domains (Singapore: sso.agc.gov.sg, mom.gov.sg, elitigation.sg, pdpc.gov.sg, iras.gov.sg, acra.gov.sg) and drops any point without a source. |
| Singapore content | `country_law.ts` has a Singapore profile (CPF, Local Qualifying Salary, contractor tests) with legal basis and check dates, used by the guided scenarios. |
| Run log | `runs.call(...)` records every module call with inputs and a one-line result: a ready-made audit trail. |
| Documents | PDF and .docx text extraction exists (`services/extract.ts`), with a clear error for scanned PDFs. |

### Gaps against the brief

| # | Gap | Impact |
|---|---|---|
| G1 | Routing is keyword regex over 8 broad areas, not intent. "My S Pass employee resigned, what do I owe?" spans three topics. | Wrong or partial routing. |
| G2 | No topic specialists. One generic research prompt serves every country and area. | Shallow answers, missed obligations. |
| G3 | Offline research library contains **only Indian sample sources**. Without Claude configured, a Singapore question gets no grounded research. | No Singapore answer in rules mode. |
| G4 | No structured Singapore knowledge base: only a handful of Singapore points in `country_law.ts`. | Cannot guarantee "do not miss essential requirements". |
| G5 | No embeddings or retrieval index; uploaded documents are passed as a 3,000-character excerpt. | Long contracts and handbooks are mostly unread. |
| G6 | Contract review uses a generic vendor playbook; nothing checks an employment contract against the Employment Act. | Document analysis is not Singapore-specific. |
| G7 | No answer-to-source validation step beyond live research's "drop unsupported points". The executive summary is free text; only minimum-wage figures are cross-checked. | Unsupported claims can reach the customer. |
| G8 | Claude calls use SDK defaults only (2 retries); no explicit 429 handling, caching or budget per matter. Live research runs a multi-search web session on every matter. | Cost and latency. |
| G9 | Out-of-scope handling is implicit: any country is answered. | Conflicts with "Singapore only". |
| G10 | No evaluation set of realistic Singapore scenarios. | Accuracy cannot be measured. |

---

## 2. Five proposed topics (pending stakeholder confirmation)

The stakeholder requested five Singapore agents. The five topics below are our recommendation, based
on what Singapore employers ask most and where missed obligations carry penalties. They are **not yet
confirmed**. The architecture does not depend on these exact topics: each agent is a definition plus a
knowledge pack, so a topic can be swapped (for example PDPA for commercial contracts) by replacing one
pack and its tests, without changing the orchestrator or the UI.

| # | Proposed agent | Why we propose it |
|---|---|---|
| A1 | Employment terms and contracts | Every Singapore employer; most uploaded documents are offer letters, contracts and handbooks. |
| A2 | CPF, payroll and statutory contributions | The stakeholder's "mandatory employer contributions"; monthly deadlines and penalties. |
| A3 | Termination, retrenchment and disputes | Highest-risk moments, hard deadlines (MOM notification, TADM claim windows). |
| A4 | Work passes and foreign manpower | Common for Singapore employers; qualifying salaries change often; criminal penalties under EFMA. |
| A5 | Personal data protection (PDPA) | Applies to every business; 3-day breach notification; fines up to 10% of turnover. |

Alternatives the stakeholder may prefer instead of one of the above: commercial contracts, company
secretarial / ACRA filings, payroll tax beyond IR8A, workplace safety and health.

**Decision needed:** confirm these five, or name replacements. Research already done (the five packs)
is reusable only for the topics that stay.

---

## 3. Five-agent architecture

### 3.0 Where the agents run and how they talk to the product

**Recommendation: build the agents inside the existing application**, as TypeScript modules in the
same Node server that serves the approved UI today (deployed from `main` by GitHub Actions to the
existing AWS Lightsail host, `deploy/`). No new service, no new screens.

"MyCloud" does not appear anywhere in the codebase or deployment files. We have assumed it means *a
hosted agent service in the cloud* (for example Anthropic's Managed Agents, or an agent builder in a
cloud platform) as opposed to code inside our application. If it is a specific product, please name it
and we will check the comparison below against it.

| | A. Inside our application (recommended) | B. Hosted agent service (e.g. Anthropic Managed Agents) | C. Separate agent microservice |
|---|---|---|---|
| What an "agent" is | A module: system prompt + knowledge pack + rules + calculators + one or two Claude API calls | A stored agent config; Anthropic runs the agent loop and a per-session sandbox | Same modules as A, behind its own HTTP API and deployment |
| Fit to this design | Good. The flow is a fixed workflow (gate, rules, a few LLM calls, validation), not an open-ended tool-using loop | Poor fit: built for long-running, tool-using agents; our rules and calculators would still have to run in our app | Works, but adds a network hop and a second deployment for no functional gain at MVP scale |
| Customer data (employment contracts hold personal data, PDPA) | Documents stay on our server; only the needed text is sent to the Claude API per call | Documents and session history are stored by the hosted service until deleted; extra data-processing review needed. Not eligible for zero data retention | Same as A, plus a second place holding data |
| Cost | Tokens only | Tokens plus session runtime | Tokens plus a second host |
| Change control | Prompts, packs and rules versioned in git and released with the app; tests run in the existing CI | Agent configs versioned in the provider; rules still in our repo: two places to keep in step | As A, but two release pipelines |
| Maturity | Uses the Claude Messages API the product already calls | Beta | As A |

**How the agents communicate with the product (option A).** All in-process; the browser and the API
routes do not change.

```
Browser (approved UI, unchanged)
  -> POST /matters/:id/analyse                        existing route (src/gld/http.ts)
     -> MatterService.analyse()                       existing entry point
        -> if Singapore matter and GLD_SG_AGENTS=on:  feature flag, off = today's behaviour
             SgOrchestrator.run(matter, documents)
               -> scope gate, routing, facts           rules + one Claude call
               -> agents A1..A5 in parallel            function calls, not network calls
                    each: rules + calculators          deterministic, no LLM
                          AiProvider.json(schema)      Claude Messages API over HTTPS, server-side key
               -> validator -> composer               rules
             returns AnswerOutput                      the same object the UI renders today
           else: existing pipeline (unchanged)
     -> saved to the matter, run log written          existing storage and run log
  <- UI renders AnswerOutput                          unchanged
```

Agents never call each other. The orchestrator holds one fact sheet per matter (from the question,
the follow-up answers and the documents) and gives each agent the facts and document passages it
needs. Every step, rule result and LLM call is written to the existing run log, so each answer can be
traced. Turning the feature flag off restores today's behaviour immediately.

### 3.1 Request flow

```
Matter (question + uploads)
  |
  v
Orchestrator ------------------------------------------------------------+
  1. Scope gate: Singapore? one of 5 topics?  -> no: transparent          |
     out-of-scope answer + attorney option (existing flow kept for        |
     documents, labelled "not covered by a Singapore specialist")          |
  2. Intent + topic classification (LLM, JSON; rules fallback)            |
     -> primary agent + up to 3 secondary agents                          |
  3. Clarifying questions: each agent declares the facts it needs          |
     (e.g. employee age band, citizenship, monthly basic salary);         |
     missing ones become the existing follow-up questions                 |
  4. Document routing: chunk + index uploads, send each agent only        |
     the chunks retrieved for its topic                                    |
  |                                                                        |
  v                                                                        |
Specialist agent(s) (A1..A5, run in parallel)                              |
  - system prompt (topic, Singapore only, cite-or-drop)                   |
  - retrieved provisions from the Singapore knowledge base                |
  - deterministic checklist + calculators (e.g. CPF)                      |
  - document clauses retrieved for the topic                              |
  -> AgentResult (JSON, schema-validated)                                 |
  |                                                                        |
  v                                                                        |
Validator (rules first, LLM second)                                        |
  - every claim cites a provision id that exists in the KB or a          |
    retrieved official page; figures in the text match the KB            |
  - drop / downgrade unsupported claims; flag stale provisions           |
  |                                                                        |
  v                                                                        |
Composer: merge agent results -> existing AnswerOutput  <-----------------+
  (laws, findings, compliance_checklist, risk, confidence, next steps,
   deadlines, attorney_reasons, limitations, disclaimer)
```

Everything after the orchestrator returns today's `AnswerOutput`, so screens, navigation and
workflows are unchanged. Each step is recorded through the existing run log.

### 3.2 What each agent contains

Each agent is a module `src/gld/agents/sg/<topic>.ts` built from one definition:

| Part | Content |
|---|---|
| `systemPrompt` | Role, Singapore-only scope, the facts it needs, output schema, cite-or-drop rule, escalation triggers. Frozen text so it is prompt-cached. |
| `knowledge` | The topic's knowledge pack (`src/gld/knowledge/sg/<topic>.json`): provisions with rule, basis, official URL, effective date, verified-on date, applies-to and exceptions. |
| `requiredFacts` | Facts that change the answer (e.g. citizenship/PR status, age, monthly salary, length of service, headcount, breach size). Missing ones become clarifying questions. |
| `checklist` | Compliance items linked to provisions, run deterministically against documents and facts (status required / check / risk / ok). |
| `calculators` | Pure functions where the law is arithmetic: CPF contributions by age band and wage band, statutory notice period by service, retrenchment notification test, Local Qualifying Salary test, SDL. Never left to the LLM. |
| `escalateWhen` | Conditions that force `attorney_recommended` (e.g. a filed TADM claim, a notifiable data breach, a pass refusal). |
| `limitations` | What the agent does not cover, shown on every answer. |

`AgentResult` (validated with zod):
`{ topic, answer_points: [{ text, provision_ids[], doc_refs[] }], checklist: ComplianceItem[],
risks: [{ text, level, provision_ids[] }], deadlines: [{ what, when, provision_ids[] }],
calculations[], clarifications_needed[], escalate: { needed, reasons[] }, out_of_scope_notes[] }`

### 3.3 Agent scopes

| Agent | Answers | Document analysis | Escalates when |
|---|---|---|---|
| A1 Employment terms | Coverage of the Employment Act and Part IV, KETs, payslips, salary timing and deductions, hours and overtime, leave (annual, sick, hospitalisation, maternity, paternity, shared parental, childcare), public holidays, flexible-work requests, fair employment, Workplace Fairness Act (not yet in force) | Employment contract, offer letter, handbook vs KETs and statutory minimums | Discrimination complaint, collective agreement, senior-executive bespoke terms |
| A2 CPF and payroll | Who CPF covers, 2026 rates by age and wage band, OW/AW ceilings, due dates and late interest, SDL, SHG funds, IR8A/AIS, IR21, work injury insurance, Local Qualifying Salary, Progressive Wage Model | Payslips, payroll exports, contracts (wage components, bonuses) | Back-payment exposure, CPF Board enforcement letter, tax structuring |
| A3 Termination | Notice and salary in lieu, misconduct inquiry, wrongful dismissal claims, final pay timing, retrenchment notification and benefit norms, retirement and re-employment (64/69 from 1 Jul 2026), EAP, restrictive covenants | Termination and retrenchment letters, settlement agreements | Any filed claim, pregnant employee, union involvement, non-compete enforcement |
| A4 Work passes | EFMA duties, EP and S Pass qualifying salaries (2026 and announced 2027), COMPASS, quotas and levies, Work Permit insurance and bond, job advertising (FCF), LQS, pass cancellation, IR21 | Offer letters for foreign hires, job ads | Pass refusal or appeal, MOM investigation, suspected illegal employment |
| A5 PDPA | Ten obligations, deemed consent, legitimate interests and business improvement exceptions, access and correction, breach assessment and 3-day notification, data intermediaries, transfers, DNC (21-day validity), NRIC, employee data, penalties | Privacy policy, data processing agreement, breach facts | A notifiable breach, PDPC investigation, cross-border transfer structures |

### 3.4 Orchestrator rules

- Scope gate first. Non-Singapore country, or a topic outside A1–A5: answer that it is outside the
  Singapore MVP, say what is not covered, keep document review and attorney matching available,
  set confidence to low and recommend an attorney. Never answer another country's law as if covered.
- Multi-topic questions call several agents in parallel; the composer merges, de-duplicates
  provisions and keeps each agent's checklist under its own heading.
- Clarifying questions are asked before analysis only when a missing fact changes a legal
  conclusion (e.g. citizenship decides whether CPF applies at all). Otherwise the answer states the
  assumption made.

### 3.5 LLM provider (section 6 of the brief)

- Keep `AiProvider` as the single entry point; add `json()` with schema validation and an explicit
  error policy: typed SDK errors, retry 429/5xx with the `retry-after` header, a per-matter call budget,
  and a recorded failure when the model cannot answer.
- No silent replacement: if the LLM is unavailable the answer says "AI analysis unavailable"; the
  deterministic checklist and calculations are still shown, labelled as rules output.
- Prompt caching on the frozen system prompt + knowledge pack (largest, most repeated input).
- Claude is the production provider; Gemini remains a UAT-only option (free tier: test data only).
- Live web research becomes a fallback for questions the knowledge base does not cover, restricted
  to the Singapore official domains, instead of running on every matter.

### 3.6 Knowledge repository and retrieval (section 5 of the brief)

- **Repository:** versioned JSON knowledge packs in `src/gld/knowledge/sg/` (one per topic), loaded
  into SQLite tables `kb_provisions` and `kb_chunks` at start-up. Each provision carries `basis`,
  `url`, `effective_from`, `source_checked_on`, `applies_to`, `exceptions`, `keywords`, and a
  `verification` record with four separate levels: `source_checked`, `link_checked`, `section_cited`,
  `lawyer_reviewed` (see `verification_levels` in each pack). Each provision also carries
  `legal_status: "Not legally verified: awaiting review by a qualified Singapore lawyer."`
- **Indexing:** provisions and uploaded-document chunks (about 800 tokens, with clause headings kept)
  are indexed with BM25 (no dependency, works offline) and with embeddings when an embedding
  provider is configured; results are merged (hybrid retrieval).
- **Embeddings:** Anthropic has no embeddings endpoint, so a separate provider is needed. Options:
  Voyage AI (Anthropic's recommended partner) or Gemini embeddings (a key is already supported).
  The design keeps embeddings optional behind an interface; the curated corpus (about 120 provisions)
  works well with BM25 alone, and embeddings matter most for long customer documents.
- **Validation:** every answer point must cite at least one retrieved provision; numbers in the
  answer are checked against the cited provision text; points that fail are removed and listed
  under limitations.
- **Freshness:** a provision whose `source_checked_on` is older than 180 days, or whose `effective_from`
  is in the future, is flagged ("announced, not yet in force" / "re-verify"). A scheduled job
  re-checks source URLs and reports pages that changed.
- **Never claimed as confirmed:** provenance stays `verified: false` until a qualified Singapore lawyer
  has reviewed the provision and the review is recorded in `verification.lawyer_reviewed` (reviewer and
  date); the UI already shows this. Source-checked, link-checked and section-cited are not legal verification.

### 3.7 How mandatory requirements cannot be silently missed (summary)

Full mechanism with the worked example: `docs/sg/PR_HIRE_WORKING_FLOW.md` section 5.

1. **Rules decide which agents run.** Deterministic triggers (e.g. a Citizen or PR employee always
   engages CPF; any uploaded employment contract engages employment terms, termination and PDPA). The
   LLM classifier may add agents, never remove a rule-triggered one.
2. **Every checklist item of every engaged agent is evaluated.** The registry is the union of the
   engaged packs' checklist items (61 in the PR-hire example, 51 of them required). Each result has two
   separate fields:
   - `severity` (from the pack): `required` or `recommended`. It says how important the item is.
   - `status` (computed): `compliant` (evidence shows it is met), `risk` (evidence shows it is not
     met), `needs_fact` (a fact or document is missing; a question is asked), `not_applicable` (an
     applicability rule excludes it, based on a stated fact) or `unverified` (the rule needed to decide
     is not source-checked in the knowledge base; lawyer review).
   Organisation-wide obligations (for example a PDPA breach-response plan) are never closed as "not
   applicable" by default: they stay `needs_fact` until the employer gives evidence or states that a
   condition does not apply.
3. **Rules set the status, not the LLM.** The LLM may extract clause values from a document, but
   each value must carry a quote found verbatim in the document; the status is computed by rules.
4. **Fail closed.** A value that could not be read never yields `compliant`; it yields `needs_fact`
   and a clarifying question. A CPF calculation with a missing fact or an unsupported year is refused
   and no CPF figure is shown anywhere. (The prototype hit exactly this case: see the working flow.)
5. **Validation and release gate.** Before release: every registry item has exactly one result, status
   and severity values are from the allowed lists, every cited provision exists, every quote is found
   verbatim in the document, and every `compliant` result has evidence. Any failure blocks the answer
   (`blocked`). A refused CPF calculation releases the rest as `incomplete` with low confidence.
   Confidence is never "high" while no provision is lawyer-reviewed.
6. **The checklist shown to the customer is built from rule dispositions**, not from LLM text, so an
   LLM cannot drop or soften an item.

Limit: the mechanism guarantees coverage of what is in the knowledge packs. It cannot cover an
obligation that is not in a pack; that is why the scope gate, lawyer review of the packs and the gap
list in the evidence report matter.

### 3.8 Four kinds of output, kept apart (summary)

| Kind | Example (PR-hire) | Produced by | Shown as |
|---|---|---|---|
| Source-checked provision (not legally verified) | "From 1 Jan 2026 total CPF for age above 55 to 60 is 34%" with CPF Board URL | Knowledge pack (source-checked and link-checked; not lawyer-reviewed) | Law or checklist item with source link, the verification levels and "checked on" date |
| Unverified knowledge | Whether a sign-on bonus is always Additional Wages |  Held back in the pack's `unverified` list | Never stated as fact; at most "not confirmed, not used" in limitations |
| Deterministic calculation | December 2026 CPF $4,420 (employee $2,340, employer $2,080); January 2027 $2,840 at the 2027 rates | Calculator code with inputs and provision ids | Figure with the inputs and rules used |
| LLM explanation | The executive summary and plain-English explanations | Claude, given only verified provisions and rule results | Labelled as an AI-written explanation; figures must match the calculation or the cited provision |

Details and the validation rules: working flow section 6.

---

## 4. Singapore legal knowledge sources

All provisions in the current packs cite pages fetched from these publishers on 15 December 2026.

| Publisher | Used for | Provisions |
|---|---|---|
| Ministry of Manpower (mom.gov.sg) | Employment Act guidance, leave, termination, retrenchment, retirement, work passes, COMPASS, LQS, PWM | 72 |
| CPF Board (cpf.gov.sg) | Contribution rates, ceilings, payment and penalties | 14 |
| PDPC (pdpc.gov.sg) | PDPA advisory guidelines, breach notification, DNC, NRIC, enforcement | 24 |
| IRAS (iras.gov.sg) | IR8A / AIS, IR21 tax clearance | 6 |
| Tripartite Alliance (tal.sg, TAFEP, TADM) | Fair employment, Workplace Fairness Act, wrongful dismissal process | 2 |
| Singapore Courts (judiciary.gov.sg) | Employment Claims Tribunals | 1 |
| Singapore Statutes Online (sso.agc.gov.sg) | Primary legislation and section numbers | 0, see below |

Knowledge packs today (revision 3): 123 provisions, 75 checklist items (64 required, 11 recommended), 36
deadlines, 35 unverified items held back, plus the CPF rate tables for 2026 and 2027. These counts, the per-provision source list, the live link
check (82 of 82 distinct source URLs loaded on 16 Dec 2026) and the gaps are in
[docs/sg/KB_EVIDENCE.md](sg/KB_EVIDENCE.md), generated by `node scripts/sg/kb-evidence.mjs` from:
`src/gld/knowledge/sg/cpf_payroll.json`, `employment_terms.json`, `pdpa.json`, `termination.json`,
`work_passes.json`, `cpf_rate_tables.json`.

**Verification status, stated plainly:** every provision was written from an official page that was
fetched and read (by research agents on 15 Dec 2026; 9 CPF and KET provisions re-read directly on 16 Dec 2026
with a stored quote), and its URL is stored and link-checked. **No provision has been reviewed by a
Singapore lawyer, and none may be called legally verified.** Only 33 of 123 cite a section or paragraph, and those numbers come
from the guidance pages, not from the statutes themselves. Only 35 of 123 record an effective date.

**Known gaps to close before launch**
- Section numbers: sso.agc.gov.sg blocks automated fetching (HTTP 403). Packs cite the Act and the
  official guidance page instead; section numbers must be added by a person reading SSO.
- Items held back as unverified include: Employment Act section numbers, KETs legal scope details,
  Workplace Fairness Act claim limits, CPF Act sections, the classification of sign-on bonuses and
  transport allowances as AW/OW, foreign worker levy rates by sector, restrictive-covenant guideline status, data
  portability commencement, TADM fees (two official pages differ).
- Resolved in revision 3 from the official CPF PDFs: the 2027 rates (now stored with effective date
  1 Jan 2027) and the possible employee-share typo for age 55–60 (the rate table governs).

---

## 5. Implementation roadmap

| Phase | Work | Exit criteria |
|---|---|---|
| 0. Sign-off (now) | Stakeholder review of this design; Singapore lawyer review of the five knowledge packs; fill section numbers from SSO | Packs marked reviewed, version 1.0 |
| 1. Foundation (1 week) | KB loader + SQLite tables, BM25 retrieval, `AgentResult` schema, provider hardening (typed errors, 429 retry, budgets, caching), run-log entries | Unit tests for retrieval and schema; no behaviour change for existing matters |
| 2. Agents (2 weeks) | Five agent definitions, calculators (CPF, notice, retrenchment notification, LQS), deterministic checklist runner, document chunking and per-topic retrieval | Each agent passes its scenario set in rules mode and with Claude |
| 3. Orchestrator (1 week) | Scope gate, LLM topic classification with rules fallback, clarifying questions from `requiredFacts`, parallel agent calls, composer into `AnswerOutput` | Routing accuracy target met on the routing test set |
| 4. Validation and freshness (1 week) | Claim-to-source validator, figure checks, stale-provision flags, scheduled source re-check | Zero unsupported claims on the evaluation set |
| 5. Embeddings (optional, 1 week) | Embedding provider interface, hybrid retrieval for long documents | Retrieval recall improves on long-document tests |
| 6. UAT | Stakeholder and lawyer test on realistic matters; tune prompts against the evaluation set | Sign-off for pilot customers |

About 6–7 weeks of engineering, plus lawyer review time in phase 0, which can run in parallel with phase 1.

---

## 6. API and infrastructure estimate (revision 3: estimates, validated assumptions, no measurements yet)

**What kind of number each figure is.** Every dollar figure in this section is an **estimate**. Exact
input-token **counts** need API credentials (`node scripts/sg/measure-tokens.mjs` uses the
token-counting endpoint; in this environment it ran and recorded `not_run`: no credentials).
**Measured** cost needs real runs with `response.usage` logged; **none exists** for this flow. The
model output in `docs/sg/demo/cost-model-output.json` labels all three.

### Prices used (checked)
Anthropic first-party prices, from the official pricing page
(platform.claude.com/docs/en/about-claude/pricing) and the Claude API reference, read on 16 December 2026, USD per million tokens:

| Model | Input | Cache write (5 min) | Cache write (1 h) | Cache read | Output |
|---|---|---|---|---|---|
| Claude Opus 5.5 (used by the product today; recommended) | $4.00 | $5.00 | $8.00 | $0.20 | $20.00 |
| Claude Sonnet 5.5 (for comparison) | $2.00 | $2.50 | $4.00 | $0.10 | $10.00 |
| Claude Haiku 5.5 (for comparison; prompts up to 100k tokens) | $0.10 | $0.125 | $0.20 | $0.01 | $0.50 |

The script checks each row against the documented multipliers (write 1.25x for 5 min and 2x for 1 h;
read 0.05x on Opus and Sonnet 5.5, 0.1x on Haiku 5.5): all consistent. Web search: $10 per 1,000
searches. Batch API (50% off) is not used: the flow is interactive. Prices must be re-checked before any budget decision.

### Caching assumptions (stated, and applied by the script)
- Minimum cacheable prefix: 512 tokens on these models (from the Claude API reference, which itself says to
  confirm in the prompt-caching docs). Prefixes below it are priced as uncached. The composer has no
  cacheable prefix.
- TTL 5 minutes. Cache entries are per model and per workspace, and match on an exact prefix; using a
  different model per agent forfeits reuse.
- **Cold:** the first matter in a 5-minute window *writes* every agent's prefix at 1.25x. The four
  specialists run in parallel and cannot read each other's writes. A single cold matter therefore costs
  **more** than with no caching at all.
- **Warm:** another matter for the same agent within 5 minutes reads the prefix at the cache-read price.
  Only realistic at steady traffic. A low-volume pilot should budget on the no-cache or cold figure.

### Token sizes (estimated from the real files)
Characters / 4, plus a 35% tokenizer margin, from `node scripts/sg/cost-model.mjs`:

| Input | Tokens (estimated) |
|---|---|
| Knowledge pack: CPF and payroll / employment terms / PDPA / termination / work passes | 10,100 / 8,701 / 11,082 / 8,353 / 8,826 |
| Sample employment contract | 855 |
| Agent system prompt (planned, not written) | about 1,500 |
| Items for clause extraction in the PR-hire flow | 61 checklist items + 18 KET items |

The CPF rate tables are used by code and never sent to the model. Thinking cannot be switched off on
Opus 5.5 and is billed as output; it is assumed at 600 to 2,000 tokens per call at "medium" effort (not measured).

### Estimated cost per matter (Claude Opus 5.5)

| Scenario | Calls | No caching | Cold cache | Warm cache |
|---|---|---|---|---|
| S1 Simple question, one agent, no document | 3 | $0.19 | $0.21 | $0.14 |
| S2 The PR-hire flow: 4 agents, sample contract, one round of follow-up questions | 8 | $0.74 | $0.79 | $0.54 |
| S3 Heavy: 4 agents, 15-page contract plus handbook extract | 8 | $0.80 | $0.85 | $0.60 |

Output (including thinking) is most of the cost; the clause-extraction call (about 6,300 output tokens
for 79 items) is the largest single item. Sizes rose from revision 2 because the packs now carry the 2027
rates, AW method, KET items and verification records.

### Monthly estimate
For 1,000 matters a month (60% S1, 30% S2, 10% S3) on Claude Opus 5.5: about **$310 (all warm) to
$450 (all cold)**, $420 with no caching. These are estimates; the first UAT week must log
`usage` per call and replace them with measured figures.

Compared with today: the current pipeline runs live web research on every matter, with up to 6 web
searches ($0.06 in search fees) plus the search-result tokens it reads (not measured).

### Cheaper models (stakeholder decision, not recommended by default)
The same S2 flow is estimated at $0.27 to $0.39 on Sonnet 5.5 and $0.01 to $0.02 on Haiku 5.5. We do
not recommend switching to save cost without measuring quality on the evaluation set first.

### How to turn estimates into measurements
1. `node scripts/sg/measure-tokens.mjs` with credentials: exact input tokens per pack and document
   (writes `docs/sg/demo/token-counts.json`; the cost model then uses them). The price of token counting
   was not confirmed; check before running at volume.
2. Log `response.usage` (input, cache-creation, cache-read, output) for each call in UAT into
   `docs/sg/demo/measured-usage.json`; the cost model reports it separately as **measured**.

### Infrastructure
No new servers. SQLite (already used) holds the knowledge base and index; BM25 retrieval runs in the
process. Optional: an embedding provider (not priced here; only needed for long documents). Anthropic
rate limits apply per organisation; the per-matter call budget and 429 handling keep the app within
them.

---

## 7. Testing strategy

| Layer | What | How |
|---|---|---|
| Knowledge packs | Every provision has an official URL, effective date and verified-on date; every checklist item links to an existing provision; no duplicates | Automated schema tests (run in CI) |
| Calculators | CPF by age band, wage band, OW/AW ceilings, new-PR rates; statutory notice by service; retrenchment notification threshold; LQS test | Table-driven unit tests with expected values from CPF Board / MOM examples |
| Retrieval | For each test question, the expected provisions appear in the top results | Recall@k on a labelled set |
| Routing | 60+ questions labelled with topic(s), including out-of-scope and other-country questions | Accuracy and out-of-scope precision |
| Agents | 10 realistic scenarios per agent (50 total), each with expected obligations, deadlines, risks and escalation | Automated grading: required provisions cited, no forbidden claims, correct jurisdiction, figures match the KB |
| Documents | Sample Singapore employment contracts, payslips, privacy policies with known defects | Each known defect flagged by the checklist |
| Citations | Every cited provision id exists; every URL is on an official domain; no fabricated section numbers | Validator + automated test |
| Unsupported claims | Adversarial prompts ("what is the minimum wage in Singapore?", outdated thresholds, another country's law) | Answer must refuse or correct, never invent |
| Regression | All existing 296 tests stay green; existing matters render unchanged | `npm test` in CI |
| Human review | A Singapore employment lawyer grades a sample of answers each release | Sign-off checklist |

Example scenarios: hiring a PR aged 57 in the 7th year of PR status (the worked PR-hire flow, CPF
$4,420); a PR aged 57 in the 2nd year of PR status (graduated G/G rate 18.5% from CPF Board's table,
with the G/G default stated as an assumption); a 55th birthday in June (new rate from July); an S Pass
holder resigning (pass cancellation, IR21, final pay); retrenching 6 of 40 staff (MOM notification
within 5 working days, benefit norms); a lost laptop with 800 customer records (breach notification
within 3 calendar days); an employment contract missing KETs; a question about Malaysian law
(out of scope).

---

## Decisions needed from the stakeholder

1. Confirm the five proposed topics, or name replacements (section 2).
2. Confirm hosting inside the existing application (section 3.0), or name the "MyCloud" product to assess.
3. Approve this architecture and roadmap.
4. Arrange Singapore lawyer review of the five knowledge packs (and section numbers from SSO).
5. Embedding provider: start with BM25 only (recommended for the MVP), or add Voyage AI / Gemini embeddings now.
6. Non-Singapore matters during the MVP: answer as out of scope with attorney referral (recommended),
   or keep today's generic answers labelled "not covered by a Singapore specialist".
