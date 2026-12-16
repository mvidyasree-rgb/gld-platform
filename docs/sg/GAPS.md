# Singapore PR-hire prototype: remaining legal and technical gaps

Status: 16 December 2026, after revision 3, the deterministic-validation round (section F) and the contract-variation tests (G1–G8, F8–F14). **Not production-ready.** No provision in the knowledge base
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
| T1 | LLM steps not wired in: clause extraction uses regular expressions in the prototype; explanations and the validator for LLM text are specified only. A local model's saved extraction output has been replayed through the intake check and rules (no false pass; see section F) | Build with the intake check (`verify-extraction.mjs`); run the evaluation set |
| T2 | No API credentials in this environment: token counts `not_run`, measured cost **none** | Run `scripts/sg/measure-tokens.mjs` and log `usage` in UAT |
| T3 | Cost figures are estimates (chars/4 + 35% margin; thinking sizes assumed) | Replace with counted and measured figures |
| T4 | Minimum cacheable prefix (512 tokens) taken from the Claude API reference, which says to confirm in the prompt-caching docs; the price of token counting was not confirmed | Confirm before relying on them |
| T5 | Work-pass evaluators not built: a matter that engages work passes is **blocked** by the release gate (tested) | Build before any foreign-hire flow |
| T6 | Termination items are all stage-based; only the restrictive covenant is assessed at contract stage | Termination-stage evaluators needed for termination matters |
| T7 | Prototype is outside the app (`scripts/sg/`); nothing is wired into `src/gld` services, routes or UI | Phase 1 implementation, after review |
| T8 | **Resolved 16 Dec 2026.** `npm test` (vitest, no config file) picked up the three `node:test` files in `scripts/sg/test/` and listed them as failed files, so it exited with code 1; the deploy workflow runs `npm test` on pushes to main, so merging would have blocked deploys. Now `vitest.config.ts` excludes `scripts/sg/**` (vitest defaults otherwise kept) and the prototype tests run with `npm run test:sg`. Still open: CI (`deploy.yml`) does not run `test:sg` | Decide whether CI should run `npm run test:sg` when the prototype moves into `src/` |
| T9 | Two items marked `todo` in the test suite: work-pass evaluators; SHG amounts | Open |
| T10 | Link check proves URLs load (82 of 82 on 16 Dec 2026), not that page content is unchanged | Add content hashing to the scheduled re-check |
| T11 | Facts the customer must supply are many (30 follow-up questions in the demo) | Group and prioritise questions in the existing follow-up screen; UX review |
| T12 | Field rules (`field-specs.mjs`) are English-wording checks written for the synthetic contract. They prove a quote mentions the right subject, not that it means what the field needs: Negative statements are detected since G1 (state `negated`), with English patterns for ten fields only. Other wording, languages, tables or scanned documents may be rejected (safe: `needs_fact`) | Extend with real contract samples (including negative and exception wording); consider a second extraction pass or human confirmation for decisive fields |
| T13 | The "possibly stated" cross-check uses the prototype's patterns, which only know the synthetic contract's wording. On other contracts a model's wrong "not stated" would usually not be caught and would become `risk` ("missing"): wrong in the cautious direction | A second, independent extraction pass for fields whose absence produces `risk` |
| T14 | Value parsers are narrow: pay day only "by the Nth of the following month"; notice needs both parties in one quote; dates only "D Month YYYY"; leave takes the first number of days. Anything else is `needs_fact` | Widen with real samples; every parser fails closed |
| T15 | The saved model run asked for 26 of the 34 fields; the replay fills the other 8 from the patterns | Ask for all 34 fields in the next model run |
| T16 | A quote that occurs more than once is located at its first occurrence (logged) | Acceptable for evidence; revisit if positions are shown to users |

### D1. Gaps found by the contract-variation tests (not fixed yet)

Found on 16 Dec 2026 by running one-clause variations of the fictional contract through the current code
(`scripts/sg/test/contract-variations.test.mjs`). Each gap's cases are in that file as `todo` tests with the
expected result written out; they run and are reported, and become ordinary tests when the gap is fixed.
Fixes need separate approval. None of them adds or changes a legal rule.

