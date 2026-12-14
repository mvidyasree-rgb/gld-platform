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
npm run web        # http://127.0.0.1:3000  (PORT=4000 npm run web to change the port)
```

A local page for trying `triage` + `aiAnswer` interactively. It has preset buttons for a missing jurisdiction, a standard self-serve question, a court notice and a regulator notice, plus a **Use Claude** toggle. It shows the country, legal area, urgency, key facts, missing-information questions, confidence, risk level, answer and disclaimer, and the outcome: `close_matter`, `open_paid_ticket` or awaiting information.

The server uses Node's built-in `http` module and listens on 127.0.0.1 only. Its endpoint is `POST /api/triage` with `{ request, useClaude }`. These display fields are calculated in `src/web/view_model.ts` from the existing triage and answer output:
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

## Project layout

```
src/
  schemas.ts                  zod schemas and types (request, triage result, answer)
  triage/triage.ts            rule-based triage
  ai_answer/ai_answer.ts      aiAnswer + template answer writer
  ai_answer/errors.ts         AnswerUnavailableError (shared by all answer writers)
  ai_answer/claude_generator.ts  Claude answer writer + ClaudeAnswerError
  doc_vault/                  Phase 2: schemas, store, DocVault, query/deadlines, context hooks
  web/                        npm run web (server, view model, UI page)
  cli/demo.ts                 npm run demo
  index.ts                    public exports
scripts/ask.ts                npm run ask (live Claude, one question)
tests/                        Vitest tests
```

## Disclaimer

Every response includes a disclaimer: the output is general legal information, not legal advice. The triage rules are keyword heuristics and are meant as a starting point, so review and tune them with your legal team before relying on them.
