# gld: legal request triage and AI answers

A small TypeScript library that takes a legal question from a business user, decides how it should be handled, and produces a user-facing response:

- **`triage`** sorts the request by category, rates the risk (low, medium or high), lists any missing information, and picks a route: `self_serve`, `needs_info` or `escalate_to_counsel`. It uses deterministic rules and never calls an AI model.
- **`aiAnswer`** turns the triage result into a response with a disclaimer and the actions to offer next (`close_matter`, `open_matter`, `provide_more_info`, `ask_follow_up`). Only self-serve requests get a generated answer. The component that writes that answer can be swapped: a built-in template is the default, and Claude is optional.

## Setup

Requires Node.js 20 or later (developed on Node 24).

```sh
npm install
```

That's all you need for the tests and the offline demo. No API key is required.

### Optional: use Claude for answers

To have Claude write the self-serve answers, give the Anthropic SDK credentials. Either sign in with the Anthropic CLI:

```sh
ant auth login
```

or set an API key from the Claude Console:

```sh
export ANTHROPIC_API_KEY=sk-ant-...        # bash
$env:ANTHROPIC_API_KEY = "sk-ant-..."      # PowerShell
```

## Demo

`npm run demo` runs three sample requests end to end and prints a summary of each:

| # | Scenario | Expected result |
|---|----------|-----------------|
| 1 | Employment question with no employee country | `needs_info`: asks which country the employee is based in |
| 2 | Notice period for a resigning employee in Germany | `answered`: low risk, disclaimer, recommends `close_matter` |
| 3 | Court notice about unfair dismissal | `escalated`: `high_risk_flag: true`, recommends `open_matter`, asks for the deadline |

```sh
npm run demo              # offline, uses the template answer writer (no network)
npm run demo -- --json    # also prints the full request / triage / answer JSON
npm run demo -- --claude  # scenario 2 is answered by Claude (needs credentials)
```

With `--claude`, only scenario 2 calls the API. The other two never reach the answer writer.

## Web UI

```sh
npm run web           # http://127.0.0.1:3000, rich sample data, in memory (PORT=4000 to change the port)
npm run web:persist   # the same, but saved to data/workspace.json and reloaded on the next start
npm run web:basic     # the small data set the tests use
```

The page is built around one flow: **intake → AI legal engine → answer, or attorney recommendation with a fixed-fee quote → matter with the chosen attorney**. Attorneys appear only as recommendations for a specific matter. There is no attorney directory to browse or search. The server listens on 127.0.0.1 only and uses Node's built-in `http` module. See [Sample data and persistence](#sample-data-and-persistence) for where the data comes from and how to keep it.

- **Intake & AI engine:**
  - **Sample requests:** missing jurisdiction, standard self-serve, tribunal claim, regulator letter, a vendor contract to sign, and a supplier demand letter. Each sample fills in the question, country, entity, deadline and an attached fictional document. You can also pick a sample document from **Attach a document**, or paste your own text.
  - **AI legal engine:** the request runs through the pipeline: triage, doc vault context, legal research, contract review (when a contract is attached) and the answer, optionally written by **Use Claude**. The page shows the outcome:
    - answered;
    - more information needed;
    - a lawyer should handle this.

    When any engine step escalates, such as a contract review that recommends counsel, the outcome is escalation, and a self-serve answer is labelled preliminary.
  - **Attorney recommendation:** the reasons a lawyer is needed, the fixed-fee quote, and the best-fitting attorneys for that matter's country, legal area and service level, with score breakdowns.
  - **Opening the matter:** the client picks a recommended attorney and accepts the quote. This opens the matter with the AI output and cited sources attached. Any intake document is filed in the doc vault and attached to the matter.
- **Matters:** escalated matters and their full lifecycle. You act as the client, the attorney or the system to:
  - start work;
  - send messages and attach file references;
  - request information, which pauses the SLA;
  - resume;
  - reassign to another recommended attorney;
  - resolve with an opinion, which is recorded in the vault;
  - cancel.
- **Engine modules**, for testing each one on its own:
  - **Doc vault:** keyword search with filters, adding documents or advice, deleting records, and upcoming deadlines.
  - **Contract review & drafting:** contract review with findings and redlines (also reachable from intake via **Open full review with redlines**), drafting from each template with example inputs, and the two workflows.
  - **Legal research:** cited memos, multi-country comparison tables, and the source library.
