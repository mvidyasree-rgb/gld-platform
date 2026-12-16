# Working-flow specification: a Singapore employer hires a Singapore PR

Status: specification for stakeholder review. No production code has been changed.
Date: 16 December 2026. Companion to [SG_LEGAL_AI_DESIGN.md](../SG_LEGAL_AI_DESIGN.md) and
[KB_EVIDENCE.md](KB_EVIDENCE.md).

**What is real and what is specified.** The deterministic part of this flow (routing rules,
calculations, checklist evaluation, coverage proof) has been **run** as a prototype on the real
knowledge packs: `node scripts/sg/demo-pr-hire.mjs`, full output in
[demo/demo-output.json](demo/demo-output.json). The prototype is a script outside the app, not
production code. The LLM steps (classification, clause extraction, explanations) are **specified, not
run**: no Claude credentials are configured in this environment, so no AI text in this document is
presented as model output. Where the prototype stands in for an LLM step (clause extraction), it says so.

All parties are fictional. All legal figures come from the knowledge packs, which are source-checked but
**not yet lawyer-reviewed**.

---

## 1. The scenario

**Customer question (typed into the existing "new matter" screen):**

> We are a Singapore company hiring Daniel Koh as Senior Operations Manager from 1 December 2026. He is a
> Singapore PR since June 2019, born 14 March 1969. Basic salary S$9,200 a month plus a fixed S$300
> transport allowance, and a one-off S$5,000 sign-on bonus paid with his December salary. The offer
> letter is attached. What do we have to do, how much CPF do we pay, and is the contract compliant?