| # | Gap | Cases (`todo`) | Today | Direction |
|---|---|---|---|---|
| G1 | **Fixed (G1 commit).** A negative statement counted as stated: field rules check the subject, not whether the sentence says it is absent ("No rest day is provided", "Monthly deductions: none.", "not entitled to paid annual leave during probation") | R6a, R6b, D5, E8 (now real tests) and G1-1 to G1-11 | Was KET part `compliant`. Now state `negated`: never compliant; KET part `unverified` or `needs_fact`; checks `needs_fact`; "none" sets a stored applicability fact (items 9, 10, 15, 16) only when the customer has not given it and the document does not also state the item | Fixed |
| G2 | **Fixed (G2 commit).** A quote from the wrong clause was accepted: the probation-period notice is taken as the notice after confirmation | N8b (now a real test) and G2-1 to G2-12 | Was KET 17 and notice check `compliant`. Now context rules for the notice after confirmation and the pay date, judged on the quote's clause part, sentence and paragraph (lead-ins across paragraph breaks included): a probation clause, or a bonus, claim or reimbursement date, is `rejected` (needs_fact); the original quote, the reason and the clause are kept in the intake log | Fixed |
| G3 | **Fixed (G3 commit).** Contradictory clauses were not detected: only the one quoted clause was checked, so the result depended on which clause the model picked | N9a, N9b, E7a, E7b (now real tests) and G3-1 to G3-9 | Was `compliant` or `risk`. Now the whole document is scanned for decisive fields (notice after confirmation, pay date, annual / outpatient / hospitalisation leave days, basic salary, start date, probation), whatever the model quoted or answered. Different values give state `conflicting`: KET item or part and the decisive check `needs_fact` with lawyer review; every clause and its value kept; which prevails is not decided. By the user's G3 decision, N9a and N9b expect KET 17 `needs_fact` (their approved todo said `compliant`); their notice-check expectation is unchanged | Fixed |
| G4 | A reference to the law counts as stated ("notice as provided in the Employment Act"); a reference to a policy is already `unverified` | N10 | KET 17 `compliant` | Legal reading assumed (F9) |
| G5 | The same vague clause ("normal office hours", "times to be agreed", "a date to be confirmed") gives `needs_fact` if the model quotes it but `risk` if the model says "not stated" | W5b, W9b, M2b | `risk` | Inconsistent (F8) |
| G6 | Field rules too narrow for common wording: "9am-6pm" (too short), "09:00 to 18:00", "between 9 am and 6 pm", "rest days" / "off-days" (plural), "SGD 9,200", "from either side" | W1, W2, W8, R7, R8, S4, N7 | `needs_fact` | Safe; extra questions for the customer |
| G7 | Values lose detail: an annual salary is a bare number (period lost); only the first of several allowances is read. No rule uses these values yet | S2v, S5v | Value incomplete | Latent |
| G8 | The deductions check says "No deduction clause found" when a fixed deduction is stated | D1r | Reason misleading (status `needs_fact`) | Wording |

## E. Test results, including failures

`npm run test:sg` (same as `node --test "scripts/sg/test/*.test.mjs"`; log: [demo/test-results.txt](demo/test-results.txt)). The app's own tests run separately with `npm test`:
**176 tests: 160 pass, 0 fail, 16 todo** (54 earlier tests; 20 in `extraction-verification.test.mjs`, R1–R18; 102 in `contract-variations.test.mjs`). The 2 earlier `todo` tests are unchanged; 14 are the open gaps G4–G8 (section D1), each confirmed to fail its expected result today. G1 turned 4 `todo` cases into real tests (expectations unchanged) and added G1-1 to G1-11.

G1 round: R6a and R6b failed once after the guard "a negative statement next to a positive one is not used as a fact" was added. Cause: **a defect in the new guard**. The stand-in pattern for the rest day matched the fragment "rest day is provided." inside "No rest day is provided.", and the guard counted it as a separate positive statement. Fix: a candidate inside the negative sentence's own span is ignored. Expected results were not changed. Demo output and the Qwen replay: no status changed.

G2 round: no test failed. N8b turned from `todo` into a real test (expectation unchanged); G2-1 to G2-12 added. Demo output and the Qwen replay: no status changed (only the generation time differed, so the files were not re-committed). Limits: context markers are English wording ("probation", "confirmation", "after … probation"; "salary", "wages"; "bonus", "claim", "reimbursement", "commission", "incentive", "expense"); a sentence that states salary and another payment in the same clause part is rejected as ambiguous (needs_fact); sentence ends after uncommon abbreviations may be misread, in which case the wider context decides.

