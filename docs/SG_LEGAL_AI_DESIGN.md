# Pynk Counsel: Singapore-first legal AI (design)

Status: design for stakeholder review. No production code has been changed yet.
Date: 15 December 2026. Scope: Singapore only. Topics approved: employment terms, CPF and payroll,
termination and retrenchment, work passes, PDPA.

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

## 2. The five approved topics

| # | Agent | Why it is in the MVP |
|---|---|---|
| A1 | Employment terms and contracts | Every Singapore employer; most uploaded documents are offer letters, contracts and handbooks. |
| A2 | CPF, payroll and statutory contributions | The stakeholder's "mandatory employer contributions"; monthly deadlines and penalties. |
| A3 | Termination, retrenchment and disputes | Highest-risk moments, hard deadlines (MOM notification, TADM claim windows). |
| A4 | Work passes and foreign manpower | Common for Singapore employers; qualifying salaries change often; criminal penalties under EFMA. |
| A5 | Personal data protection (PDPA) | Applies to every business; 3-day breach notification; fines up to 10% of turnover. |

Deferred (agent 6 candidates): commercial contracts, company secretarial / ACRA, payroll tax beyond IR8A.

---

## 3. Five-agent architecture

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
     -> primary agent + up to 2 secondary agents                          |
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
  `url`, `effective_from`, `verified_on`, `applies_to`, `exceptions`, `keywords`.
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
- **Freshness:** a provision whose `verified_on` is older than 180 days, or whose `effective_from`
  is in the future, is flagged ("announced, not yet in force" / "re-verify"). A scheduled job
  re-checks source URLs and reports pages that changed.
- **Never claimed as confirmed:** provenance stays `verified: false` until a Singapore lawyer signs
  off a knowledge pack version; the UI already shows this.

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

Knowledge packs today: 119 provisions, 74 checklist items, 35 deadlines, 36 unverified items held
back.

**Known gaps to close before launch**
- Section numbers: sso.agc.gov.sg blocks automated fetching (HTTP 403). Packs cite the Act and the
  official guidance page instead; section numbers must be added by a person reading SSO.
- Items held back as unverified include: Employment Act section numbers, KETs legal scope details,
  Workplace Fairness Act claim limits, CPF Act sections, a 2027 CPF rate change seen only in search
  summaries, foreign worker levy rates by sector, restrictive-covenant guideline status, data
  portability commencement, TADM fees (two official pages differ).
- A possible typo on a CPF news release (employee share for age 55–60) was resolved in favour of
  the official CPF rate table; a human should confirm.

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

## 6. API and infrastructure estimate

Prices are Anthropic first-party rates for Claude Opus 5.5 (the model the product already uses):
$4 per million input tokens, $20 per million output tokens, $0.20 per million cached input tokens.

Estimated tokens for one analysed matter (one primary agent, one uploaded document):

| Call | Input tokens | Output tokens |
|---|---|---|
| Orchestrator classification | 3,000 | 400 |
| Specialist agent (system prompt and knowledge cached, plus retrieved document chunks) | 30,000 (about 10,000 cached) | 4,000 (including thinking) |
| Validator (LLM pass) | 10,000 | 1,000 |
| **Total** | **about 43,000** | **about 5,400** |

Cost per matter: about **$0.20–0.30**; a multi-topic matter (three agents) about **$0.50–0.80**.
At 1,000 matters a month: about **$250–500**. Live web research, now used only as a fallback, adds web
search charges and its own tokens when it runs (not estimated here; measure in UAT). All figures
are estimates to confirm with token logs in UAT.

Levers if cost matters more than quality on a route (stakeholder decision): a smaller model for
the orchestrator classification only, lower thinking effort for simple questions, batch processing
for non-urgent re-checks.

Infrastructure: no new servers. SQLite (already used) holds the knowledge base and index; BM25 runs
in process. Optional: an embedding provider API key. Rate limits: Anthropic tier limits apply per
organisation; the per-matter call budget and 429 handling keep the app within them.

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

Example scenarios: hiring a 58-year-old PR in their second year of PR status (CPF rates); an S Pass
holder resigning (pass cancellation, IR21, final pay); retrenching 6 of 40 staff (MOM notification
within 5 working days, benefit norms); a lost laptop with 800 customer records (breach notification
within 3 calendar days); an employment contract missing KETs; a question about Malaysian law
(out of scope).

---

## Decisions needed from the stakeholder

1. Approve this architecture and roadmap.
2. Arrange Singapore lawyer review of the five knowledge packs (and section numbers from SSO).
3. Embedding provider: start with BM25 only (recommended for the MVP), or add Voyage AI / Gemini embeddings now.
4. Non-Singapore matters during the MVP: answer as out of scope with attorney referral (recommended),
   or keep today's generic answers labelled "not covered by a Singapore specialist".