- **Overview:** counts across all modules.

The page talks to a JSON API (`src/web/api.ts`) that calls each module's public functions:
- `POST /api/triage`, which also accepts an optional `document` attached at intake.
- `GET /api/intake/samples` and `GET /api/overview`.
- `/api/vault/*`, `/api/draft/*` and `/api/research/*`.
- `/api/escalation/quote` and `/api/escalation/tickets`. Creating a ticket accepts an optional `attorney_id` (one of the recommendations) and an optional intake `document`.

Attorney matching is only available as `recommended_attorneys` in the triage result and as `GET /api/escalation/tickets/:id/matches` for an open matter.

Validation errors return 400 with field paths. Missing records return 404, actions a role may not take return 403, and actions the matter's current state doesn't allow return 409. Choosing an attorney who isn't recommended for the matter also returns 409.

### Views and guided demo

A **Viewing as** switcher in the header shows the same data as three people would see it. It is a stand-in for sign-in with no authentication, and the escalation module still enforces every permission.

- **Client**, for example Priya Shah at Acme Ltd:
  - Sees two tabs: **New request** (intake) and **My matters**, which lists only their own matters.
  - Gets the AI legal engine's answer. When a lawyer is needed, they get the recommended attorneys and a fixed fee they accept as themselves.
  - In a matter, they see a plain-language status line and a progress strip (fee accepted → attorney assigned → work started → opinion delivered). They can message their attorney, reply to an information request (which resumes the deadline), attach files, or cancel before work starts.
  - Engine settings, pipeline steps, status history and raw JSON are hidden.
- **Counsel**, an attorney from the network:
  - Sees **My caseload**, which lists only the matters assigned to them.
  - Can start work, message the client, ask for information (which pauses the SLA), attach files, and resolve with an opinion. **Fill sample opinion** gives a ready-made answer.
  - Other attorneys' matters are read-only.
- **Admin** (legal operations):
  - Sees everything: intake on a client's behalf, **All matters** with "action needed" flags, assigning or reassigning from the recommended attorneys, cancelling, the engine modules, and the data source.

**Guided demo**, top right, walks one matter through the whole flow in seven steps, switching views as it goes:
1. The client submits the employment tribunal claim.
2. The AI legal engine assesses it and recommends attorneys with a fixed fee.
3. The client accepts the fee.
4. Counsel starts work and asks for information.
5. The client replies.
6. Counsel resolves the matter.
7. The client reads the opinion, which is now also in the doc vault.

Each step is ticked off from the matter's real state.

The personas come from `GET /api/personas`. That route is a demo sign-in list, not an attorney directory: clients never see it, and it can't be searched. `GET /api/escalation/tickets` also accepts `client_id` and `attorney_id` filters.

### Sample data and persistence

`npm run web` starts with rich fixtures (`src/web/fixtures.ts`), so every tab has something to show. All of it is fictional:
- **Doc vault:** 13 documents and 8 advice records for Acme entities in Germany, the UK, France and Ireland. These include contracts, a lease, a tribunal claim, policies, a trade mark licence, and deadlines spread over the coming months.
- **Legal research:** 18 sources. They cover notice periods, unfair dismissal qualifying periods, standard-terms control, late payment interest, severance, breach notification, access requests and processor contracts. One source has an upcoming change, so memos can show changing law.
- **Attorney network:** 10 attorneys. Their availability, ratings and workloads differ; one is unavailable.
- **Contract review:** three sample contracts, one for each outcome: escalate to counsel, negotiate, and OK to sign.
- **Matters:** six matters, one at each lifecycle stage: resolved (with the opinion recorded in the vault), cancelled, in progress with a message thread, awaiting the client (SLA paused), open and assigned (rush), and open and unassigned. They are created through the escalation module itself, each on a timeline in the past, so the tickets, quotes, SLA timers and histories are genuine module output.

Legal sources are short summaries of real provisions, for demonstration only. Verify them against the official text before relying on them.

**Persistence is optional.** By default the data lives in memory and resets on restart.

To keep changes between restarts, give the server a JSON snapshot file, with `npm run web:persist`, `npm run web -- --data <file>` or `GLD_DATA_FILE=<file>`:
- If the file doesn't exist, the workspace is seeded and the file is created. If it exists, the workspace is loaded from it and nothing is reseeded.
- Every change is saved: vault records, added sources, attorney workloads, quotes and matters.
- Each save writes a temporary file and renames it over the snapshot, so an interrupted save never leaves a half-written file.
- A corrupt or foreign file stops the server with a message, and the file is left untouched.
- To start again from the fixtures, delete the file. `data/` is git-ignored.