G3 round: N9a and N9b failed only on KET item 17 (got `needs_fact`, todo expected `compliant`). Cause: **the user's G3 decision** (a KET item with conflicting values is `needs_fact` with lawyer review, never `compliant`), which supersedes that part of the approved todo; only that value was changed, with a comment, and their notice-check expectation is unchanged. Three new G3 tests failed once because of **faults in the tests**: one read a value that the output summary does not expose; two expected exact quotes, but in text without paragraph breaks the scanned clause starts with its heading ("Governing law Either party …"), which is still word for word in the document. Demo output and the Qwen replay: no status changed (only a new `conflicting: 0` count). Limits: the scan finds clauses that pass the English field rules and have a readable value; a clause the parsers cannot read is not compared; 1 month and 4 weeks in two clauses count as a conflict (not assumed equal, F3); a carry-forward, encashment, additional-days, revision or extension clause is treated as a different context by wording; without paragraph breaks a conflict quote may start with the clause heading.

Fix A round (positive against negative statements, from the consolidated G1–G3 review): for every field with negative patterns the whole contract is now read for clauses that state the item and unqualified clauses that state there is none, whichever clause the model quoted. Both present, about the same item and context: the field is `negated` with `also_stated` and every clause kept (`statements`), KET item or part `needs_fact` with lawyer review and all clauses as `conflicts`, never `compliant` or `not_applicable` (checked before any applicability fact). Not compared: different kinds (housing vs transport allowance, dental vs medical cover), carry-forward / encashment clauses, probation-period notice, qualified negatives ("during probation"), "no rest day pay". Review cases C3 (rest day compliant) and C4 (existing deduction not applicable) now give `needs_fact` with lawyer review for both model choices. Tests A-1..A-9 added; no existing expectation changed; demo and Qwen replay statuses unchanged. Open from the review: B (conflict scan behind a rejected or negated quote), C (KET-item questions reaching follow-up questions), D (consistency checks in the output check), E (rejected quotes in customer-facing output).

Fix B round (conflicts behind the model's selection, review cases C1, C2, C6): the G3 whole-document conflict scan now also runs when the model's quote was rejected (invented, or from the wrong context such as a probation or bonus clause) or negated, as well as for verified, not-stated and possibly-stated answers. Same field rules, context rules (G2) and negation checks (G1, Fix A). A rejected quote is never added to the conflicts (it may not be in the document); it is logged as `rejected_quote`. A negated quote is word for word in the document and is kept among the conflicts as a negative statement (value null), marked as the model's selection. Annual leave (KET 14 and the annual-leave check), notice after confirmation (KET 17 and the probation and notice check) and the salary pay date (pay-timing check; the pay date has no KET item of its own) now give `needs_fact` with lawyer review and every clause, whatever the model returned. Without a genuine conflict the previous result is unchanged. Tests B-1..B-6 (18 cases) added; no existing expectation changed; demo and Qwen replay statuses unchanged.

Fix C round (KET item questions reach the customer): `check-kets` now lists every KET item or part that is `needs_fact` or `unverified` (`pending_items`) and names them in its reason. Each item's own question goes into `follow_up_questions`, labelled with its item ("KET item 17 (notice period): …"). One question per contract field: where a KET item already asks about a field, a decisive check waiting on the same field does not ask again. Exact duplicates are dropped. Unverified items are not facts for the customer; no question is invented for them, and they are listed for lawyer review. A new `confirmation_needed` list names everything waiting for confirmation: each check and KET item or part, its status, its question, and whether it needs the customer or lawyer review. Statuses, lawyer-review flags and release status are unchanged. Demo: two questions that were never asked before now appear (KET item 10 fixed deductions, KET item 15 medical benefits), and the release and lawyer-review list are the same. Qwen replay statuses unchanged. Tests C-1..C-7 added; no existing expectation changed.

Fix D round (consistency of the final output): a new consistency check runs in the pipeline before the release decision (any failure blocks release) and is exported as `validateOutput(doc, out, kb)` for a finished output. It compares the output with the intake check's own evidence: a contradicted field (G3 conflict, or Fix A / G1 stated and negated) must give `needs_fact` with lawyer review on the KET item or part and on the decisive check, with every clause kept (never fewer than two); no KET item or check is compliant on conflicting or negative evidence or on a contradicted clause (also when the check's field link is removed), and a contradicted item is never not_applicable. Quoted text inside reasons, questions, actions and follow-up questions must be in the document word for word (quoted knowledge-base labels such as an age band are allowed). KET item and part statuses, `ket_check`, `check-kets` (status, pending items, lawyer review), `follow_up_questions`, `confirmation_needed`, the lawyer-review list and the release status must match what the results give. Evidence and consistency only: no legal rule is applied. Tests D-0..D-8 (legitimate outputs pass; 25 tamperings caught); no existing expectation changed; demo and Qwen replay unchanged.

