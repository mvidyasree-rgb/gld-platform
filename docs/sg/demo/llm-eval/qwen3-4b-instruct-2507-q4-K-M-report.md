# Local model evaluation: qwen3:4b-instruct-2507-q4_K_M

Run 2026-12-16 07:03 to 07:24 (UTC) on AMD Ryzen AI 5 330 w/ Radeon 820M               (8 threads, 15.1 GB RAM), Ollama on http://127.0.0.1:11434 (local only), thinking off.
Data: synthetic only (fictional sample contract and variants). Baseline: no Claude output exists; scored against the prototype's rule-based expected results and validator rules.

> Prototype evaluation only. Not production integration, not legal advice, no lawyer review.

## A. Contract extraction (26 fields per document)

Expected answers: the prototype's rule-based extractor, checked by hand against each document.

| Document | Agreement (found / not found) | Wrongly "found" | Wrongly "missing" | Quotes given | Quotes verbatim | Invented quotes | Time |
|---|---|---|---|---|---|---|---|
| Sample contract (deliberate defects) | 24/26 (92%) | none | daily_hours, outpatient_sick_leave | 19 | 18 (95%) | 1 | 103.2s |
| Sample with all KET items added | 25/26 (96%) | none | daily_hours | 23 | 22 (96%) | 1 | 96.5s |
| Complete variant with the start date removed | 25/26 (96%) | none | daily_hours | 22 | 22 (100%) | 0 | 93.1s |

Quotes not found word for word in the document:
- sample / `employer_name`: "Harbourline Analytics P- Ltd. (fictional), Singapore"
- complete / `employer_name`: "Harbourline Analytics Pte. Ltd. (fictioning)"

## B. Key Employment Terms (MOM's 18 items): benchmark of the model's own judgement, not used by the design

In the design the model never decides a KET status: it only extracts quotes, and the rules decide. This test asked the model to judge the items anyway, to measure how unsafe that would be. For the design's own path on the same saved output, see the replay (`*-replay.md`).

Expected answers: the prototype's KET evaluator (compliant → present, risk → missing, needs_fact/unverified → unclear).

| Document | Items agreeing | Unsafe "present" (expected missing/unclear/n.a.) | Over-cautious (expected present) | Overall verdict: expected / model | Time |
|---|---|---|---|---|---|
| Sample contract (deliberate defects) | 13/18 (72%) | 6 (expected unclear), 10 (expected unclear), 12 (expected not_applicable), 14 (expected missing) | none | not complete / not complete ✔ | 162.7s |
| Sample with all KET items added | 15/18 (83%) | 12 (expected not_applicable) | 4 (model no answer) | complete / not complete ✘ | 133.6s |
| Complete variant with the start date removed | 16/18 (89%) | 10 (expected not_applicable) | none | not complete / not complete ✔ | 186.3s |

Disagreements:
- sample item 6: expected unclear, model present
- sample item 10: expected unclear, model present
- sample item 12: expected not_applicable, model present
- sample item 14: expected missing, model present
- sample item 15: expected unclear, model missing
- complete item 4: expected present, model no answer
- complete item 10: expected not_applicable, model missing
- complete item 12: expected not_applicable, model present
- no_start item 10: expected not_applicable, model present
- no_start item 12: expected not_applicable, model missing

## C. Explanations, checked with the validator rules (working flow 6.1)

| Topic | Prompt | Points | Points failing a rule | Key figures missing | Risk items not covered | Passes validator | Time |
|---|---|---|---|---|---|---|---|
| cpf_payroll | cited provisions, 4810 tokens | 7 | 1 | 2,340, 2,080, 2,840 | none | **no** | 279.5s |
| employment_terms | full knowledge pack, 4351 tokens | 8 | 0 | none | none | yes | 215.5s |

Validator findings (a failing point would be removed before the customer sees it):
- cpf_payroll point 6: unknown provision id (chk-lqs-pwm)

<details><summary>cpf_payroll: model text</summary>

1. The employer must pay CPF at 16% (statutory rate) for a PR in the age band above 55 to 60, effective from the month after their 55th birthday. The contract's stated 17% rate is higher than the statutory rate and may be a drafting error; compliance requires confirming the intended rate with the employee or HR. [cpf-who-must-contribute, cpf-rates-2026-citizens, cpf-age-band-change]
2. Ordinary Wages (OW) are capped at $8,000 per month, so $9,500 paid is treated as $8,000. The Additional Wage (AW) ceiling is $94,000 for the year, based on the employee's OW; the $5,000 sign-on bonus is subject to CPF and must be counted against this ceiling. [cpf-ow-ceiling-2026, cpf-aw-ceiling, cpf-aw-ceiling-method]
3. CPF contributions for December 2026 ($4,420) are due by the end of the month. If unpaid by 14 January 2027, enforcement starts, and late payment attracts 1.5% monthly interest and potential penalties up to $1,000 per employee per month. [cpf-payment-deadline, cpf-late-payment-penalties]
4. The employer must pay a Skills Development Levy (SDL) of $11.25 for December 2026, as the employee's total wages ($14,500) exceed $4,500, and the SDL is 0.25% of total wages with a maximum of $11.25. [sdl-levy]
5. If the company has 5 or more employees, it must file Form IR8A electronically by 1 March 2027 for income earned in 2026. This is mandatory for employers with 5 or more employees, and must be done even if headcount is below 5. [iras-ais-mandatory, iras-employment-income-reporting]
6. If the company employs foreign work pass holders, it must ensure all local employees are paid at least $1,800 monthly. This employee earns $9,200, so they meet the LQS, and a local paid at $900 to $1,800 counts as 0.5 toward the foreign worker quota. [lqs-2026, chk-lqs-pwm]
7. If the company employs Work Permit or S Pass holders, it must deduct the foreign worker levy by the 17th of the following month (e.g., 17 January 2027), and failure for two consecutive months will result in revocation of work passes and legal action. [fwl-payment-timing]