Other options:
- `--fixtures basic|rich` (or `GLD_FIXTURES`) chooses the sample data.
- `--memory` ignores `GLD_DATA_FILE`.
- `GET /api/workspace` reports the fixture set and the persistence status, which the Overview tab also shows.

Persistence is part of the web app layer (`src/web/persistence.ts`). It uses the modules' existing storage interfaces, `VaultStore`, `TicketStore` and `AttorneyDirectory`, and the source library class, so no module changed. In code:

```ts
const ws = await createWorkspace({ fixtures: "rich", dataFile: "data/workspace.json" });
```

`createWorkspace()` with no options is unchanged: the basic data set, in memory.

These Phase 1 display fields are calculated in `src/web/view_model.ts`:
- `country` is the resolved jurisdiction and `legal_area` is the triage category.
- `urgency` is high for high-risk requests, and medium when the request states a deadline or uses urgent wording.
- `confidence` is a rule-based score, not a model probability.
- `open_paid_ticket` is the display name for `open_matter`.

With Claude turned on and no credentials set, the page shows "Claude request failed: …" instead of an answer.

To ask a question of your own against Claude:

```sh
npm run ask -- "What is the statutory notice period for an employee who resigns?" Germany
```

## Tests

```sh
npm test             # run all tests once (Vitest)
npm run test:watch   # rerun tests on every change
npm run typecheck    # TypeScript type check, no output files
npm run build        # compile to dist/
```

The tests never call a real API: the Claude tests use a fake client. They cover:

- **`tests/triage.test.ts`**: categories, missing-jurisdiction questions, high-risk detection from the document type or the question text alone, and rejection of invalid input.
- **`tests/ai_answer.test.ts`**: the three main cases (missing information, self-serve answer with disclaimer and `close_matter`, high-risk notice recommending `open_matter`), plus the fallback that applies to any answer writer.
- **`tests/claude_generator.test.ts`**: what is sent to Claude, that Claude is never called for `needs_info` or high-risk requests, and how refusals, truncated answers and empty answers fall back to `open_matter`.
- **`tests/demo.test.ts`**: the three demo scenarios produce their expected results.
- **`tests/web_persistence.test.ts`**: the rich fixtures (valid for every module; matters at every stage; contract outcomes; research; every intake sample), saving and reloading the JSON snapshot, refusing corrupt files, and the `npm run web` options.
- **`tests/web_views.test.ts`**: the view switcher and guided demo on the page, the personas route, matter filters by client and attorney, and the walkthrough with each view's own actor (including the 403s the module returns).
- **`tests/web.test.ts`** and **`tests/web_api.test.ts`**: the Phase 1 view and endpoint, and every web API route over real HTTP, including the escalation gate, a full ticket lifecycle, and the mapping of errors to status codes.

## Usage

```ts
import { triage, aiAnswer, claudeAnswerGenerator } from "./src/index.js";

const request = {
  question: "What is the statutory notice period for an employee who resigns?",
  employee_country: "Germany",
};

const result = triage(request);
const answer = await aiAnswer(request, result);                                          // template writer
const answer2 = await aiAnswer(request, result, { generator: claudeAnswerGenerator() }); // Claude
```

Request fields: `question` (required, at least 10 characters), `jurisdiction`, `employee_country`, `document_type` (`none`, `contract`, `policy`, `court_notice`, `regulator_notice`, `demand_letter` or `other`) and `deadline`. Requests are checked against zod schemas in `src/schemas.ts`, and invalid input throws.

### How requests are routed

- **High risk** means a court or regulator notice, a demand letter, or wording about litigation, enforcement or a data breach. The response is `escalated` and recommends `open_matter`, and no AI answer is generated. If no deadline was given, the response asks for it.
- **Missing information** covers an employment question without `employee_country`, or a contract, privacy or regulatory question without a jurisdiction. The response is `needs_info` and lists the questions to ask.
- **Everything else** is answered as self-serve. A low-risk answer recommends `close_matter`. A medium-risk one (termination, liability, breach) recommends `ask_follow_up`, and `close_matter` is still offered.

### Answer writers