Fix E round (rejected quotes stay internal): before this fix, rejected quotes reached the output only through the intake log in `extraction_check` (`quote`, `context`, and Fix B's `rejected_quote`); KET items, reasons, questions, actions, `confirmation_needed` and the lawyer-review list were already clean (checked with an invented quote for every one of the 33 extraction fields). The full intake log now sits in `internal_audit.extraction_log` (labelled internal), with rejected entries labelled `rejected_quote` and `rejected_context`; nothing is deleted. `extraction_check.log` is a customer-safe copy: rejected entries keep the field, event and reasons and show `rejected_quote_withheld: true`. `customerView(out)` drops the internal section. The output check now rejects any rejected quote that is not in the document (12 characters or more) appearing anywhere in the customer-facing output, and any rejected quote shown in the customer log for the item it was rejected for. A real clause offered for the wrong item may still appear where it is verified evidence for another item. Tests E-1..E-7 added. Three existing tests (G2 `expectRejected`, G2-1, B-1) now read the rejected quote from the internal audit log instead of the customer log; their assertions are otherwise unchanged. Demo and Qwen replay statuses unchanged; the saved replay (an internal evaluation record) keeps the full log, with its two rejected entries now labelled `rejected_quote`.

Contract-variation round: one failure while writing the tests, M4 ("a rejected quote must not reach the results"). Cause: **a fault in the test**. Its marker "1 January 2027" also appears, correctly, in the CPF rate sources. The marker was changed to the fabricated date "15 March 2027", which appears nowhere else; no code changed.

Deterministic-validation round, failures seen while making the change:

| Test | First result | Cause | Fix |
|---|---|---|---|
| 7 KET tests | Failed: `evaluateKets needs fields from verifyExtraction` | Intended: the rules now refuse unverified extraction output, and the test helper passed raw output | Helper sends the text through the intake check; no expected value changed |
| "an extracted quote that is not in the document blocks release" | Failed: release was `released_pending_facts` | Intended change: an invented quote is now rejected at intake (never evidence) and the check is `needs_fact` | Test rewritten to assert rejection; blocking by the output check is now R17 |
| R2 (garbled quotes never reach the results) | Failed | **Real defect in the new code**: the rejected quote was attached to the KET item as `offered_quote` | Rejected quotes stay in the intake log only; a candidate quote is shown only when the patterns found it word for word, and the output check covers it |
| Demo output (not a test) | Notice check changed from `risk` to `needs_fact` | **Real defect in the new code**: "1 month vs 2 weeks" was treated as not comparable | Calendar arithmetic (a month is 28–31 days) separates certain from uncertain cases; R15 covers both |

Earlier failures (revision 3):

| Test | First result | Cause | Fix |
|---|---|---|---|
| "wage month before the PR date is rejected" | Failed: got `missing_facts`, expected `invalid_input` | The test data started employment in January 2025 but gave only a February payroll month, so the calculator correctly stopped at the missing January month first | Test data changed to start employment in February 2025; the calculator was not changed |
| KET/PDPA/release-gate suites | 3 failures: `patch is not a function` | Test helper default argument was `{}` instead of a no-op function | Helper fixed |

Earlier failure in the prototype (revision 2), kept here as the reason for the fail-closed rule: the
pay-date pattern did not match a clause broken across two lines, and the check reported "ok". Fixed by
whitespace normalisation and fail-closed evaluation; a test now covers it.

## F. Legal-rule questions raised by the deterministic-validation round (for lawyer review)

The intake check added no Singapore legal requirement. Where a wording rule or a check depends on how a legal
rule is read, it is listed here. Each is applied conservatively today (the uncertain case is `needs_fact` or
`unverified`), and none is presented as confirmed.

| # | Question | How the prototype handles it now | Where |
|---|---|---|---|
| F1 | What counts as a "fixed deduction" for KET item 10. MOM's definition is not in the knowledge base | A conditional deduction (loss or damage, "may deduct") or the CPF deduction is not accepted as evidence for item 10; the item stays `needs_fact` unless the employer states the fact | `field-specs.mjs` fixed_deductions; R6 |
| F2 | Notice equality. The stored `probation-notice` text puts "the notice period must be the same for employer and employee" in the sentence about contracts that are silent on notice. The check (unchanged since revision 3) applies equality to every contract, so unequal contractual notice is `risk` | Unchanged; needs confirmation whether equality applies when the contract sets the notice | `check-probation-notice` |
| F3 | Whether one month and four weeks are the same notice period | Not assumed: `needs_fact`. Only periods that cannot overlap on the calendar (2 weeks vs 1 month) are treated as different | `compareDurations`; R15 |
| F4 | Sick leave stated below the statutory 14 / 60 days | `risk`, measured against the full entitlement from 6 months' service (pro-rated from 3 months, as stored). Whether a lower contractual figure is itself a breach, or simply overridden by statute, needs confirmation | `check-sick-leave`; R13 |
| F5 | Itemised payslips. The stored rule requires them for employees covered by the Employment Act; a contract need not mention them | With the pay date within 7 days, the check asks (`needs_fact`) unless the contract provides for itemised payslips; it is never `risk` for silence | `check-payslips-and-pay-timing`; R16 |
| F6 | KET timing. The stored rule says KETs "should" be given no later than 14 days after the start, for employment of at least 14 days | Later than 14 days → `risk`; the 14-day employment condition is assumed met for a permanent hire; consequences (penalties) remain unverified (L9) | `check-kets` timing; R14 |
| F7 | Leave stated only by reference to a policy. L4 covered outpatient sick leave; the same reading now applies to annual and hospitalisation leave | KET item 14 part `unverified` (lawyer review) | `kets.mjs`; L4 |
| F8 | Whether vague terms satisfy a KET item: daily working hours given as "normal office hours" or "at times to be agreed" (item 6), or a start date "to be confirmed" (item 4) | Not assumed either way. Expected in the tests: `needs_fact` with a question, whatever the model answers (G5) | `contract-variations` W5, W9, M2 |
| F9 | Whether a notice clause that only refers to the law ("as provided in the Employment Act") satisfies KET item 17 | Expected in the tests: `unverified` (lawyer review), the same reading as a policy reference (F7); today `compliant` (G4) | `contract-variations` N10 |
| F10 | Whether a fixed deduction stated without an amount ("a fixed monthly deduction for staff loan repayment") satisfies KET item 10, or the amount must be stated | Current rule unchanged: `compliant` when a fixed deduction is stated; flagged, not assumed correct | `contract-variations` D2 |
| F11 | When the contract says nothing about notice after confirmation, statutory notice applies. Whether the notice check should then be `risk` (as now) or another status | KET item 17 `risk` (item missing) is unchanged; the check's label is flagged, not changed | `check-probation-notice`; N8a |
| F12 | A contract that says no rest day is provided. For a Part 4 employee the stored rule gives one rest day a week; whether the clause is a breach, void, or for consideration with the facts (e.g. work on the rest day paid as stated) is not settled here | Expected in the tests: never `compliant`; the KET part `unverified`, and the Part 4 rest-day check's status left to lawyer review (G1) | `contract-variations` R6a, R6b |
| F13 | Which of two contradictory clauses prevails (notice in clause 11 vs a later clause; two pay dates, one "notwithstanding clause 4") | Not decided by the prototype. Since G3: KET item and decisive check `needs_fact` with lawyer review, whichever clause the model quotes; all clauses kept | `contract-variations` N9, E7, G3-1 to G3-9 |
| F14 | Annual leave excluded during probation ("not entitled to paid annual leave during probation"): how this relates to the statutory entitlement after 3 months' service | Expected in the tests: the KET annual-leave part and the annual-leave check `needs_fact`; not compared with the statute (G1) | `contract-variations` E8 |
