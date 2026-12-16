# Replay of saved model output through the deterministic rules

Source: `qwen3-4b-instruct-2507-q4-K-M-raw.json` (test A extraction output, saved during the local run). No model was called for this replay.
Path replayed: model extraction ({found, quote} per field) → intake check (verifyExtraction) → existing rules → statuses.
Reference: the same rules on the prototype's rule-based extractor. Synthetic data only. Not production; no lawyer review.
The evaluation asked the model for 26 of the 34 fields; the other 7 (employee_title, payslip, sign_on_bonus, employee_cpf_deducted, retention_clause, any_purpose, letter_date) are filled from the rule-based extractor in both columns, so only the model's own answers differ.

## Before (commit 26a6780 rules, no intake check)

| Document | KET result: reference / model path | KET items agreeing | False passes (model path compliant, reference not) | False "missing" (model path risk, reference not) | Release | Notes |
|---|---|---|---|---|---|---|
| sample | risk / risk | 17/18 | none | item 6 | pipeline crashed | pipeline crashed (TypeError: Cannot read properties of undefined (reading 'employee')); KET evaluator run alone; KET evidence includes 1 quote(s) not in the document: "Harbourline Analytics P- Ltd. (fictional), Singapore" |
| complete | compliant / risk | 17/18 | none | item 6 | pipeline crashed | pipeline crashed (TypeError: Cannot read properties of undefined (reading 'employee')); KET evaluator run alone; KET evidence includes 1 quote(s) not in the document: "Harbourline Analytics Pte. Ltd. (fictioning)" |
| no_start | risk / risk | 17/18 | none | item 6 | pipeline crashed | pipeline crashed (TypeError: Cannot read properties of undefined (reading 'employee')); KET evaluator run alone |

## After (intake check + rules)

| Document | KET result: reference / model path | KET items agreeing | False passes (model path compliant, reference not) | False "missing" (model path risk, reference not) | Release | Notes |
|---|---|---|---|---|---|---|
| sample | risk / risk | 17/18 | none | none | released_pending_facts |  |
| complete | compliant / needs_fact | 16/18 | none | none | released_pending_facts |  |
| no_start | risk / risk | 17/18 | none | none | released_pending_facts |  |

## After: item-level differences from the reference

**sample**: KET items 1 compliant → needs_fact.
Other checks: identical. False passes among all checks: none.
Intake log: employer_name rejected (not found word for word in the document); daily_hours possibly_stated; outpatient_sick_leave possibly_stated.

**complete**: KET items 1 compliant → needs_fact; 6 compliant → needs_fact (daily working hours: needs_fact, number of working days per week: compliant, rest day: compliant).
Other checks: `employment_terms/check-kets` compliant → needs_fact. False passes among all checks: none.
Intake log: employer_name rejected (not found word for word in the document); daily_hours possibly_stated.

**no_start**: KET items 6 compliant → needs_fact (daily working hours: needs_fact, number of working days per week: compliant, rest day: compliant).
Other checks: `employment_terms/check-probation-notice` risk → needs_fact. False passes among all checks: none.
Intake log: daily_hours possibly_stated.

