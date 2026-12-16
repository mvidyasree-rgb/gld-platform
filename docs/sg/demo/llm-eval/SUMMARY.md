# Local open-source model evaluation: summary and manual review

Date: 16 December 2026. Prototype evaluation only: **not production integration**, not legal advice, no lawyer
review. Synthetic data only (the fictional Harbourline Analytics / Daniel Koh contract and two variants).
No AWS resource or production GLD code was changed.

- Generated report (all scores, timings, memory): [qwen3-4b-instruct-2507-q4-K-M-report.md](qwen3-4b-instruct-2507-q4-K-M-report.md)
- Raw results (every prompt answer, per-call timings, memory samples every 3 s): [qwen3-4b-instruct-2507-q4-K-M-raw.json](qwen3-4b-instruct-2507-q4-K-M-raw.json)
- Scripts: `scripts/sg/llm-eval/run-eval.mjs` (runs the tests against Ollama on 127.0.0.1), `scripts/sg/llm-eval/report.mjs` (builds the report), `scripts/sg/llm-eval/replay.mjs` (replays saved output through the rules, no model call)
- Replay through the design's path: [qwen3-4b-instruct-2507-q4-K-M-replay.md](qwen3-4b-instruct-2507-q4-K-M-replay.md)

## Update, same day: deterministic validation, and replay of this run's saved output

Test B below asked the model to decide KET statuses, which the design never lets it do. The design's path is:
model extracts `{found, quote}` → intake check (`scripts/sg/lib/verify-extraction.mjs`) → existing rules decide.
The saved test A output was replayed through that path with no new model run:

| Document | Before (revision 3 code) | After (intake check + rules) | Reference (rules on the pattern extractor) |
|---|---|---|---|
| Sample contract | Pipeline **crashed** on model output (missing values). KET check alone: item 6 wrongly "missing"; the garbled employer quote accepted as evidence | KET `risk` (item 14). Employer quote rejected → item 1 `needs_fact`. No false pass, no false "missing" in 61 checks | KET `risk` (item 14) |
| Complete variant | Crashed. KET check alone: `risk` (item 6 wrongly "missing"); garbled quote accepted | KET `needs_fact`: items 1 and 6 need confirmation (garbled employer quote; daily hours missed by the model). No false pass | KET `compliant` |
| Start date removed | Crashed. KET check alone: item 6 wrongly "missing" | KET `risk` (item 4); item 6 `needs_fact` (daily hours missed by the model). Notice check `needs_fact` (model quoted only half of the notice clause). No false pass | KET `risk` (item 4) |

The unsafe "present" answers for items 6, 10 and 14 in test B do not arise on this path: the model is never
asked for a status, and quotes offered for the wrong item are rejected by the field rules (regression tests
R6–R8 in `scripts/sg/test/extraction-verification.test.mjs`). Limits: the field rules and the cross-check are
tuned to the synthetic contract (GAPS.md T12–T15).

**Baseline.** There is no Claude output for this flow (no credentials were ever configured), so nothing could be
compared with Claude. The model is scored against the prototype's expected results: the rule-based extractor and
KET evaluator (checked by hand against the documents) and the validator rules in `docs/sg/PR_HIRE_WORKING_FLOW.md` 6.1.
One run per test (seed 42); run-to-run variation was not measured.

## Set-up

| | |
|---|---|
| Machine | Personal laptop: AMD Ryzen AI 5 330 (4 cores / 8 threads), 15.1 GB RAM, Radeon 820M (not used: CPU only) |
| Runtime | Ollama 0.40.22, listening on 127.0.0.1:11434 only |
| Model evaluated | `qwen3:4b-instruct-2507-q4_K_M`: 4.0B parameters, 4-bit (Q4_K_M), Apache-2.0, 2.5 GB, thinking off |
| Model tried first | `qwen3:4b` (thinking build, Apache-2.0): **rejected**. It cannot switch thinking off (reasoning leaks into the answer) and on a one-line JSON test it spent all 2,048 allowed tokens reasoning and gave no answer (also with `think: "low"`, 177 s). Still installed, as requested, until you decide |

## Results at a glance

