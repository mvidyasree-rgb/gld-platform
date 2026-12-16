# Singapore PR-hire prototype: remaining legal and technical gaps

Status: 16 December 2026, after revision 3. **Not production-ready.** No provision in the knowledge base
is legally verified. This list is the work still to do before anything here can reach customers.

## A. Requires review by a qualified Singapore lawyer

Nothing below may be presented as confirmed until a qualified Singapore lawyer has reviewed it and the
review is recorded per provision (`verification.lawyer_reviewed`: reviewer, date).

| # | Item | Why it needs a lawyer | Where it shows up |
|---|---|---|---|
| L1 | **All 123 provisions in the five knowledge packs** | Written from official guidance by research agents and partly re-read directly; never reviewed. `lawyer_reviewed: no` on every provision | Every result's sources |
| L2 | Sign-on bonus treated as Additional Wages; fixed transport allowance as Ordinary Wages | A rule application from the OW/AW definitions, not a quoted rule (held in the CPF pack's unverified list) | `chk-ow-aw-ceilings`, the CPF figures |
| L3 | KET item 6 rest day for a manager not covered by Part 4 | MOM's list says "unless it is not applicable"; whether a rest day applies to such an employee is not in the knowledge base | KET item 6 = unverified |
| L4 | KET item 14: sick leave stated only "in accordance with the Company's policy" | Whether a reference to a policy satisfies the KET item is not in the knowledge base | KET item 14 outpatient sick leave = unverified |
| L5 | NRIC copy collection basis | Whether any employment-related law requires the employer to keep an NRIC copy | `pdpa/nric-collection-justified` |
| L6 | 24-month worldwide non-compete | Reasonableness of a restraint of trade is a legal judgement; status of tripartite guidance after Jan 2025 unverified | `termination/chk-restrictive-covenants` |
| L7 | Contract rate of 17% employer CPF against a statutory 16% (16.5% from 2027) | Whether the clause is a binding promise to pay above the statutory rate is contract interpretation | `chk-cpf-rate-age` (asked as a question) |
| L8 | Mapping from statuses to customer wording ("Needs attention", "Check", "Covered") | Wording must not overstate certainty | UI mapping in `scripts/sg/lib/status.mjs` |
| L9 | The 35 items held back as unverified (statute section numbers, KET penalties, WFA thresholds and time bars, SHG tables, levy rates, MRN penalties, data portability commencement, and others) | Not confirmed on an official page | `docs/sg/KB_EVIDENCE.md`, per pack |
| L10 | Coverage: whether the five topics and their checklist items are complete for a PR hire | Curated, not exhaustive. Examples not modelled: employment of a PR's dependants, union collective agreements, sector-specific rules | Scope gate |

## B. Knowledge-base gaps

| # | Gap | Effect today |
|---|---|---|
| K1 | Statute section numbers: 33 of 123 provisions cite a section or guideline paragraph, copied from guidance pages. Singapore Statutes Online (sso.agc.gov.sg) refused automated access (HTTP 403) | Citations point to guidance pages, not statutes |
| K2 | Effective dates recorded on 35 of 123 provisions | Others describe the rule as published on the source-check date |
| K3 | No provision states that Singapore PRs do not need a work pass | Routing rule that skips the work-pass agent is internal, not cited |
| K4 | Self-Help Group contribution tables held as unverified | SHG item = unverified; no amount computed |
| K5 | Employment terms pack has no deadlines list | Time limits live in provision text and checklist items |
| K6 | MOM's tripartite KET guidelines PDF was downloaded but not read; KET items use MOM's web page (last updated 14 March 2024) only | KET item wording may be incomplete for edge cases (e.g. part-time) |
| K7 | Inconsistency: the termination pack holds the IR21 one-month deadline as unverified, while the CPF/payroll pack has a source-checked IR21 provision stating it | To reconcile in lawyer review |
| K8 | CPF rate tables stored for 2026 and 2027 only | Any other year is refused (`unsupported`) |
| K9 | CPF rates for private-sector, non-pensionable employees only (Table 1 and the PR graduated tables) | Pensionable and public-sector tables not stored |

## C. Calculation limits (deliberately refused or not modelled)

| # | Limit | Behaviour |
|---|---|---|
| C1 | Low-wage month (total wages ≤ $750) combined with an AW-ceiling shortfall from an earlier month | Refused (`unsupported`) |
| C2 | AW attributed to the calendar year in which it is paid in the payroll input; the "due and payable" timing rules for AW paid in a different year are not modelled | Input must assign AW to the right month |
| C3 | Multiple employers in a year: the AW ceiling is per employer (CPF Board), so this is correct per employer. Refunds of excess employee contributions across employers are not modelled | Not shown |
| C4 | Refund of over-paid AW contributions is reported as `aw_excess_refund_due`; the refund process (application to CPF Board) is not modelled | Figure shown, no process steps |
| C5 | Employees aged above 70 with PR graduated rates, and voluntary contributions | Tables are stored; not covered by specific tests |
| C6 | Wages are given as monthly totals; payments split across pay runs within a month are not modelled | Input must aggregate |

## D. Technical gaps

| # | Gap | Effect / next step |
|---|---|---|
| T1 | LLM steps not run: clause extraction uses regular expressions in the prototype; explanations and the validator for LLM text are specified only | Build with the quote-must-match rule; run the evaluation set |
| T2 | No API credentials in this environment: token counts `not_run`, measured cost **none** | Run `scripts/sg/measure-tokens.mjs` and log `usage` in UAT |
| T3 | Cost figures are estimates (chars/4 + 35% margin; thinking sizes assumed) | Replace with counted and measured figures |
| T4 | Minimum cacheable prefix (512 tokens) taken from the Claude API reference, which says to confirm in the prompt-caching docs; the price of token counting was not confirmed | Confirm before relying on them |
| T5 | Work-pass evaluators not built: a matter that engages work passes is **blocked** by the release gate (tested) | Build before any foreign-hire flow |
| T6 | Termination items are all stage-based; only the restrictive covenant is assessed at contract stage | Termination-stage evaluators needed for termination matters |
| T7 | Prototype is outside the app (`scripts/sg/`); nothing is wired into `src/gld` services, routes or UI | Phase 1 implementation, after review |
| T8 | Tests run with `node --test`, separate from the app's vitest suite (`npm test`) | Move into CI when the code moves into `src/` |
| T9 | Two items marked `todo` in the test suite: work-pass evaluators; SHG amounts | Open |
| T10 | Link check proves URLs load (82 of 82 on 16 Dec 2026), not that page content is unchanged | Add content hashing to the scheduled re-check |
| T11 | Facts the customer must supply are many (30 follow-up questions in the demo) | Group and prioritise questions in the existing follow-up screen; UX review |

## E. Test results, including failures

`node --test "scripts/sg/test/*.test.mjs"` (log: [demo/test-results.txt](demo/test-results.txt)):
**54 tests: 52 pass, 0 fail, 2 todo.**

Failures seen while writing the tests, both caused by the tests themselves, not by the code under test:

| Test | First result | Cause | Fix |
|---|---|---|---|
| "wage month before the PR date is rejected" | Failed: got `missing_facts`, expected `invalid_input` | The test data started employment in January 2025 but gave only a February payroll month, so the calculator correctly stopped at the missing January month first | Test data changed to start employment in February 2025; the calculator was not changed |
| KET/PDPA/release-gate suites | 3 failures: `patch is not a function` | Test helper default argument was `{}` instead of a no-op function | Helper fixed |

Earlier failure in the prototype (revision 2), kept here as the reason for the fail-closed rule: the
pay-date pattern did not match a clause broken across two lines, and the check reported "ok". Fixed by
whitespace normalisation and fail-closed evaluation; a test now covers it.
