# Global Legal Desk (GLD): audit and implementation plan

## 1. What exists today (audit, 14 Dec 2026)

**Stack.** TypeScript (strict, ESM, NodeNext) on Node 24. The only runtime dependencies are zod and `@anthropic-ai/sdk`. Tests use vitest and run with tsx.

**Server and UI.** The web server is Node's built-in `node:http`. The UI is one vanilla-JS HTML page, with no frontend framework. There is no build step, no authentication and no database. Data is held in memory, or in a JSON snapshot file with `--data`.

**Core modules.** Each is standalone and tested, under `src/`:

| Module | What it does | Maturity |
| --- | --- | --- |
| `triage` | Rule-based: category (6 areas), risk, high-risk flag, route, resolved jurisdiction, missing-info questions | Working; deterministic rules, no model |
| `ai_answer` | Template answer writer; optional Claude answer writer (Anthropic SDK, needs credentials) | Working |
| `doc_vault` | Documents and advice, keyword search, deadlines, context hooks for other modules | Working; in-memory store interface |
| `draft_review` | Contract review against playbooks with local-law rules, redlines, templates, workflows | Working |
| `research` | Cited memos and comparisons from a source library; changing-law flags; gaps | Working; **the source library is sample data**, not a live legal database |
| `attorney_escalation` | Attorney matching (score breakdown), fixed-fee quotes from a fee schedule, tickets with SLA, messages, files, info requests, opinions, post-resolution hooks | Working; statuses open → in_progress ⇄ awaiting_client → resolved / cancelled |
| `pipeline` | Orchestrates triage → vault → research → review → answer → escalation offer | Working |

**Web layer** (`src/web/`, the "Pynk Legal Counsel" test bench):
- Intake auto-fill from text and voice.
- Pynk AI follow-up questions.
- Jurisdiction findings.
- A counsel proposal desk.
- An admin case tracker.
- Persona switching with no authentication.
- Rich fixtures.

**V3 prototype** (`Pynk-Counsel-Platform-V3-White.html`). This is a 42-screen static mockup. It sets the brand tokens (pink `#F5108E`, teal `#0E9E7E`, violet `#6C5CE7`, Inter) and sketches screens for clients, counsel and admin. Most of those screens are placeholders without data or behaviour.

**Missing for GLD:**
- Authentication and role-based access control.
- Organisations and tenant isolation.
- A real database.
- A matter object that spans modules.
- Payment.
- A payment-gated ticket.
- An admin rate card.
- Attorney verification and credentials.
- Notifications.
- Audit logs.
- Versioned service contracts.
- An AI provider layer.
- Integration adapters.
- Signed document URLs.
- Encryption of stored documents.

## 2. Decisions

1. **No new framework.** The UI stays dependency-free (a hash-routed single page served by `node:http`), restyled as a premium SaaS app. The server stays `node:http`.
2. **Database: SQLite through Node's built-in `node:sqlite`.** This needs no new dependency and gives real persistence across refreshes and restarts (`data/gld.sqlite`, gitignored). Tests use `:memory:`. Existing module store interfaces (`TicketStore`, `VaultStore`) get SQLite implementations, so the modules are reused unchanged.
3. **Core modules are wrapped, not rewritten.** GLD services live in `src/gld/services/` and call the modules' public APIs only.
   - GLD extends the legal areas to employment, contracts, IP, data privacy, corporate, tax, disputes and immigration.
   - The new areas are mapped to the escalation module's six areas where it needs them. Tax, corporate and immigration map to `general`; disputes maps to `litigation_regulatory`.
4. **Payment gates the ticket.** A GLD ticket starts as `payment_pending`. The escalation ticket, and with it the SLA clock and the attorney's access, is created only after the payment adapter confirms payment. `closed` is a GLD status after `resolved`.
5. **The rate card drives the price.** The admin edits rate-card lines: country, legal area, matter type, complexity, fee, currency, scope and SLA. A quote is priced from the matching line through the escalation module's quoting, with a one-line fee schedule, so the ticket's quote matches the rate card exactly.
6. **Honest provenance.**
   - Every AI output carries `engine` (`rules`, `claude` or `sample-data`) and a label.
   - Research built on the sample library is labelled *Sample research data: not verified legal research*.
   - Payments use a *Sandbox (mock) payment adapter*.
   - Email, Slack, Teams, cloud storage and live research providers show as *Not connected*.
   - Card details are never collected.
7. **Authentication.**
   - Email and password, with scrypt hashes in SQLite and an httpOnly SameSite session cookie.
   - Role checks on every route, and organisation scoping on every customer query.
   - Demo accounts are seeded and listed on the sign-in page, which is acceptable for a local demo.