| Test | Result | Verdict |
|---|---|---|
| A. Contract extraction (26 fields × 3 documents) | 74 of 78 found/not-found decisions agree (95%); never claimed a missing field was present; 62 of 64 quotes word for word | **Usable with the quote check.** Two quotes were corrupted ("Harbourline Analytics P- Ltd.", "(fictioning)"): the verbatim check catches these. Missed the daily hours ("9.00 am to 6.00 pm") in all three documents |
| B. KET items (18 × 3 documents) | 44 of 54 agree (81%); overall "complete?" verdict right on 2 of 3 | **Not safe for decisions.** On the defective sample it called item 14 (leave) "present" because annual leave is stated, although hospitalisation leave is missing; it invented a rest day ("implied Friday as end of week") for item 6; and called item 10 (fixed deductions) present. Errors on the complete variant went the cautious way |
| C1. CPF explanation | Fails the validator (1 point cites a checklist id as a provision); omits the employee/employer shares and the January 2027 figure | **Not usable without validation and review.** Manual review also found one muddled statement the validator cannot detect (below) |
| C2. Employment-terms explanation (whole knowledge pack in the prompt) | Passes the validator; all 5 risk items covered | **Mostly right, one legal error the validator missed** (below) |
| D. Speed | Writing 10–11 tokens/s on short prompts, 4.7–5.5 tokens/s with ~4,500-token prompts; reading prompts 42–113 tokens/s. 1.5–4.7 min per call; 21 min for the 8 calls | **Too slow for customers on this laptop.** A full PR-hire matter (about 8 calls) would take roughly 20–25 minutes |
| E. Memory | Ollama peak 4.5 GB; lowest free system RAM 1.74 GB (safety stop at 0.7 GB never triggered) | **Safe** with VS Code closed |

## Manual review of findings

**Extraction (A)**
- The "missing" outpatient sick leave on the sample is debatable, not wrong: the contract only says "in accordance with the Company's policy" and states no entitlement. The rule-based extractor records the clause; the model said not stated.
- The daily-hours miss is a real, repeated error: the model put "Monday to Friday" under working days and did not return the hours.
- Corrupted quotes look like the model "copying" from memory. Requiring an exact match against the document, as the design already does, is essential.

**KET items (B)**
- Item 12 (overtime rate) marked "present" by quoting "not entitled to overtime pay" is harmless in effect (the expected answer is "not applicable"), but items 6, 10 and 14 on the sample are real false passes: they would hide two missing KET items.
- On the complete variant the model numbered one item "-4" instead of 4 (a format slip), which the scorer counts as no answer.
- Conclusion: the KET status must stay with the rules, as designed; the model may only supply quotes.

**Explanations (C), errors the validator did not catch**
- CPF point 5: "This is mandatory for employers with 5 or more employees, and must be done even if headcount is below 5." Contradictory. The source says e-filing is required for 5 or more employees **or** for employers already registered in AIS.
- CPF point 1 calls 16% "the statutory rate". 16% is the employer share only; the total is 34%. Ambiguous for an employer.
- Employment-terms point 1: "no overtime, rest days, or annual leave entitlements under Part 4 are required". Annual leave is not a Part 4 matter (the source lists rest days, hours of work and other conditions of service), and point 6 of the same answer says annual leave applies. A customer could be misled.
- These pass every automated rule (numbers, citations, banned wording), which shows the limit of rule-based validation: wording-level legal errors need a stronger model, a second checking pass, or human review.

**Token counts.** Real prompt sizes were smaller than the cost model's estimate: the full employment-terms pack prompt was 4,351 Qwen tokens against 8,701 estimated (characters / 4 + 35% margin). Different tokenizers count differently; the cost model's estimate is conservative.

## Conclusion

1. A 4B model on this laptop **runs safely** and is **good enough to test the pipeline** with synthetic data:
   extraction with the verbatim-quote check works reasonably.
2. It is **not good enough to make or explain legal decisions** for customers: false "present" KET items and
   plausible-sounding legal errors in explanations. The design's rule-decides-status approach is required, and
   explanations would need a stronger model or human review.
3. It is **too slow for an interactive product** on a laptop CPU (about 20–25 minutes per matter).

Suggested next steps (not done; each needs your decision):
- Repeat the run 3 times to measure variation, and add more synthetic contracts.
- Try a 7–8B model (e.g. Qwen3 8B, about 5 GB) only on a machine with more free RAM or a GPU; it will not fit safely here with other apps open.
- If a hosted option is considered later, run the same script against it for a like-for-like comparison.

## Installed on the laptop

| Item | Size | Remove with |
|---|---|---|
| Ollama 0.40.22 (local server, 127.0.0.1:11434) | | `winget uninstall Ollama.Ollama` |
| `qwen3:4b-instruct-2507-q4_K_M` | 2.5 GB | `ollama rm qwen3:4b-instruct-2507-q4_K_M` |
| `qwen3:4b` (thinking build, rejected; kept until you decide) | 2.5 GB | `ollama rm qwen3:4b` |