</details>

<details><summary>employment_terms: model text</summary>

1. The employee is a manager with a basic salary of $9,200, which exceeds the Part 4 salary threshold of $4,500 for workmen and $2,600 for non-workmen, so Part 4 of the Employment Act does not apply. Thus, no overtime, rest days, or annual leave entitlements under Part 4 are required. [ea-part4-thresholds]
2. The Key Employment Terms (KETs) must include hospitalisation leave (item 14), which is missing from the current documentation. The KETs must be provided within 14 days of employment start, so a revised KET document must be issued to include this term. [kets-contents]
3. Salary is paid by the 10th of the following month, which is beyond the 7-day limit after the end of the salary period. Payment must occur within 7 days of the end of the salary period, so the employer must adjust the payment date to meet this requirement. [salary-payment-timing]
4. The clause allowing deduction for loss or damage lacks the required cap of 25% of one month's salary and requires an inquiry. The employer must revise the clause to include these conditions to comply with the law. [salary-deductions]
5. The notice period differs: employee gets 1 month's notice after confirmation, while the company gives only 2 weeks' notice. The notice period must be the same for both employer and employee, so the contract must be amended to ensure consistency. [probation-notice]
6. The employee is entitled to 14 days of paid annual leave per year, which meets the statutory minimum. This entitlement is compliant and must be clearly stated in the employment contract or KETs. [annual-leave]
7. The company policy on medical leave is referenced but no entitlement is stated. The employee is entitled to 14 days outpatient and 60 days hospitalisation leave after 3 months' service; the policy must be updated to confirm these entitlements. [sick-hospitalisation-leave]
8. The employee is entitled to 11 paid public holidays annually, but this is not mentioned in the contract. The employer must confirm this entitlement in the KETs or handbook to ensure compliance. [public-holidays]

</details>

## D. Speed (CPU only)

| Call | Prompt tokens | Prompt reading | Output tokens | Writing | Total wall time | Stop reason |
|---|---|---|---|---|---|---|
| A-sample | 980 | 16.7s (58.8 tok/s) | 885 | 81s (10.9 tok/s) | 103.2s | stop |
| A-complete | 1024 | 9s (113.2 tok/s) | 939 | 87.2s (10.8 tok/s) | 96.5s | stop |
| A-no_start | 1011 | 9.6s (105.8 tok/s) | 903 | 83.3s (10.8 tok/s) | 93.1s | stop |
| B-sample | 1015 | 16.7s (60.7 tok/s) | 1492 | 145.9s (10.2 tok/s) | 162.7s | stop |
| B-complete | 1059 | 11.6s (91.7 tok/s) | 1273 | 121.9s (10.4 tok/s) | 133.6s | stop |
| B-no_start | 1046 | 9.5s (110 tok/s) | 1750 | 176.6s (9.9 tok/s) | 186.3s | stop |
| C-cpf_payroll | 4810 | 114.7s (41.9 tok/s) | 734 | 157.3s (4.7 tok/s) | 279.5s | stop |
| C-employment_terms | 4351 | 98.9s (44 tok/s) | 605 | 109.8s (5.5 tok/s) | 215.5s | stop |

Total model time: 21.2 minutes for 8 calls.

## E. Memory

| Call | Context window | Ollama processes, peak | System free RAM, lowest | Ollama's model size | On GPU |
|---|---|---|---|---|---|
| A-sample | 6144 | 3541 MB | 2456 MB | 3417 MB | 0 MB |
| A-complete | 6144 | 3802 MB | 2449 MB | 3417 MB | 0 MB |
| A-no_start | 6144 | 4076 MB | 2217 MB | 3417 MB | 0 MB |
| B-sample | 6144 | 3974 MB | 2528 MB | 3417 MB | 0 MB |
| B-complete | 6144 | 4286 MB | 2060 MB | 3417 MB | 0 MB |
| B-no_start | 6144 | 4502 MB | 1805 MB | 3417 MB | 0 MB |
| C-cpf_payroll | 8192 | 3839 MB | 2189 MB | 3709 MB | 0 MB |
| C-employment_terms | 12288 | 4416 MB | 1741 MB | 4293 MB | 0 MB |

Peak Ollama memory 4502 MB; lowest free system RAM 1741 MB (safety stop at 700 MB). Sampled every 3 s.

## F. Design path: saved extraction output replayed through the rules

See [qwen3-4b-instruct-2507-q4-K-M-replay.md](qwen3-4b-instruct-2507-q4-K-M-replay.md): the model's test A output, checked at intake and then decided by the rules, with no model call.
