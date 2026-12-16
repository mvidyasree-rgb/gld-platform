# Working-flow specification: a Singapore employer hires a Singapore PR

Status: specification for stakeholder review, **revision 3** (corrections from the review findings).
No production code has been changed. **Not production-ready.**
Date: 16 December 2026. Companion to [SG_LEGAL_AI_DESIGN.md](../SG_LEGAL_AI_DESIGN.md),
[KB_EVIDENCE.md](KB_EVIDENCE.md) and [GAPS.md](GAPS.md).

**What is real and what is specified.** The deterministic part of this flow (routing, CPF calculation,
KET check, checklist evaluation, validation and release gate) has been **run** as a prototype on the
real knowledge packs: `node scripts/sg/demo-pr-hire.mjs`. Every checklist item with its severity,
status, reason, evidence and sources is in [demo/demo-output.md](demo/demo-output.md) (readable) and
[demo/demo-output.json](demo/demo-output.json) (full). The prototype lives in `scripts/sg/` and is not
imported by the app. The LLM steps (classification, clause extraction, explanations) are **specified,
not run**: no Claude credentials are configured here. Regular expressions stand in for clause extraction
and are labelled as such.

All parties are fictional. All legal content comes from knowledge packs that are source-checked and
link-checked but **not legally verified: no provision has been reviewed by a qualified Singapore lawyer.**

---

## 1. The scenario

**Customer question (typed into the existing "new matter" screen):**

> We are a Singapore company hiring Daniel Koh as Senior Operations Manager from 1 December 2026. He is a
> Singapore PR since June 2019, born 14 March 1969. Basic salary S$9,200 a month plus a fixed S$300
> transport allowance, and a one-off S$5,000 sign-on bonus paid with his December salary. The offer
> letter is attached. What do we have to do, how much CPF do we pay, and is the contract compliant?