An answer writer implements `AnswerGenerator`, which has a single method: `generate(request, triage) => Promise<string>`.

- `templateAnswerGenerator` is the default. It's offline and deterministic.
- `claudeAnswerGenerator({ client?, model?, effort?, maxTokens? })` uses `claude-opus-5-5` at `high` effort and has server-side refusal fallback turned on.

When an answer writer can't produce a usable answer, it should throw `AnswerUnavailableError` (from `src/ai_answer/errors.ts`). `aiAnswer` then returns `escalated` with `open_matter` and sets `fallback_reason` to say why. `ClaudeAnswerError` extends this error for refusals, truncated answers and empty answers. Any other error, such as a network, authentication or code failure, is thrown as normal. `aiAnswer` doesn't depend on the Claude module, so you can add another provider by implementing `AnswerGenerator`.

## Phase 2: doc_vault

`src/doc_vault/` is a standalone store for documents and past legal advice. `triage` and `ai_answer` don't import it. They can use it later through the helpers below, with no changes to their code.

```ts
import { DocVault, createVaultContextProvider, formatVaultContext, adviceFromAiAnswer } from "./src/doc_vault/index.js";

const vault = new DocVault();                       // in-memory; pass { store } for another backend
await vault.addDocument({ title: "MSA", entity: "Acme GmbH", country: "Germany", counterparty: "Bolt",
  doc_type: "contract", expiry_date: "2027-01-01",
  deadlines: [{ label: "Renewal notice due", date: "2026-12-31" }], key_terms: ["auto-renewal"] });

await vault.query({ entity: "Acme GmbH", doc_type: "contract", text: "renewal" });
await vault.upcomingDeadlines({ within_days: 30 });  // deadlines + expiry dates, soonest first
```

- **Records:** each record is either a document (`doc_type`, optional `content` and `file_ref`) or advice (`source_type`, `question`, `advice`, `advised_by`, `related_document_ids`). Both have `entity`, `country`, `counterparty`, `effective_date`, `expiry_date`, `deadlines`, `key_terms`, `summary` and `tags`.
- **Validation:** every add, update and query is checked with zod. Dates must be real `YYYY-MM-DD` dates, the expiry can't come before the effective date, and unknown fields are rejected. A failure throws a `VaultValidationError` whose `issues` list each problem with its field path. Looking up a missing ID throws `VaultNotFoundError`.
- **Querying:** filter by `kind`, `entity`, `country`, `counterparty` (all case-insensitive), `doc_type` or `source_type` (one value or a list), and `tags`. For keyword search, `text` requires every word to match, while `any_text` needs at least one match and ranks results by how many words matched. Use `search()` to get those match counts.
- **Deadlines:** `upcomingDeadlines({ from?, within_days = 30, include_overdue, include_expiry = true, kind, entity, country, counterparty })` returns events with `days_until`, which is negative when the date has passed. "Today" comes from the vault's clock, which you can set with `now` in tests.
- **Storage:** `VaultStore` is a small async interface (`get`, `put`, `delete`, `all`). `InMemoryVaultStore` is the default, and its `snapshot()` output can be loaded into a new store.
- **Hooks:**
  - `createVaultContextProvider(vault).getContext(request, triage?, { entity?, counterparty? })` returns the matching documents, past advice and upcoming deadlines for a question. It limits the results to the country triage resolved.
  - `formatVaultContext(ctx)` turns that result into a text block you can add to a prompt.
  - `adviceFromAiAnswer(...)` turns an answered `aiAnswer` result into advice the vault can store.

## Phase 3: draft_review

`src/draft_review/` handles contract review, document drafting and workflows that run fixed steps in order. It is self-contained: `triage`, `ai_answer` and `doc_vault` don't import it, and it uses `doc_vault` only through a small interface.

```ts
import {
  reviewContract, DEFAULT_VENDOR_PLAYBOOK, draftDocument,
  runWorkflow, vendorContractReviewWorkflow, docVaultContextSource,
} from "./src/draft_review/index.js";

const review = reviewContract({ country: "DE", contract_type: "vendor", text, playbook: DEFAULT_VENDOR_PLAYBOOK });
review.findings; review.risky_clauses; review.suggested_redlines; review.risk_summary;

const nda = draftDocument({ doc_type: "nda", country: "UK", inputs: { party_a, party_b, purpose, effective_date } });

const run = await runWorkflow(vendorContractReviewWorkflow, { contract_title, counterparty, entity, country, contract_text },
  { contextSource: docVaultContextSource(vault) });
```