**Uploaded document:** [demo/sample-employment-contract.txt](demo/sample-employment-contract.txt), a
one-page letter of employment written for this demo with deliberate defects (late salary date, uncapped
deductions, unequal notice, NRIC and data-retention clause, worldwide 24-month non-compete, an employer
CPF rate that is wrong for the employee's age).

**Facts used** (from the question; the three marked "missing" become follow-up questions):

| Fact | Value | Why it matters |
|---|---|---|
| Residency | Singapore PR | CPF applies to Citizens and PRs only |
| PR since | 1 Jun 2019 (7 full years at Dec 2026) | 1st and 2nd year PRs pay graduated rates |
| Date of birth | 14 Mar 1969 (age 57 at 31 Dec 2026) | CPF rate depends on age band |
| Role | Senior Operations Manager, non-manual | Part 4 of the Employment Act; WICA insurance |
| Pay | Basic $9,200; fixed allowance $300; sign-on bonus $5,000 (December) | CPF wage ceilings, SDL |
| Start date | 1 Dec 2026 | KETs deadline, first CPF due date |
| Company headcount | **missing** | AIS e-filing is mandatory at 5 or more employees |
| Employs foreign work pass holders? | **missing** | Local Qualifying Salary, foreign worker levy |
| Self-Help Group fund (by race or religion on NRIC) | **missing** | CDAC / ECF / MBMF / SINDA deduction |

---

## 2. Flow, step by step

Each step names who does the work: **Rules** (deterministic code), **LLM** (Claude), or **KB** (the
knowledge packs). Every step writes to the existing run log.

| # | Step | Who | Input | Output in this scenario |
|---|---|---|---|---|
| 1 | Scope gate | Rules + LLM | Question, country | Singapore, employment: in scope |
| 2 | Routing | Rules first, LLM may add | Facts, document type | Primary: employment terms. Secondary: CPF and payroll (rule: PR employee), PDPA (rule: contract has a personal-data clause), termination (rule: contract has notice and non-compete clauses). **Not engaged:** work passes (rule: employee is a PR) |
| 3 | Facts and follow-up questions | Rules (`requiredFacts`) | Facts above | Three questions asked through the existing follow-up screen (headcount, foreign pass holders, Self-Help Group fund) |
| 4 | Document reading | LLM (stand-in: patterns in the prototype) | Contract text | One value per checklist item, each with a **verbatim quote** that must be found in the document, or "not found" |
| 5 | Calculations | Rules | Facts + KB figures | CPF, SDL, Part 4 coverage, WICA, KETs deadline, statutory leave (section 3) |
| 6 | Checklist evaluation | Rules | Facts + extracted values + calculations | A disposition for all 60 checklist items of the 4 engaged packs (section 4) |
| 7 | Coverage assertion | Rules | Registry vs dispositions | 60 of 60 disposed; 0 missing (section 5) |
| 8 | Explanations | LLM | Only: verified provisions of the engaged packs, rule results, quoted clauses | Plain-English explanation per agent, each point citing provision ids |
| 9 | Validation | Rules | LLM text | Citations exist, figures match, no status contradicted (section 6) |
| 10 | Composition | Rules | All of the above | The existing `AnswerOutput`, rendered by the existing UI (section 7) |

Gap found while writing this flow: the packs have **no provision stating that Singapore PRs do not need
a work pass**. The routing rule in step 2 is therefore an internal rule, not a cited one; a MOM-sourced
provision is listed as a gap in the evidence report.

---

## 3. Calculations (deterministic; no LLM)

### 3.1 CPF for December 2026

| Step | Rule (provision id) | Working | Result |
|---|---|---|---|
| Eligible? | PR employee earning more than $50 a month (`cpf-who-must-contribute`) | PR, $14,500 total wages | Yes |
| Rate path | Graduated rates only in 1st and 2nd year of PR (`cpf-pr-graduated-rates`) | 7 full years | Full rates |
| Age band | Age at month end (`cpf-rates-2026-citizens`) | Born 14 Mar 1969, 31 Dec 2026 | 57: band "above 55 to 60" |
| Rates | 2026 table, wages above $750 (`cpf-rates-2026-citizens`) | | Total 34%, employee 18%, employer 16% |
| Ordinary Wages (OW) | Wages for the month payable by the 14th of the next month (`cpf-ow-aw-definitions`) | $9,200 + $300 | $9,500 |
| OW ceiling | $8,000 a month in 2026 (`cpf-ow-ceiling-2026`) | min(9,500, 8,000) | **$8,000** |
| Additional Wages (AW) | All other wages (`cpf-ow-aw-definitions`) | Sign-on bonus | $5,000 |
| AW ceiling | $102,000 minus OW subject to CPF in the year (`cpf-aw-ceiling`) | 102,000 − 8,000 (one month with this employer) | $94,000, so **$5,000** counts |
| Wages subject to CPF | | 8,000 + 5,000 | $13,000 |
| Total contribution | 34%, rounded to the nearest dollar (`cpf-rounding`) | 13,000 × 34% = 4,420.00 | **$4,420** |
| Employee share | 18%, rounded down to the dollar (`cpf-rounding`) | 13,000 × 18% = 2,340.00 | **$2,340** (deducted from pay) |
| Employer share | Total minus employee share (`cpf-rounding`) | 4,420 − 2,340 | **$2,080** (paid on top of pay) |

Two points in this table are **rule applications to be confirmed in lawyer review**, not quoted rules:
that the fixed transport allowance is Ordinary Wages and that a sign-on bonus is an Additional Wage.
Both follow from the stored definitions, but neither example appears verbatim in the pack.

### 3.2 Other figures

| Item | Rule (provision id) | Result |
|---|---|---|
| Skills Development Levy | 0.25% of total wages, min $2, max $11.25 (`sdl-levy`) | $14,500 × 0.25% = $36.25, capped: **$11.25** |
| Employment Act, Part 4 | Non-workman above $2,600 basic, or manager: not covered (`ea-part4-thresholds`) | **Not covered** by Part 4 (hours, overtime and rest-day rules do not apply) |
| WICA insurance | Compulsory for manual workers and non-manual staff earning $2,600 or less (`wica-compulsory-insurance`) | **Not compulsory** |
| KETs | In writing within 14 days of start (`kets-in-writing`) | Due by 15 Dec 2026; letter dated 20 Nov 2026: **on time** |
| Annual leave | 7 days in year 1 (`annual-leave`) | Contract gives 14: **above minimum** |
| CPF payment | Due end of month; enforcement after the 14th of the next month (`cpf-payment-deadline`) | December CPF, SDL and SHG funds by **14 Jan 2027** |
| IR8A | By 1 March of the following year (`iras-employment-income-reporting`) | 2026 income by **1 Mar 2027** |

### 3.3 Cases where the calculator refuses (on purpose)

| Variant | Result | Why |
|---|---|---|
| Same employee, aged 40 | Total $4,810 (employee $2,600, employer $2,210) | 37% / 20% band, all from the pack |
| PR in 2nd year, aged 57 | **Not calculated** | Graduated PR rates above age 55 are not in the verified pack. The answer says so and points to CPF Board's table |
| January 2027 payroll | **Not calculated** | Rate tables are stored per calendar year. A 2027 change for age above 55 to 60 was seen only in search summaries and is held back as unverified |
| Birthday within a month of a band boundary | Asks for confirmation | The pack does not state from which month a new age-band rate applies |

The refusals are deliberate: a wrong CPF figure is worse than an honest "not calculated".

---

## 4. Document analysis and compliance checks (result of the prototype run)

Disposition of every checklist item of the four engaged packs. "Quote" is the text the check relied on,
taken from the contract.

### Findings that need action

| Item | Status | Finding | Quote | Provisions |
|---|---|---|---|---|
| Salary payment timing | **Risk** | Salary paid by the 10th of the next month; the limit is 7 days after the salary period. No payslip clause | "Salary will be paid by the 10th of the following month." | `salary-payment-timing`, `itemised-payslips` |
| Deductions | **Risk** | Deduction for loss or damage needs an inquiry first and is capped at 25% of one month's salary; the clause has neither | "The Company may deduct from your salary any loss or damage to Company property caused by you." | `salary-deductions` |
| Probation and notice | **Risk** | After confirmation, employee gives 1 month and the Company 2 weeks; notice must be the same for both | "After confirmation, you may resign by giving one (1) month's written notice, and the Company may terminate your employment by giving two (2) weeks' notice..." | `probation-notice`, `notice-contractual` |
| Notice period (termination agent) | **Risk** | Same finding, reported once in the answer (the composer merges duplicates) | as above | `notice-contractual` |
| Data retention | **Risk** | "Indefinitely" conflicts with the duty to stop retaining data when no longer needed | "...retaining it, together with your other personal data, indefinitely and for any purpose." | `retention-limitation-obligation` |
| Purpose notification | **Risk** | "For any purpose" does not notify purposes; purposes beyond managing employment need consent | "for any purpose" | `employee-personal-data`, `notification-obligation` |
| Non-compete | **Risk**, lawyer advised | 24 months, worldwide: must be reasonable in scope, area and duration; tripartite guidance not issued as at Jan 2025 (later status unverified) | "For 24 months after your employment ends, you shall not work for or provide services to any business that competes with the Company anywhere in the world." | `restrictive-covenants-status` |
| Employer CPF rate | **Check** | Contract says 17% (the rate for age 55 and below); for age 57 the employer rate is 16% and the employee rate 18%. Intended promise or drafting error? | "The Company will contribute employer CPF at 17% of your wages..." | `cpf-rates-2026-citizens`, `cpf-rates-2026-senior-increase` |
| NRIC copy | **Check** | Allowed only if required by law or for high-fidelity identity verification; no reason given | "You consent to the Company collecting a copy of your NRIC..." | `nric-advisory-guidelines` |
| KETs content | **Check** | On time, but rest days, fixed deductions, medical benefits and public holidays not stated | whole letter | `kets-in-writing`, `kets-contents` |
| Sick leave | **Check** | "Company policy" with no figure; confirm 14 days outpatient / 60 days hospitalisation | "Medical leave is granted in accordance with the Company's policy." | `sick-hospitalisation-leave` |
| Public holidays | **Check** | Not mentioned; 11 paid public holidays a year | none | `public-holidays` |
| Parental leave | **Check** | Confirm handbook reflects current maternity, paternity, shared parental and childcare leave | none | `paternity-leave`, `shared-parental-leave`, `childcare-leave` |
| Flexible-work requests | **Check** | Not assessable from a contract; confirm a written process (decision within 2 months) | none | `tg-fwar` |
| Fair employment | **Check** (recommended) | Confirm the job ad and hiring followed the guidelines | none | `tgfep` |

### Obligations that apply (no defect, action required)

| Item | Status | What to do | Provisions |
|---|---|---|---|
| CPF eligibility | Required | Pay CPF at full rates (PR, 7th year) | `cpf-who-must-contribute`, `cpf-pr-graduated-rates` |
| OW and AW ceilings | Required | CPF on OW capped at $8,000; bonus $5,000 within AW ceiling | `cpf-ow-ceiling-2026`, `cpf-aw-ceiling`, `cpf-ow-aw-definitions` |
| CPF deadline | Required | December CPF, SDL, SHG by 14 Jan 2027 | `cpf-payment-deadline`, `cpf-late-payment-penalties` |
| Employee share only deducted | Required | Deduct $2,340; never deduct the employer's $2,080 | `cpf-rates-2026-citizens`, `cpf-rounding` |
| SDL | Required | $11.25 for December | `sdl-levy` |

### Waiting for facts (shown as follow-up questions)

| Item | Missing fact |
|---|---|
| IR8A / AIS | Headcount (AIS e-filing mandatory at 5 or more employees). IR8A by 1 Mar 2027 applies either way |
| Local Qualifying Salary / PWM | Whether the company employs foreign work pass holders |
| Foreign worker levy (recommended) | Whether the company employs Work Permit or S Pass holders |
| Self-Help Group fund (recommended) | Which fund applies from the employee's NRIC race or religion |

### Satisfied, or not applicable (each with its reason)

| Item | Status | Reason |
|---|---|---|
| Employment Act / Part 4 status | OK | Covered by the Act; not by Part 4 (manager, $9,200 basic) |
| Annual leave | OK | 14 days, above the 7-day minimum |
| Hours and overtime; rest day | N/A | Part 4 does not apply to this employee |
| Worker classification | N/A | Employee under a contract of service |
| PR graduated rates | N/A | PR for more than 2 years |
| IR21 | N/A now | Recorded as a future obligation when he leaves (file at least one month before) |
| WICA | N/A | Non-manual, earns more than $2,600 |

### Not triggered by this matter (28 items)

15 PDPA items are organisation-wide (privacy policy, DPO contact, breach plan, DNC, transfers, and so on).
13 termination items concern ending employment (misconduct inquiry, retrenchment, final pay, and so on).
Each is recorded with its reason in the audit record and offered as a separate review. They are not
silently skipped: they appear in the run log and in one line of the answer's limitations.

**Totals: 60 items: 2 ok, 8 check, 7 risk, 5 required, 4 needs-fact, 6 n/a, 28 not triggered.**

---

## 5. How mandatory requirements are prevented from being missed

### 5.1 The mechanism

```
engaged packs (rules decide; LLM may add, never remove)
   -> registry = every checklist item of every engaged pack        (60 here; 50 required)
   -> for each item: applicability rule over facts                 -> n/a or not-triggered, with reason
                     value from document (quote must match text)   -> or "not found"
                     status rule                                   -> ok / required / check / risk / needs-fact
   -> coverage assertion: registry minus dispositions = empty?
         yes -> release
         no  -> do not release as complete: confidence low, attorney recommended,
                gap logged and listed in limitations
   -> customer checklist built from dispositions (not from LLM text)
```

| Safeguard | What it prevents |
|---|---|
| Rules engage agents; the LLM can only add | A misclassification dropping a whole topic (for example CPF for a PR) |
| Registry = all items of engaged packs | An item never being looked at |
| Closed set of statuses, each needing a reason | Vague "probably fine" results |
| Rules set status; the LLM only extracts quoted values | An LLM deciding something is compliant |
| Quote must be found verbatim in the document (after whitespace normalisation) | Invented contract terms |
| **Fail closed**: an unreadable value can never yield "ok" | Silent passes |
| Coverage assertion before release | A partial analysis looking complete |
| Checklist built from dispositions; validator rejects LLM text that contradicts one | An LLM omitting or softening an item |
| Every disposition written to the run log | Unauditable answers |

### 5.2 A real example of why "fail closed" is needed

On its first run the prototype **missed** the late-salary defect. The contract breaks "paid by the 10th
of the following month" across two lines, so the pay-date pattern found nothing, and the check, written
as "flag if the pay day is later than 7", treated "nothing" as "not later than 7" and reported **ok**.
Two fixes were made and are part of the specification:

1. Document text is whitespace-normalised before extraction (the clause is now found: **risk**).
2. Every check fails closed: when a value cannot be read, the status is "check" with a question,
   never "ok". A unit test for every checklist item will feed it a document with the clause removed and
   assert that the result is not "ok".

### 5.3 Tests that enforce it (phase 2)

| Test | Assertion |
|---|---|
| Registry completeness | Every checklist item in every pack has an evaluator; adding an item without one fails CI |
| Fail-closed | For every item, missing input never yields "ok" |
| Golden scenarios | The PR-hire contract produces exactly the dispositions in section 4 |
| Mutation tests | Fix one defect in the contract and only that item changes; add a defect and it is flagged |
| Routing floor | A PR or Citizen employee always engages CPF, whatever the LLM classifier says |
| Coverage assertion | A forced missing disposition blocks release and sets confidence low |

### 5.4 What it cannot guarantee

It guarantees that every item **in the packs** is evaluated. It cannot cover an obligation that is not
in a pack. Three controls address that: the scope gate (questions outside the five topics are answered
as not covered), the gap list in the evidence report, and lawyer review of each pack before launch.

---

## 6. The four kinds of output, and how they are kept apart

| | Verified legal source | Unverified knowledge | Deterministic calculation | LLM-generated explanation |
|---|---|---|---|---|
| What it is | A provision in a knowledge pack, written from an official page, with URL and verified-on date | A claim the researchers saw but could not confirm on an official page | Code applying pack figures to facts | Claude's wording of results for the customer |
| Example here | "Total CPF for age above 55 to 60 is 34% (employer 16%, employee 18%) from 1 Jan 2026": CPF Board rate table, checked 15 Dec 2026 | "CPF rates for age above 55 to 60 rise again from 1 Jan 2027" | "December CPF $4,420: employee $2,340, employer $2,080" with every input and provision id | "Because Daniel is 57 and has been a PR for over two years, the full CPF rates for his age band apply..." |
| Can it reach the customer? | Yes, with its source link and date | **No, never as a fact.** At most: "a reported 2027 change is not confirmed and was not used" | Yes, with inputs shown | Yes, **only** after validation |
| Where it appears (existing fields) | `applicable_laws`, checklist `basis` / `source` / `checked_on` | `limitations` (only when relevant) | Finding or checklist `detail` | `executive_summary`, explanation text |
| Main risk | Pack out of date or wrong | Being presented as fact | Wrong input facts | Invented law, wrong figure, overstated certainty |
| Control | 180-day re-check, link check, lawyer review, `verified: false` until reviewed | Kept in a separate list the agents never receive as provisions | Inputs shown; unit tests against CPF Board examples; refusals (section 3.3) | Validator rules below |

### 6.1 Validator rules for LLM text

The LLM receives only: verified provisions of the engaged packs, the calculation results, the
dispositions and the quoted clauses. Its output is JSON with each point citing provision ids. Then:

| Rule | Example of what it rejects |
|---|---|
| Every point cites at least one provision id that exists in the engaged packs | A point citing "Employment Act s 38" (not in the pack) |
| Every number (%, $, days, weeks, dates) must equal a number in the cited provision, a calculation result or a quoted clause | "Employer CPF is 17%" presented as the legal rate (17% exists only as a quoted clause, so it may appear only attributed to the contract) |
| No statement may contradict a disposition | "The notice clause is fine" when the disposition is risk |
| No figure from the unverified list | "From January the rate rises to 35.5%" |
| Certainty words limited while packs are not lawyer-reviewed | "This is legally confirmed" |

A point that fails is removed and listed under limitations ("one AI-written point was removed because it
could not be matched to a source"). If the executive summary fails, it is regenerated once; if it fails
again, the answer is shown without an AI summary and says so. It is never silently replaced with
hardcoded text, and the failure is recorded in the run log.

### 6.2 How the four kinds look in the existing answer object

```json
{
  "compliance_checklist": [
    {
      "topic": "CPF contribution rate",
      "detail": "Contract states employer CPF of 17%, the 2026 rate for age 55 and below. For age 57 the employer rate is 16% and the employee rate 18%. Confirm whether 17% is intended.",
      "status": "check",
      "basis": "CPF Board, CPF Contribution Rate Table from 1 January 2026, Table 1",
      "source": "https://www.cpf.gov.sg/content/dam/web/employer/employer-obligations/documents/CPFcontributionratesfrom1Jan2026.pdf",
      "checked_on": "2026-12-15"
    }
  ],
  "applicable_laws": [
    { "n": 3, "citation": "CPF Contribution Rate Table from 1 January 2026, Table 1", "title": "CPF contribution rates (Citizens and 3rd-year+ PRs)", "jurisdiction": "Singapore", "source_type": "official guidance", "status": "in force", "effective_from": "2026-01-01", "last_verified_on": "2026-12-15", "url": "https://www.cpf.gov.sg/content/dam/web/employer/employer-obligations/documents/CPFcontributionratesfrom1Jan2026.pdf" }
  ],
  "legal_findings": [
    {
      "jurisdiction": "Singapore",
      "points": [
        {
          "text": "December 2026 CPF: $4,420 in total. Deduct $2,340 from Daniel's pay; the company pays $2,080 on top. Calculated by rules: wages subject to CPF $13,000 (OW capped at $8,000, plus $5,000 bonus), age band above 55 to 60, 34% / 18%.",
          "citations": [3, 4, 5, 6]
        }
      ]
    }
  ],
  "limitations": [
    "The Singapore knowledge base is checked against official sources but has not yet been reviewed by a Singapore lawyer.",
    "28 organisation-wide PDPA and termination checks were not triggered by this hiring question.",
    "The executive summary was written by AI from the sources listed; figures in it were checked against the calculation."
  ]
}
```

(Field names follow the existing `AnswerOutput`, `ComplianceItem` and `ResearchFinding` types in
`src/gld/model.ts`. Citation numbers point at `applicable_laws[].n`; the composer maps each provision id
to one numbered law entry, so the existing numbered-citation display works unchanged. The text is
illustrative.)

---

## 7. What the customer sees (no UI change)

The approved screens are used as they are:

| Existing screen / section | Content in this scenario |
|---|---|
| New matter | Question typed, contract uploaded (existing upload and text extraction) |
| Follow-up questions | Headcount; foreign pass holders; Self-Help Group fund |
| Answer: executive summary | AI-written, validated (section 6.1) |
| Answer: applicable laws | Employment Act 1968, CPF Board rate table 2026, PDPA 2012 and PDPC guidelines, Skills Development Levy (CPF Board), each with link and checked-on date |
| Answer: findings and risk | 7 risks and the CPF calculation; overall risk: medium to high (unequal notice, salary timing, non-compete, data clauses) |
| Answer: compliance checklist | Existing labels: risk -> "Needs attention", check and needs-fact -> "Check", required -> "Required", ok -> "Covered". N/A items are shown as "Covered" with "Not applicable: reason" in the detail, so no new label is needed |
| Answer: next steps | Amend pay date (first salary due by 7 Jan 2027), deductions, notice and data clauses; review non-compete; pay December CPF $4,420 and SDL $11.25 by 14 Jan 2027; IR8A by 1 Mar 2027; answer the three follow-up questions |
| Attorney recommendation | Recommended: several contract amendments, and a worldwide non-compete whose enforceability is decided by the courts (the termination pack escalates any enforcement or challenge of such a covenant) |
| Confidence | Medium: packs not lawyer-reviewed, three facts missing |

Files changed by this review round: documents and prototype scripts only (`docs/`, `scripts/sg/`).
Nothing under `src/` was modified, so the approved UI and its behaviour are unchanged.

---

## 8. Reproduce

```bash
node scripts/sg/demo-pr-hire.mjs    # runs the deterministic flow, writes docs/sg/demo/demo-output.json
node scripts/sg/kb-evidence.mjs     # regenerates docs/sg/KB_EVIDENCE.md (re-checks every source URL)
node scripts/sg/cost-model.mjs      # recomputes token sizes and costs, writes docs/sg/demo/cost-model-output.json
```