**Uploaded document:** [demo/sample-employment-contract.txt](demo/sample-employment-contract.txt), a
one-page letter written for this demo with deliberate defects (late salary date, uncapped deductions,
unequal notice, NRIC and data-retention clause, worldwide 24-month non-compete, an employer CPF rate
that does not match the employee's age band, and missing KET items).

**Facts used.** Unknown facts are recorded as `null` and are never guessed.

| Fact | Value | Why it matters |
|---|---|---|
| Residency; PR since | Singapore PR; 1 Jun 2019 | CPF applies; PR year decides graduated vs full rates |
| Date of birth | 14 Mar 1969 | CPF age band (changes the month after a 55th/60th/65th/70th birthday) |
| Role | Senior Operations Manager (manager, non-manual) | Part 4 of the Employment Act; WICA; KET overtime items |
| Contract type | Permanent | KET item 5 (duration) not applicable |
| Pay | Basic $9,200; fixed transport allowance $300; sign-on bonus $5,000 (December 2026) | OW/AW, SDL, KETs |
| Payroll used | Dec 2026 (actual) and Jan 2027 (projection, no AW) | Shows the 2026 and 2027 rates |
| PR joint application (F/G or F/F) | not needed (3rd year or later) | |
| Fixed deductions; medical benefits | **unknown** | KET items 10 and 15 |
| Company headcount; foreign pass holders | **unknown** | AIS e-filing; LQS, levy |
| Self-Help Group fund | **unknown** | SHG deduction |
| PDPA organisation facts (marketing, overseas transfers, data intermediaries, etc.) | **unknown** | Conditional organisation-wide PDPA duties |

---

## 2. Flow, step by step

| # | Step | Who | Output in this scenario |
|---|---|---|---|
| 1 | Scope gate | Rules + LLM | Singapore employment: in scope |
| 2 | Routing | Rules first; LLM may add, never remove | Engaged: employment terms, CPF and payroll (PR employee), PDPA, termination. **Not engaged:** work passes (internal rule; no stored provision says PRs need no work pass, a recorded gap) |
| 3 | Facts | Rules | Known facts above; unknown facts stay `null` and become questions |
| 4 | Document reading | LLM (prototype: patterns) | Per field only `{found, quote}`. The quote must be copied from the document; the LLM gives no status, value or opinion |
| 4a | Intake check | Rules | Each field gets an evidence state (verified / reference_only / not_stated / possibly_stated / rejected / negated / conflicting) and values are read from the verified quote only (section 5.4). Evidence is not compliance |
| 5 | Calculations | Rules | CPF per month with the age band, PR year, rate table, OW/AW ceilings (section 3); SDL; Part 4 coverage |
| 6 | KET check | Rules | Each of MOM's 18 KET items: compliant / risk / needs_fact / not_applicable / unverified (section 4.1) |
| 7 | Checklist evaluation | Rules | Exactly one result for each of the 61 checklist items of the 4 engaged packs, with `severity` and `status` separate (section 4.2) |
| 8 | Validation | Rules | Every item has one result; statuses and severities from the allowed lists; every provision exists; every quote in the output is in the document (backstop to step 4a); compliant results have evidence; no CPF figure if CPF was refused (section 5) |
| 9 | Release gate | Rules | `blocked` / `incomplete` / `released_pending_facts` / `released`. This run: **released_pending_facts**, confidence **low** |
| 10 | Explanations | LLM | Only from provisions, rule results and quoted clauses; validated (section 6.1) |
| 11 | Composition | Rules | The existing `AnswerOutput`, shown by the existing UI (section 7) |

---

## 3. Calculations (deterministic; no LLM)

Rates come from `src/gld/knowledge/sg/cpf_rate_tables.json`, extracted by
`scripts/sg/extract-cpf-tables.mjs` from CPF Board's official 2026 and 2027 rate PDFs (file hashes stored;
each row cross-checked against the PDF's printed maximum on the $8,000 ceiling).

### 3.1 Rules applied (each is a stored provision with a verbatim source quote)

| Rule | Provision | Source wording (CPF Board) |
|---|---|---|
| Age band changes the month **after** the birthday | `cpf-age-band-change` | "New contribution rates apply from the first day of the month after the employee's 55th, 60th, 65th or 70th birthday." |
| PR year | `cpf-pr-year-determination` | "The first year begins on the day of SPR conversion The second year begins on the first day of the month after the first anniversary of SPR conversion The third year begins on the first day of the month after the second anniversary..." |
| 2027 rates | `cpf-rates-2027` (effective 1 Jan 2027) | "The changes apply to wages earned from 1 January 2027"; graduated PR rates unchanged |
| AW ceiling | `cpf-aw-ceiling`, `cpf-aw-ceiling-method` | "$102,000 - Total Ordinary Wage subject to CPF for the year", "per employee, per employer, per calendar year"; estimated at each AW payment, recalculated on actual OW in December or the last month of employment |

### 3.2 CPF for this employee

| | December 2026 | January 2027 (projection) |
|---|---|---|
| Age band | 55th birthday March 2024, new band from April 2024: **above 55 to 60** | above 55 to 60 |
| PR year | 3rd year began 1 Jul 2021: **full rates** | full rates |
| Rate table | 2026 Table 1: total 34%, employer 16%, employee 18% | **2027 Table 1: total 35.5%, employer 16.5%, employee 19%** |
| Ordinary Wages | $9,200 + $300 = $9,500, capped at **$8,000** | $9,500, capped at $8,000 |
| AW ceiling | $102,000 − OW subject to CPF with this employer in 2026 ($8,000: one month) = **$94,000** (final: December) | new calendar year; no AW paid |
| Additional Wages | sign-on bonus $5,000, all subject | none |
| Total contribution | round(13,000 × 34%) = **$4,420** | round(8,000 × 35.5%) = **$2,840** |
| Employee share (rounded down) | 13,000 × 18% = **$2,340** | 8,000 × 19% = **$1,520** |
| Employer share | 4,420 − 2,340 = **$2,080** | 2,840 − 1,520 = **$1,320** |
| SDL | 0.25% of $14,500, capped: **$11.25** | |

Two inputs are **rule applications that need Singapore lawyer review**, not quoted rules: the fixed
transport allowance treated as Ordinary Wages and the sign-on bonus as Additional Wages. Both are listed
as unverified in the CPF pack and the item that uses them (`chk-ow-aw-ceilings`) is flagged for review.

### 3.3 What changed from revision 2, and why it matters

| Revision 2 | Revision 3 |
|---|---|
| Age taken at month end ("57 at 31 Dec 2026") | Band changes from the month after the birthday. Same band here, but a June birthday now moves the rate in July, not June (CPF Board example 10 reproduced in the tests) |
| PR year counted in whole years | CPF's month-after-anniversary rule |
| January 2027: "not calculated" | Calculated from the official 2027 table, labelled effective 1 Jan 2027 |
| PR 2nd year above 55: "not calculated" | Calculated from CPF Board's graduated tables (G/G by default, stated as an assumption; F/G or F/F if a joint application is given) |
| AW ceiling used "OW for the year" loosely | Year-to-date OW with this employer is built month by month; every employed month must be present; ceiling re-estimated at each AW payment and finalised in December or the last month; shortfalls charged at the rate of the month the AW was paid (CPF Board example 11) |

### 3.4 Refusals: the calculation stops, and no CPF figure is shown anywhere

| Case | Status | Example |
|---|---|---|
| Date of birth, residency, PR date or start date missing | `missing_facts` | Test: missing date of birth releases the answer as **incomplete**, CPF items `needs_fact`, no CPF figure in any item |
| A month of the year-to-date payroll missing | `missing_facts` | Test: Jan and Mar given, Feb missing |
| Wage month with no stored rate table (e.g. 2028) | `unsupported` | CPF items become `unverified`; the 2027 table is not reused |
| Negative wages, duplicate months, months outside employment, wage month before PR date | `invalid_input` | |
| Low-wage month (≤ $750) combined with an AW-ceiling shortfall from an earlier month | `unsupported` | Not modelled; refused rather than approximated |

---

## 4. Results of the prototype run

Full table with every item's evidence and sources: [demo/demo-output.md](demo/demo-output.md).

### 4.1 KET check, item by item (MOM's list)

One missing applicable item makes the KETs **non-compliant**; unknown applicability is never treated as
compliant.

| # | KET item | Status | Basis |
|---|---|---|---|
| 1–4 | Employer, employee, job title and duties, start date | compliant | Quotes from the letter |
| 5 | Duration (fixed-term only) | not_applicable | Fact: permanent contract |
| 6 | Working arrangements | **unverified** | Hours ("9.00 am to 6.00 pm") and days ("Monday to Friday") stated; **rest day not stated**. Whether MOM's rest-day item applies to a manager outside Part 4 is not in the knowledge base: **lawyer review** |
| 7–9 | Salary period, basic salary, fixed allowances | compliant | Quotes |
| 10 | Fixed deductions | **needs_fact** | Not stated; whether any exist is unknown |
| 11–12 | Overtime period and rate | not_applicable | Quote: "As a managerial employee, you are not entitled to overtime pay." (MOM: PME with no overtime pay need not include them) |
| 13 | Other salary components | compliant | Quote: sign-on bonus clause |
| 14 | Types of leave | **risk** | Annual leave compliant; outpatient sick leave **unverified** (only "in accordance with the Company's policy": lawyer review); **hospitalisation leave missing** |
| 15 | Other medical benefits | **needs_fact** | Not stated; whether any are provided is unknown |
| 16–17 | Probation, notice | compliant (stated) | Quotes. The unequal notice is a separate finding (4.2) |
| 18 | Place of work (optional) | compliant | Quote |

**KET result: risk** (item 14 missing hospitalisation leave), with items 6 and 14 also needing lawyer
review and items 10 and 15 waiting for facts.

### 4.2 Every checklist item: severity and status are separate

Totals for the 61 items: **compliant 4, risk 7, needs_fact 29, not_applicable 20, unverified 1.**

| Severity | compliant | risk | needs_fact | not_applicable | unverified |
|---|---|---|---|---|---|
| required (51) | 4 | 6 | 26 | 15 | 0 |
| recommended (10) | 0 | 1 | 3 | 5 | 1 |

**Risk (7):**

| Item | Severity | Finding | Quote |
|---|---|---|---|
| `check-kets` | required | KET item 14 incomplete (section 4.1) | item-by-item quotes |
| `check-payslips-and-pay-timing` | required | Pay by the 10th of the next month; limit is 7 days after the salary period; no payslip clause | "Salary will be paid by the 10th of the following month." |
| `check-deductions` | required | Loss/damage deduction without inquiry or 25% cap | "The Company may deduct from your salary any loss or damage..." |
| `check-probation-notice` | required | Employee 1 month, Company 2 weeks; must be equal | notice clause |
| `employee-notice` (PDPA, employee scope) | required | "for any purpose" does not notify purposes | "for any purpose" |
| `employee-data-retention` (PDPA, employee scope) | required | "indefinitely" conflicts with retention limitation | retention clause |
| `chk-restrictive-covenants` | recommended | 24-month worldwide non-compete; reasonableness is a legal judgement: **lawyer review** | non-compete clause |

**Compliant (4):** Part 4 status determined (covered by the Act, not by Part 4); annual leave 14 days
(minimum 7); CPF applies and the contract provides for it; only the employee share is deducted.

**Needs fact (29):** employer CPF rate (contract says 17%; statutory employer rate 16% in December 2026
and 16.5% from January 2027: intended or a drafting error?); OW/AW treatment, CPF payment and SDL set-up
(correct figures shown, payroll set-up not provided); IR8A/AIS (headcount); LQS and levy (foreign pass
holders); sick leave policy; public holidays; parental leave; flexible-work process; fair employment;
NRIC basis (**lawyer review**); and **all 16 organisation-wide PDPA items** (section 4.3).

**Not applicable (20), each with the stated fact:** hours/overtime and rest day (Part 4 does not apply);
worker classification (employee); PR graduated rates (3rd PR year); IR21 (no departure; recorded as a
future obligation); WICA (non-manual, above $2,600); and 14 termination-stage items (fact: new hire, no
termination, retrenchment or retirement event; future re-employment duty recorded).

**Unverified (1):** Self-Help Group contribution (fund depends on NRIC race/religion, and SHG tables are
held as unverified in the knowledge base, so no amount is computed).

### 4.3 PDPA: employee-specific vs organisation-wide

| Scope | Items | How they are decided |
|---|---|---|
| Employee-specific (3) | `employee-notice`, `nric-collection-justified`, `employee-data-retention` | From the contract: 2 risk, 1 needs_fact |
| Organisation-wide, unconditional (9) | privacy policy, DPO contact, withdrawal of consent, access/correction, complaints, retention policy, security, breach plan, staff training | Always apply to an employer. **needs_fact** until evidence is given; never closed by default |
| Organisation-wide, conditional (7) | legitimate interests, deemed consent by notification, marketing opt-in, DNC checks, overseas transfers, data intermediaries, business improvement | **needs_fact** with the condition question (e.g. "Does the company send marketing messages?"). Become **not_applicable only when the employer states the condition is false** |

Revision 2 marked 15 of these "not triggered". That was wrong for organisation-wide duties that apply to
every employer, and is corrected.

---

## 5. How mandatory requirements are prevented from being missed

### 5.1 The mechanism

```
engaged packs (rules decide; LLM may add, never remove)
   -> registry = every checklist item of every engaged pack            (61 here; 51 required)
   -> for each item: one result {severity (from pack), status (computed), reason, evidence, sources}
        status in: compliant | risk | needs_fact | not_applicable | unverified
        compliant needs evidence; not_applicable needs the fact that excludes it;
        a value that cannot be read -> needs_fact (fail closed)
   -> validation (any failure -> blocked, nothing released)
   -> release gate:
        CPF refused         -> incomplete: no CPF figures anywhere, confidence low
        needs_fact/unverified -> released_pending_facts, follow-up questions
        otherwise           -> released (confidence never "high" while not lawyer-reviewed)
```

| Safeguard | What it prevents | Test |
|---|---|---|
| Rules engage agents; LLM can only add | A topic dropped by misclassification | routing |
| One result per registry item, checked | An item never looked at | "every checklist item ... exactly one result" |
| An engaged pack without evaluators blocks release | A new topic silently unassessed | "foreign employee engages work passes" → blocked |
| Severity and status separate, closed vocabularies | "required" read as a finding | "status and severity are separate vocabularies" |
| Quote checked at intake, word for word (section 5.4) | Invented or garbled contract terms used as evidence | R1–R5; "an extracted quote that is not in the document is rejected at intake" |
| Quote must be about its field (field rules) | A real sentence used as evidence for the wrong item (items 6, 10, 14 in the model evaluation) | R6–R8, R18 |
| The LLM cannot decide a status; extra keys discarded | Model judgements leaking into results | R9, R18b |
| Unverifiable evidence is needs_fact, never missing / n.a. / compliant | A rejected quote turning into a false "missing" or a false pass | R2, R5–R8, R12 |
| Output check (backstop) | A quote reaching the output another way | R17 |
| Fail closed | Silent passes | "pay date not found is needs_fact" |
| KET items checked one by one | Contract marked compliant with fields missing | KET suite (8 tests) |
| Organisation-wide items never closed by default | Missing PDPA duties | PDPA suite (5 tests) |
| CPF refusal propagates | Partial CPF figures | "missing date of birth", "unsupported year 2028" |

### 5.2 Error handling

| Situation | Behaviour |
|---|---|
| Missing fact needed for a calculation | Calculation refused (`missing_facts`), question asked, no figure shown |
| Calculation outside stored tables (year, low-wage + shortfall) | Refused (`unsupported`); dependent items `unverified` |
| Invalid input (negative, duplicate or out-of-range months) | Refused (`invalid_input`) |
| Clause not found in the document | `needs_fact` with a question; never compliant |
| Extracted quote not found word for word, or not about its field | Rejected at intake and logged; never used as evidence; the dependent check is `needs_fact` with a question (not "missing") |
| Extraction says "not stated", but deterministic patterns find possible text | `possibly_stated`: dependent check `needs_fact`, candidate quote shown (it is in the document) |
| Leave mentioned only by reference to a policy | `reference_only`: KET part `unverified` (lawyer review); sick-leave check `needs_fact` (policy requested) |
| Value cannot be read from a verified quote (e.g. half a notice clause) | `needs_fact` (fail closed) |
| Supplied value contradicts its quote | Supplied value discarded and logged; value read from the quote is used |
| Status, opinion or unknown key in the extraction output | Discarded and logged |
| A quote in the final output not found in the document | Validation failure: **blocked** (backstop) |
| Result cites a provision that does not exist | Validation failure: **blocked** |
| Engaged topic with no evaluator | Validation failure: **blocked** |
| LLM text fails validation (section 6.1) | Point removed and listed; summary regenerated once, else shown without an AI summary. Never replaced with hardcoded text |

### 5.3 Tests (run)

`npm run test:sg` (runs `node --test "scripts/sg/test/*.test.mjs"`; kept out of the app's `npm test` by `vitest.config.ts`): **176 tests, 160 pass, 0 fail, 16 todo** (14 of the todo tests are the open contract-variation gaps G4–G8 in GAPS.md section D1; the other 2 are work-pass
evaluators; SHG amounts). Full log, including the two test-authoring failures found and fixed on the
first run: [demo/test-results.txt](demo/test-results.txt) and [GAPS.md](GAPS.md).

| Suite | Covers |
|---|---|
| Age band | Birthday in the month vs the next month; birthday on the 1st and last day; 55/60/65/70; CPF Board example 10 |
| PR rates | Year 1/2/3 boundaries; G/G year 1 and 2; F/G; year 2 above 55; year 1 above 60; wage month before PR date |
| 2027 rates | 2026 → 2027 for age 57 and age 62; low-wage 2027 (TW $600 → $156 / $57); graduated rates unchanged; 2028 refused |
| OW/AW ceilings | CPF Board examples 1, 2, 3, 5 and 11; December joiner with the new-year ceiling; missing month stops |
| Rounding and safety | Nearest dollar / rounded-down employee share; missing DOB, missing PR date; foreigner; negative wages; SDL min/max |
| KETs | Sample contract not compliant; unknown → needs_fact; complete contract compliant; one item removed → risk; PME overtime; fixed-term |
| PDPA | Employee items from the contract; 16 organisation items never closed by default; condition false → not_applicable only for that item |
| Release gate | Coverage, evidence, sources with verification levels, confidence, CPF refusal, unsupported year, tampered quote (rejected at intake), fail-closed, engaged pack without evaluators |
| Extraction verification (R1–R18) | Word-for-word quotes and typographic tolerance; garbled, paraphrased and generic quotes; the item 6 / 10 / 14 false passes; ignored model judgements; replay of the saved Qwen output; value mismatch; possibly-stated text; sick leave, KET timing, notice durations, payslips; output backstop; every field rule has passing and failing examples |
| Contract variations (102 tests) | One clause of the fictional contract changed at a time: working-hours formats, notice periods and wording, rest-day wording, salary, allowances and deductions, quote typography and fabrication, missing and vague information. Each case states the expected evidence state, value and status separately. 75 pass, including G1-1 to G1-11 (negative statements) G2-1 to G2-12 (clause context, using the original text with its line breaks and paragraphs) and G3-1 to G3-9 (contradictory clauses); 14 are `todo` for the open gaps G4–G8 (expected result written out, failing today) |

### 5.4 Intake check for extracted evidence (scripts/sg/lib/verify-extraction.mjs)

The extractor (LLM in the product, patterns in the prototype) may return only `{found, quote}` per field.
Before any rule runs, every field is given an **evidence state**. The state says what evidence exists; it
never says whether a requirement is met.

| Evidence state | Meaning | How the rules treat it |
|---|---|---|
| `verified` | Quote found word for word (after typographic normalisation only: curly quotes, dashes, spaces) and it passes the field's wording rules (`field-specs.mjs`) | Input to the existing rule; the rule decides (e.g. pay by the 10th → `risk`; 5 days annual leave → `risk`) |
| `reference_only` | Leave named, no days stated, refers to a policy | KET part `unverified` (existing lawyer-review rule, L4); sick-leave check `needs_fact` |
| `not_stated` | Extractor says not stated and the patterns agree | Existing rule for absence: `risk` if it applies, `needs_fact` if applicability unknown, `unverified` where the rule is unclear (L3) |
| `possibly_stated` | Extractor says not stated (or gave no answer); patterns found possible text | `needs_fact`, with the candidate quote |
| `rejected` | A quote was given but is not in the document, is too short, is about another subject, comes from the wrong clause (G2: notice during probation offered as notice after confirmation; a bonus, claim or reimbursement date offered as the salary pay date), or is inconsistent. The clause is judged on the quote's own clause part, then its sentence, then its paragraph (with a lead-in ending in ":"); the nearest marker before the quote decides, and both markers in the quote's own part make it ambiguous. Line breaks inside a clause do not matter | `needs_fact` with a question; never `risk`/"missing", never `compliant`, never `not_applicable`. Applicability facts still apply (fixed deductions stated as none → item 10 `not_applicable`). The rejected quote stays in the intake log only |
| `conflicting` (G3) | For decisive fields (notice after confirmation, pay date, annual / outpatient / hospitalisation leave days, basic salary, start date, probation) the whole document is scanned, whatever the extractor quoted or answered. Each clause must pass the same field rules (wording, context, not negative) and have a readable value; carry-forward, encashment, additional-days, salary-revision and probation-extension clauses are a different context. Two or more different values: `conflicting`, with every clause and value kept (the extractor's choice is marked). Equal values in several clauses are not a conflict | KET item or part `needs_fact` with lawyer review, never `compliant`; the decisive check `needs_fact` with lawyer review and every clause as evidence. Which clause prevails is never decided (GAPS F13). The output check verifies every conflict quote |
| `conflicting` behind the model's selection (Fix B) | As above, found also when the model's quote was rejected or negated. A rejected quote is never one of the conflicts (logged as `rejected_quote`); a negated quote is kept as a negative statement | Same as `conflicting`: `needs_fact` with lawyer review on the KET item or part and the decisive check |
| `law_reference` (G4) | A notice clause that refers to legislation ("as provided in the Employment Act") and states no period; found by reading the whole contract, whatever the model answered | Alone: KET item 17 `unverified` (lawyer review) and the notice check `needs_fact` (lawyer review). With a stated period elsewhere: `needs_fact` with lawyer review, both kept. Never compliant; its legal effect is not decided |
| `negated` (G1) | The quote is in the document word for word and about the field, but states that the item is absent or excluded ("No rest day is provided", "Monthly deductions: none."). Checked only after the word-for-word check, so an invented "none" is `rejected`. A negation with an exception ("no deductions other than …") is `rejected` (not read either way). `qualified` when limited to a period ("during probation") | Never evidence that the item is provided, never `compliant`. KET part: `unverified` (lawyer review), or `needs_fact` when qualified. Checks: `needs_fact`, with the clause as evidence. Items 9, 10, 15, 16: an unqualified "none" records the stored applicability fact as false (source: the contract), only when the customer has not given it; the existing rule then gives `not_applicable`, as "not entitled to overtime pay" already does for items 11–12. Customer fact says otherwise, or the document also states the item: `needs_fact`. Part 4 rest-day check: `needs_fact` with lawyer review (F12); no legal consequence is drawn |
| `negated` with `also_stated` (G1, Fix A) | The contract both states the item and, in an unqualified clause about the same item and context, states there is none. Found by reading the whole contract, whichever clause the model quoted; every clause kept in `statements` | KET item or part `needs_fact` with lawyer review and every clause as `conflicts`; never `compliant` or `not_applicable`; no not-applicable fact is derived |

Follow-up questions (Fix C): every KET item or part waiting for a fact asks its own question, labelled with its item, once per contract field; unverified KET items are listed for lawyer review without a question. `confirmation_needed` in the output lists every item waiting for confirmation, with its status, its question and whether it needs the customer or lawyer review.

Output consistency (Fix D): before release, the output is checked against the intake check's evidence and against itself: contradicted fields keep needs_fact, lawyer review and every clause on the KET item and the decisive check; nothing is compliant on conflicting or negative evidence; quotes inside reasons and questions are in the document; KET statuses, check-kets, follow-up questions, confirmation_needed, the lawyer-review list and the release status agree with the results. Any failure blocks release. `validateOutput(doc, out, kb)` runs the same checks on a stored output.

Rejected quotes (Fix E): a quote the intake check rejected may be invented text. It is kept only in `internal_audit.extraction_log` (`rejected_quote`, with its clause as `rejected_context`). The customer-facing intake log shows the field, the event and the reasons, with `rejected_quote_withheld: true`. Questions about such an item name the item and ask where the contract states it. `customerView(out)` is the output without the internal section; the output check blocks release if a rejected quote appears in it.

Negative and conditional wording (G6, first part): for the rest day, medical benefits and probation, headed and "will not" negative wordings are recognised, and a negative clause found by reading the whole contract counts whatever the model answered. A rest day stated only on a condition ("If a rest day is granted, …") is `possibly_stated`, so the KET rest-day part needs a fact; it is never compliant.

Annual-leave wording that does not establish the entitlement (G5): a carry-forward, encashment or forfeiture clause, or discretionary or not-fixed wording ("at the Company's discretion", "up to 14 days", "to be confirmed"), is `possibly_stated`, so KET item 14 (annual leave) and the annual-leave check need a fact, whatever the model answered. It is never compliant, and no entitlement is assumed.

Common wording (G6, remaining): daily hours as "9am-6pm", "09:00 to 18:00" or "between 9 am and 6 pm"; rest days as "rest days", "off-days" or "days off"; notice "from either side"; salary in "SGD". The negative and conditional rest-day patterns cover the same wordings, an overtime time range is not the daily hours, and a "not stated" answer for these fields is checked against the whole contract (a clause that passes the rules gives needs_fact).

Vague terms (W5, W9, M2): daily hours given as "normal office hours" or "at times to be agreed", or a start date "to be confirmed", are `possibly_stated`, so the KET item needs a fact (with a question and the clause kept), whatever the model answered. They are never compliant and never treated as missing; no hours or date are assumed.

Salary period and allowances (G7): an annual basic salary keeps its period (`{ amount, period: "year" }`), and is never read as monthly. Every fixed allowance is read with its name, amount and stated period; with verified evidence, allowances in separate clauses are listed on KET item 9, each with its own clause, and the output check verifies each against the document.

Fixed deductions (G8): every fixed deduction is read with its description, amount and period and listed on KET item 10 with its exact clause. The deductions check names them, never says no deduction clause was found when one is stated, and leaves whether they may be made to a separate legal assessment (lawyer review).

Values (pay day, days of leave, notice durations, CPF rate, dates) are read from the verified quote by the
field's parser; any value the extractor supplies is discarded (and logged if it contradicts the quote).
`evaluateKets` refuses fields that have not been through this check.

Replay of the saved Qwen3 4B extraction output through this path:
[llm-eval/…-replay.md](demo/llm-eval/qwen3-4b-instruct-2507-q4-K-M-replay.md). No false pass and no
false "missing" in any of the 61 checks for the three documents.

### 5.5 What it cannot guarantee

It guarantees that every item **in the packs** is evaluated. It cannot cover an obligation that is not in
a pack, and it does not make the packs legally correct. The intake check proves that a quote is in the
document and mentions the right subject; it cannot prove that the quote means what the field needs (the
field rules are English-wording checks tuned to the synthetic contracts, D-T12 in [GAPS.md](GAPS.md)). Lawyer review of every pack is required before
launch ([GAPS.md](GAPS.md)).

---

## 6. The four kinds of output, and how they are kept apart

| | Source-checked provision (not legally verified) | Unverified knowledge | Deterministic calculation | LLM-generated explanation |
|---|---|---|---|---|
| What it is | A provision written from an official page; carries four separate levels: source-checked, link-checked, section-cited, lawyer-reviewed (none reviewed) | A claim not confirmed on an official page | Code applying stored rates and rules to facts | Claude's wording of results |
| Example here | "From 1 Jan 2027, total CPF for age above 55 to 60 is 35.5% (employer 16.5%, employee 19%)": CPF Board 2027 table, checked 16 Dec 2026 | "A sign-on bonus is always an Additional Wage" | "December 2026 CPF $4,420: employee $2,340, employer $2,080" with inputs, age band, PR year, table and ceiling | "Because Daniel is in his third year of PR status, full rates apply..." |
| Can it reach the customer? | Yes, with source link, dates and "not lawyer-reviewed" | **No, never as fact** | Yes, with inputs; never when refused | Yes, **only** after validation |
| Where it appears | `applicable_laws`, checklist `basis` / `source` / `checked_on` | `limitations` only | Checklist `detail`, findings | `executive_summary`, explanations |
| Control | Link check (`kb-evidence.mjs --write`), 180-day re-check, lawyer review, `verified: false` | Separate list never given to agents as provisions | Unit tests against CPF Board examples; refusals (3.4) | Validator rules below |

### 6.1 Validator rules for LLM text

| Rule | Example of what it rejects |
|---|---|
| Every point cites a provision id that exists in the engaged packs | A point citing "Employment Act s 38" (not in the pack) |
| Every number must equal a number in the cited provision, a calculation result or a quoted clause | "Employer CPF is 17%" stated as the legal rate (17% is only in the contract) |
| No statement may contradict a rule status | "The KETs are complete" when the KET status is risk |
| No figure from the unverified list | "SHG is $X" |
| No certainty words while not lawyer-reviewed | "legally verified", "confirmed" |

### 6.2 How it looks in the existing answer object

```json
{
  "compliance_checklist": [
    {
      "topic": "Key Employment Terms",
      "detail": "KETs not compliant: item 14 (hospitalisation leave) missing. Rest day (item 6) and sick leave by reference to company policy (item 14) need lawyer review. Fixed deductions (item 10) and medical benefits (item 15): please confirm.",
      "status": "risk",
      "basis": "MOM, Key employment terms (KETs)",
      "source": "https://www.mom.gov.sg/employment-practices/contract-of-service/key-employment-terms",
      "checked_on": "2026-12-16"
    }
  ],
  "legal_findings": [
    {
      "jurisdiction": "Singapore",
      "points": [
        {
          "text": "December 2026 CPF: $4,420 (employee $2,340, employer $2,080) on $13,000 (OW capped at $8,000, plus the $5,000 bonus; 2026 AW ceiling $94,000). From January 2027 the rates for his band rise to 35.5% (employer 16.5%, employee 19%): $2,840 a month on $8,000 OW.",
          "citations": [3, 4, 5]
        }
      ]
    }
  ],
  "limitations": [
    "The Singapore knowledge base is checked against official sources but is not legally verified: no provision has been reviewed by a Singapore lawyer.",
    "16 organisation-wide PDPA obligations apply to the company and could not be assessed from the contract; evidence is requested."
  ]
}
```

(Field names follow the existing `AnswerOutput` and `ComplianceItem` types in `src/gld/model.ts`. Text is
illustrative.)

---

## 7. What the customer sees (no UI change)

| Existing screen / section | Content |
|---|---|
| New matter | Question and contract upload (existing) |
| Follow-up questions | The 30 questions from `needs_fact` items, grouped (KET facts, CPF/payroll set-up, headcount and foreign staff, PDPA evidence) |
| Answer: compliance checklist | Existing labels, no new ones: `compliant` → "Covered"; `risk` → "Needs attention"; `needs_fact` → "Check" with "We need: ..."; `unverified` → "Check" with "Not confirmed: ..."; `not_applicable` → "Covered" with "Not applicable: reason". Severity shown in the detail text |
| Answer: findings | 7 risks and the CPF calculation (December 2026 and January 2027) |
| Attorney recommendation | Recommended: 5 items flagged for Singapore lawyer review, contract amendments, non-compete |
| Confidence | **Low**: knowledge base not lawyer-reviewed, 29 items waiting for facts |

Files changed by this round: prototype scripts (`scripts/sg/`), documents (`docs/`) and the Singapore
knowledge data files (`src/gld/knowledge/sg/*.json`, data only). No application code, route, screen or
component was changed.

---

## 8. Reproduce

```bash
node scripts/sg/demo-pr-hire.mjs                 # deterministic flow -> docs/sg/demo/demo-output.{json,md}
npm run test:sg                                  # 144 prototype tests (node:test; 25 todo); the app's tests: npm test
node scripts/sg/llm-eval/replay.mjs docs/sg/demo/llm-eval/qwen3-4b-instruct-2507-q4-K-M-raw.json   # saved model output through the rules (no model call)
node scripts/sg/kb-evidence.mjs --write          # evidence report + live link check recorded per provision
node scripts/sg/cost-model.mjs                   # estimated costs -> docs/sg/demo/cost-model-output.json
node scripts/sg/measure-tokens.mjs               # exact input-token counts (needs credentials)
node scripts/sg/extract-cpf-tables.mjs <2026.pdf> <2027.pdf>   # rebuild cpf_rate_tables.json from CPF Board PDFs
```