**Contract review**
- **How it reads the contract:** it splits the text into clauses at numbered headings, or into paragraphs if nothing is numbered, then checks each clause against playbook rules.
- **Rule types:**
  - `prohibited`: a clause matches a pattern, unless it also matches an "unless" pattern.
  - `required`: no clause matches any of the patterns.
  - `required_if`: something triggers the rule (such as a mention of personal data) but no clause provides the required terms.
  - `numeric_limit`: a number in a matching clause is outside a minimum or maximum, such as a payment term under 30 days.
- **Rule scope:** each rule can be limited to certain contract types and countries.
- **Output:** findings, risky clauses ranked by severity, suggested redlines (replace, insert or delete), and a risk summary with a score from 0 to 100 and a recommendation: `sign`, `negotiate` or `escalate_to_counsel`.
- **Sample playbook:** `DEFAULT_VENDOR_PLAYBOOK` is an example playbook written from the customer's side. Customers can supply their own in the same format.
- **Local-law rules:** the built-in set is deliberately small. It flags a post-employment non-compete with no compensation in Germany (§ 74 HGB) and France, and personal data processed without Article 28 processor terms in GDPR countries and the UK. You can add your own with `local_law_rules`, or turn the built-ins off with `use_local_law: false`.

**Drafting**
- **Templates:** each template states which countries it covers and has a zod schema for its inputs. The built-ins are a generic mutual NDA, a German employment agreement, a UK employment contract and a generic reply to a received notice.
- **Choosing a template:** `draftDocument` uses `template_id` if you give one. Otherwise it picks by `doc_type` and country, preferring a country-specific template. You can add templates through `TemplateRegistry`.
- **Output:** sections, the full text, the `[placeholders]` still to fill in, warnings (for example, the Nachweisgesetz written-terms requirement), and notes from any vault context you pass in.

**Workflows**
- **Runner:** `runWorkflow(definition, input, { contextSource?, hooks?, stopOnFailure?, now? })` checks the input, loads context once, and runs the steps in order. If a step throws, that step is marked `failed`, and by default the steps after it are skipped. The hooks `onStepStart` and `onStepComplete` let you follow progress.
- **Vendor contract review workflow:** `vendorContractReviewWorkflow` runs intake, then the vault lookup (related documents, past advice and deadlines due soon), then the review, a signing checklist, and approval routing to `standard_approval`, `legal_review` or `senior_counsel`.
- **Checklists:** `createChecklistWorkflow` builds a simple checklist workflow with one step per item.
- **Context sources:** `docVaultContextSource(vault)` connects `doc_vault`. If it throws, the run records the error in `context_error` and continues without context. `staticContextSource(...)` supplies fixed context, which is useful in tests.

Validation errors throw `DraftReviewValidationError`, whose `issues` give each problem's field path, for example `playbook.rules.0.check.patterns.0` or `inputs.probation_months`.

## Phase 4: research

`src/research/` writes research memos on one jurisdiction and topic, and comparisons across several jurisdictions. It works only from **sources you supply**, such as statutes, regulations, case law and guidance, each with its citation and dates. It contains no legal content of its own, and every statement in its output carries a numbered citation. `triage`, `ai_answer`, `doc_vault` and `draft_review` don't import it.

```ts
import { ResearchService, InMemorySourceLibrary, docVaultResearchContext } from "./src/research/index.js";

const library = new InMemorySourceLibrary([
  { id: "de.bgb.622", jurisdiction: "Germany", source_type: "statute", citation: "§ 622 BGB",
    title: "Notice periods", topics: ["employment.termination.notice"],
    summary: "Basic notice is four weeks to the 15th or end of a month.",
    positions: [{ aspect: "statutory_notice_basic", value: "4 weeks", summary: "Either party." }],
    last_verified_on: "2026-10-01" },
  // ...
]);
const research = new ResearchService({ sources: library, context: docVaultResearchContext(vault) });

const memo = await research.memo({ question: "Notice periods on dismissal?", jurisdictions: ["DE", "UK"], topics: ["employment.termination"] });
memo.text;               // Markdown memo: short answer, cited analysis, caveats, sources
const table = await research.compare({ question: "Notice periods", jurisdictions: ["Germany", "UK", "France"], topics: ["employment"] });
table.rows;              // aspect × jurisdiction, with values, citations and `differs`
```