8. **Secrets** come from the environment: `ANTHROPIC_API_KEY` (or an `ant` profile), `GLD_DATA_KEY` and `GLD_URL_SECRET`. If the two GLD keys aren't set, a random key is generated in the gitignored data directory, never in source.
9. **The existing test bench is kept** at `/bench/` with all its features. GLD is served at `/`.

## 3. Feature mapping

| GLD requirement | Reuse | New |
| --- | --- | --- |
| Triage, conversational intake | `triage`, `web/intake_extract` (auto-fill, follow-ups) | `TriageService` v1: GLD legal areas, parties/dates/amounts/tenure extraction, editable facts, risk score, notice flag |
| Research | `research` (memo, citations, gaps, changing-law flags) | `ResearchService` adapter + provider interface; sample-data labelling; structured memo per brief |
| Draft & review | `draft_review` | `DraftReviewService` v1 with organisation playbooks |
| Document vault | `doc_vault` (search, deadlines, advice) | `DocumentVaultService` v1: org isolation, permissions, audit, term extraction (renewal, notice, liability cap, governing law), alerts, encrypted content, signed URLs |
| AI answer | `pipeline`, `ai_answer` (template or Claude) | `AIAnswerService` v1: 11 sections, separate risk and confidence, jurisdiction disclaimer |
| Matching | `attorney_escalation` matching | `AttorneyMatchingService` v1: verified attorneys only, credentials, top 3 |
| Rate card, quote | `attorney_escalation` quoting | `RateCardService` v1 (admin CRUD, complexity) |
| Payment | — | `PaymentService` v1 + mock adapter |
| Tickets | `attorney_escalation` tickets, SLA, hooks | `TicketService` v1: payment gate, closed, disputes, audit, opinion saved to customer record |
| Notifications | — | `NotificationService` v1 (in-app; email adapter not connected) |
| Proposal desk (Pynk) | `web/proposals` | Kept in the bench; GLD uses direct matching → quote → pay as specified |

## 4. Phases

1. Database, authentication, roles, organisations, matter object, service-contract helper, audit log.
2. Triage with document extraction and conversational follow-ups; research; AI answer.
3. Doc vault service and draft & review service.
4. Matching, rate cards, quote, mock payment, GLD tickets.
5. Attorney and admin workspaces, messaging, SLA, final opinions, notifications.
6. Integration adapters, tests for journeys A–D, security checks, visual polish, README.

## 5. What will be simulated

- AI engines are rule-based unless Claude credentials are present; Claude applies to the answer writer only.
- Research uses sample sources.
- Payment uses the mock adapter.
- Voice uses the browser's speech recognition.
- Email, Slack, Teams, cloud storage and legal-data providers are adapters reported as *Not connected*.
- Attorneys are sample profiles marked as such.

## Status (2026-12-14)

All six phases are implemented and nothing is committed yet.

- **Tests:** 246 automated tests pass (the 229 existing ones plus 17 in `tests/gld.test.ts`), and `npm run typecheck` is clean.
- **Browser QA:** journeys A–D were run end to end in a headless browser, with 0 console errors and 0 failed requests. Customer, attorney and admin were checked in light mode; admin was also checked in dark mode and at mobile width.
- **QA fixes:**
  - Facts now come only from the customer's own text and uploads. Follow-up answers are recorded as answers.
  - Confidence is capped below "high" while the research comes from unverified sample sources.
  - The sign-in page uses a quiet `/session` probe, so it no longer triggers a 401.
  - Long matter titles are shortened.
  - The hidden notification badge stays hidden.

## AI module contracts

The five AI modules are Triage, Research, Draft & Review, Document Vault and AI Answer. Each one's input and output contract is defined in `src/gld/contracts.ts` as zod schemas, one pair per operation.

- **Run-time checks.** `RunLogger.call()` checks every input and output against these schemas and logs the run under the contract's name and version. The engine it logs comes from the output's own provenance.
- **Build-time checks.** Type assertions in `contracts.ts` fail the build if a schema drifts from the types in `model.ts`.
- **Independence.** No module imports another module or the `web/` prototype. Sample research sources are passed in by `platform.ts`, and the intake extractor now lives in the `triage` module.
- **One join point.** `MatterService` is the only place one module's output becomes another's input. It does this through `researchInputFrom` and `reviewInputFrom` in `contracts.ts`.
- **Documents.** Other modules read documents only through the Vault's `context` operation, which applies the same access check as reading a document.

`tests/gld_contracts.test.ts` enforces the import rules, the schemas and the end-to-end calls through contracts.