- **Sources:** each source has a jurisdiction, type, citation, URL, dotted `topics`, summary, key points, comparable `positions`, a status, and the dates `enacted_on`, `effective_from`, `last_amended_on`, `repealed_on` and `last_verified_on` (required). It can also record a known `upcoming_change`. Sources are checked with zod when added. `InMemorySourceLibrary` is the default store; to use a database or a research API, implement `SourceProvider` instead.
- **Finding sources:** topics match by hierarchy, so `employment` finds `employment.termination.notice`. With no topics, keywords from the question are used and must match whole words. EU member states automatically include EU-level sources, unless you set `include_supranational: false`.
- **The as-of date:** the law is assessed on `as_of`, which defaults to today. Repealed sources, and sources not yet in force, are left out of the analysis but flagged.
- **Changing-law flags:**
  - `pending_change`: a known change takes effect after the as-of date.
  - `change_since_verification`: a change took effect after the source was last checked.
  - `recently_amended`: the source changed within the last 180 days, by default.
  - `stale_source`: the source hasn't been verified in over 365 days, by default.
  - `not_yet_in_force` and `repealed`: the source didn't apply on the as-of date.
  - `no_sources`: nothing was found for a jurisdiction, which is a gap.
- **Confidence:** high, medium or low, with stated reasons. Gaps, reliance on guidance only, a single source, or any warning all lower it.
- **Hooks:**
  - `MemoSynthesizer` writes the short answer. The default is deterministic, and an AI writer can be plugged in.
  - `docVaultResearchContext(vault)` adds past advice and documents as "Internal precedents (not legal authority)".
  - `researchQueryFromTriage(request, triageResult)` builds a research query from Phase 1 output.
  - `formatMemoForPrompt(memo)` turns a memo into compact text for a prompt.
- **Validation:** failures throw `ResearchValidationError`, whose `issues` give each problem's field path.

## Attorney escalation

`src/attorney_escalation/` handles paid escalation to an attorney: matching, fixed-fee quotes, and the ticket lifecycle. Existing modules don't import it; it reads `ai_answer` output structurally and imports `doc_vault` only as types.

```ts
import { EscalationService, InMemoryAttorneyDirectory, parseFeeSchedule,
         docVaultAdviceRecorder, escalationFromAiAnswer, shouldOfferEscalation } from "./src/attorney_escalation/index.js";

const service = new EscalationService({
  attorneys: new InMemoryAttorneyDirectory(attorneys),
  fees: parseFeeSchedule(feeSchedule),
  postResolutionHooks: [docVaultAdviceRecorder(vault)],   // optional
});

if (shouldOfferEscalation(answer)) {
  const draft = escalationFromAiAnswer(request, answer, triageResult);
  const quote = await service.quote({ matter_type: "question_review", country: draft.country!, legal_area: draft.legal_area });
  // ...client accepts the quote...
  const { ticket } = await service.createTicket({ quote_id: quote.id, client, title: draft.title, question: draft.question,
                                                  ai_context: draft.ai_context, sources: draft.sources, auto_assign: true });
}
```

- **Matching:** attorneys are filtered by country, legal area, language, active status and free capacity, then scored 0–100 on availability (40), rating (30) and SLA history (30). Ratings with few reviews are pulled toward 3.5, and attorneys with little history get a neutral SLA score. Rush work weights capacity and SLA more. `matchAttorneys` returns the top matches with reasons; `autoAssign` picks the best one above a minimum score (default 40).
- **Quotes:** a fixed fee is quoted before a ticket can be created. The fee schedule picks the most specific price (country and legal area, then country, then the `"*"` default) and adds extra pages, a rush surcharge and per-country tax. Amounts are in minor units (cents). A quote expires after 7 days by default and can be used for one ticket only.
- **Tickets:** each ticket carries the AI answer context, sources, a message thread, file references (not file contents), the quote, an SLA timer and its status history.
  - Statuses: `open → in_progress ⇄ awaiting_client → resolved`, plus `open → cancelled`. `resolved` and `cancelled` are final.
  - Only the assigned attorney can start work, ask the client for information, or resolve with a final opinion. Only the client or the system can cancel, and only before work starts. A client reply to a ticket awaiting them resumes work.
  - The SLA clock pauses while the ticket waits on the client and pushes the due time back. `service.sla(id)` reports time remaining and breaches; on resolution the ticket records whether the SLA was met.
  - Reassigning returns the ticket to `open`, and attorneys' open-ticket counts are kept up to date.
- **After resolution:** each `PostResolutionHook` runs once. `docVaultAdviceRecorder(vault)` saves the final opinion as external-counsel advice. A failing hook is recorded on the ticket and never undoes the resolution.
- **Errors:** bad input throws `EscalationValidationError` with field paths. A valid request that the current state doesn't allow throws `EscalationError` with a `code` such as `invalid_transition`, `forbidden`, `not_assigned`, `attorney_ineligible`, `no_fee`, `quote_expired` or `quote_used`.
- **Storage:** `AttorneyDirectory` and `TicketStore` are interfaces with in-memory defaults.

## Pipeline

`src/pipeline/` wires the modules together: triage, `doc_vault` context, research, contract review, the AI answer, and an escalation quote. It is the only module that imports the others at runtime; none of them import it, so each still works on its own. Every service is optional.

```ts
import { LegalPipeline } from "./src/pipeline/index.js";

const pipeline = new LegalPipeline({ vault, research, escalation, recordAnswers: true });
const result = await pipeline.run({
  request: { question: "Is this cloud agreement with CloudCo acceptable to sign?", jurisdiction: "Germany", document_type: "contract" },
  entity: "Acme GmbH",
  contract: { text, contract_type: "vendor", counterparty: "CloudCo Ltd" },   // optional
});
result.steps;        // each step: ok, skipped or failed, with a reason
result.answer;       // the aiAnswer result
result.escalation;   // offered?, reasons, fixed-fee quote, recommended attorneys, ticket prefill

// Once the client accepts the quote:
const { ticket } = await pipeline.acceptQuote(result, { id: "client-1", name: "Priya Shah" });
// or with the client's choice from result.escalation.recommended_attorneys:
// await pipeline.acceptQuote(result, client, { attorney_id: "att-becker" });
```

- **Steps:**
  1. Triage.
  2. Vault context, if a vault is given.
  3. Research, if a research service is given and the jurisdiction is known.
  4. Contract review, if a contract is supplied. Vendor contracts use the default playbook; pass `playbooks` for other contract types.
  5. The answer.
  6. Saving a self-serve answer to the vault, if `recordAnswers` is on and `entity` is given.
  7. An escalation quote.
  8. Attorney recommendations for the matter: the best-fitting attorneys for its country, legal area and service level. This step is recorded only when escalation is offered.
- **Failures:** a failing optional step is recorded as `failed` and the run continues.
- **Answer context:** `aiAnswer` is unchanged. To use the gathered context, pass `answerGenerator` as a factory `(ctx) => generator`; `ctx.context_text` holds the vault context, research memo and contract risk as one prompt-ready block.
- **Escalation:** offered when the answer recommends `open_matter` (high risk, or the answer writer was unavailable) or the contract review recommends counsel. The pipeline only quotes; `acceptQuote` opens the ticket, carrying the AI answer and the research and vault sources.
- **Validation:** bad input throws `PipelineValidationError` with field paths.

## Project layout

```
src/
  schemas.ts                  zod schemas and types (request, triage result, answer)
  triage/triage.ts            rule-based triage
  ai_answer/ai_answer.ts      aiAnswer + template answer writer
  ai_answer/errors.ts         AnswerUnavailableError (shared by all answer writers)
  ai_answer/claude_generator.ts  Claude answer writer + ClaudeAnswerError
  doc_vault/                  Phase 2: schemas, store, DocVault, query/deadlines, context hooks
  draft_review/               Phase 3: contract review, playbooks, local law, drafting templates, workflows
  research/                   Phase 4: source library, memos, comparisons, changing-law flags, hooks
  attorney_escalation/        Paid escalation: attorney matching, fixed-fee quotes, tickets, SLA, hooks
  pipeline/                   Orchestrator wiring all modules together (each still usable alone)
  web/                        npm run web (server, API, workspace, fixtures, JSON persistence, UI page)
  cli/demo.ts                 npm run demo
  index.ts                    public exports
scripts/ask.ts                npm run ask (live Claude, one question)
tests/                        Vitest tests
```

## Disclaimer

Every response includes a disclaimer: the output is general legal information, not legal advice. The triage rules are keyword heuristics and are meant as a starting point, so review and tune them with your legal team before relying on them.
