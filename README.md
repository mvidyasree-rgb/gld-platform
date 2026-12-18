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

## Global Legal Desk (GLD)

```sh
npm run web          # http://127.0.0.1:3000. Data in data/gld.sqlite (gitignored) persists across restarts
npm run web:fresh    # delete the local database and reseed the demo
npm run web:memory   # in-memory demo, nothing saved
```

GLD is the product UI and API. It has two service layers:

- **AI Legal Engine (purple).** Included in the subscription: triage, research, draft & review, document vault and AI answers.
- **Attorney Services (teal).** Paid per matter: verified-attorney matching, fixed-fee quotes from admin rate cards, sandbox payment, and a GLD ticket. The ticket activates only after payment. All communication happens in the ticket, and the final opinion is saved to the customer's legal record.

There are three workspaces:

- **Customer (Business).** The Contractor/Freelancer entry is marked "coming soon".
- **Counsel / Attorney.**
- **Pynk Admin.**

The audit and plan are in [docs/GLD_PLAN.md](docs/GLD_PLAN.md).

**Demo logins.** These are listed on the sign-in page; the password for all of them is `gld-demo-2026`.

- Customer: `ananya@acme.example`
- Customer, second tenant: `katrin@northwind.example`
- Attorneys: `meera@counsel.example`, `rahul@counsel.example`, `jonas@counsel.example`
- Admin: `ops@gld.example`

All organisations, people and attorneys are sample data.

**Architecture.** The GLD code lives in `src/gld/`:

- `platform.ts` is the composition root.
- `services/` holds ten versioned services: Triage, Research, DraftReview, DocumentVault, AIAnswer, AttorneyMatching, RateCard, Payment, Ticket and Notification. A common matter ID links them.
- The services wrap the existing modules (`triage`, `research`, `draft_review`, `doc_vault`, `attorney_escalation`, `ai_answer`) without changing them.

Storage is SQLite through Node's built-in `node:sqlite`, so there are no new dependencies. Security measures:

- scrypt password hashes, and hashed session tokens in HttpOnly, SameSite=Strict cookies;
- a role check on every route, and organisation isolation in every service;
- AES-256-GCM document encryption and expiring signed download links;
- a CSRF header on writes, a strict CSP, and an audit log.

**What is real and what is simulated.**

| Component | Status |
| --- | --- |
| Triage and matching | Deterministic rules |
| Research | Sample source library (summaries of real UK, EU, German, French, Irish and Indian provisions), labelled "not verified" everywhere |
| Payments | Sandbox; no card data is ever collected |
| Voice | The browser's speech recognition |
| Email, Slack, Teams, cloud storage and live research providers | Adapter slots, shown as **Not connected** |
| Claude | Writes the AI answer summary only when `ANTHROPIC_API_KEY` is set (or `ant auth login` plus `GLD_AI=claude`). Otherwise the summary is written by rules and labelled as such. A failed Claude call falls back to rules and is recorded. |

**Keys.** `GLD_DATA_KEY` and `GLD_URL_SECRET` are each 32 bytes (hex). If they are not set, keys are generated into `data/gld.keys.json`, which is gitignored.

The original module test bench is still served at `/bench`, and `npm run web:bench` runs it on its own.

### Deploying GLD (AWS Lightsail)

`bash deploy/aws-lightsail.sh` sets up an Ubuntu Lightsail instance (2 GB RAM, static IP, only ports 22, 80 and 443 open) and runs GLD there with Docker. [Caddy](https://caddyserver.com) serves it over HTTPS with an automatic certificate. You need AWS CLI credentials first (`aws login`). Set `GLD_DOMAIN` to use your own domain; otherwise the site is at `<ip>.sslip.io`. The UAT site is at **https://counsel.withpynk.com** (an `A` record for `counsel` in the withpynk.com DNS points at the static IP); the old `counsel.pynkworldwide.com` and `13-205-246-58.sslip.io` addresses are no longer served. Re-running the script keeps whatever domain the server already has. To take the deployment down, run `bash deploy/aws-lightsail.sh destroy`, which deletes the instance and its data.

**Automatic deploys.** Every push to `main` runs `.github/workflows/deploy.yml`: type check and tests first, then, only if they pass, it uploads the code to the UAT server over SSH and rebuilds the container. The server's `.env` (keys, admin password) is never touched. It needs one repository secret, `DEPLOY_SSH_KEY`: the private half of a deploy key whose public half is in the server's `~/.ssh/authorized_keys` (comment `gld-github-actions-deploy`; delete that line to revoke). Deploys can also be started by hand from the Actions tab (*Run workflow*). Infrastructure changes (a new instance, ports, keys) still use the script above.

The deployment runs in **production mode** (`GLD_MODE=production`):

- There is no demo data, demo login list or `/bench`.
- Cookies are `Secure`.
- `GLD_DATA_KEY` and `GLD_URL_SECRET` are required. The script generates them on the server, and re-running it keeps them.
- On the first start, the first admin account is created from `GLD_ADMIN_EMAIL` and `GLD_ADMIN_PASSWORD`.
- Demo data can't be loaded, `/demo` serves nothing, and the shared demo password is refused at sign-in and when setting a password (`src/gld/runtime.ts`).
- **Payments are disabled by default** (`GLD_PAYMENTS=disabled`): no live payment provider is implemented, so customers can accept a quote but can't pay, and are asked to contact GLD support. For UAT with test data only, set `GLD_PAYMENTS=sandbox` in the server's `deploy/.env`: tickets then activate without real payment, and the customer still can't choose the outcome (the "simulate a declined payment" option exists only outside production). Any other value stops the server. **Before deploying this change to the UAT server, add `GLD_PAYMENTS=sandbox` to its `.env` if UAT should keep its sandbox payments.**

**AI configuration.** `GLD_AI` (`rules`, `claude` or `gemini`) forces the writer; `GLD_CLAUDE_MODEL` (default `claude-opus-5-5`) and `GEMINI_MODEL` choose the model. Invalid values stop the server at start-up. The Gemini free tier is for UAT with made-up data only (Google may use inputs and human reviewers may read them); in production mode the server logs a warning while it is the active writer. For real clients, use a paid provider (`ANTHROPIC_API_KEY`) under a data-processing agreement. The AI summary is told GLD's rules-based risk level and may not lower it; for a high-risk matter, or one that needs a lawyer, the summary always opens with a fixed lawyer-review warning.

**Services without a price.** When no rate card covers a service (for example replying to a legal notice in Singapore), it is free for now: the quote shows "Free for now", accepting starts the ticket at once, and no payment or payment request is created. Adding a rate card later prices it with no code change. Existing rate cards are unchanged.

**Lawyer access after closure.** The assigned lawyer keeps access to a closed ticket and its matter's documents for exactly 7 days after closure, then loses it on every route (ticket, documents, search, download links); expired shares are removed and the revocation is audited. Reassignment still removes the previous lawyer at once.

**Removing old plain-text document copies.** Uploads made before the vault was encrypted left a plain-text copy of each document in `vault_records`. `npm run cleanup:plaintext` (dry run, changes nothing) reports them; `npm run cleanup:plaintext -- --apply` (server stopped, same `GLD_DB` and keys as the server) first writes `backups/gld-pre-cleanup-<time>.sqlite` and proves it opens with the keys, then removes only copies identical to their encrypted original, encrypts any other leftover text in place, verifies every document and record, and compacts the file. It refuses, changing nothing, if any document cannot be decrypted with the keys. The backup still holds the old copies: delete it securely once the cleanup is checked.

**Backups and restore.** `npm run backup -- backup [--out DIR] [--keep N]` takes a consistent online snapshot (SQLite `VACUUM INTO`, safe while the server runs) with a manifest (checksum, row counts) and an integrity check; `verify FILE` re-checks a snapshot; `restore-test FILE` opens a temporary copy with the server's keys and decrypts every document, so a backup is proven restorable without touching the live database. Snapshots hold encrypted text and are useless without `GLD_DATA_KEY`/`GLD_URL_SECRET`: back the keys up separately (a secrets manager), never beside the snapshots. Nothing is scheduled yet. Recommended: a daily snapshot on the server (cron: `docker compose exec -T gld npm run backup -- backup --out /data/backups --keep 14`), copied off the instance daily (e.g. to S3 with versioning and encryption; needs infrastructure access), 14 daily and 8 weekly copies retained, plus Lightsail instance snapshots weekly; a `restore-test` of the newest copy weekly and before each deploy. To restore: stop the server, keep the current `gld.sqlite` (and `-wal`, `-shm`) aside, copy the verified snapshot to `GLD_DB`, start the server, and check sign-in and a document download.

**Singapore knowledge packs.** `src/gld/knowledge/sg/*.json` (123 provisions) are used in Singapore answers (stakeholder decision, 2026-12-17): the question is matched against the provisions' keywords (rarer keywords count more; generic words and bare numbers never match on their own), up to 5 provisions are given to the AI as numbered extracts, and the answer lists them as sources `[SG-1]`… with the pack file, title, statute basis, section where recorded, official link, check date and status. With no match, the answer says it could not be verified against the available Singapore knowledge base. No provision has been reviewed by a Singapore lawyer, and answers say so; GLD's risk level and lawyer-review warning are unchanged, and other countries are unaffected. Admins can see every provision with its status (source checked, lawyer reviewed with reviewer and date, not yet in force, re-verify after 180 days, expired) at `GET /api/v1/admin/knowledge/sg`. `docs/sg/LAWYER_REVIEW_CHECKLIST.md` is the review checklist for legal stakeholders (regenerate with `npx tsx scripts/gld-sg-review-checklist.ts`). In answers, a checked rule older than 180 days is marked "Re-verify" rather than shown as current, and Singapore CPF rates are not shown for dates after the last rate table held (2027).

**Law source watcher.** Every official page and PDF cited by the Singapore knowledge packs (82 links) is checked for changes once a week (`src/gld/services/source_watch.ts`). Pages are compared by their main text, so menus and banners don't count; PDFs are compared as files. A difference is never applied automatically: it opens an item in **Law sources** (admin) showing the sentences added and removed and the provisions that cite the page, admins get a notification, and until an admin reviews it, answers citing those provisions say the official source changed and they may be out of date. A link that fails on two checks in a row is reported as not reachable, with the same warning in answers. Pages that show their text only with JavaScript (two CPF help articles today) are listed as **Check by hand**. Reviewing an item needs an outcome (knowledge base updated, no legal change, or link fixed) and a note, both kept in the audit log; the knowledge pack itself is still edited in the repository. The server runs the check a few minutes after start and then daily, each source weekly; `GLD_SOURCE_WATCH` is `on` by default in production mode and `off` otherwise. Admins can also start a check from **Law sources**, or run `npm run source-watch` (`-- --all` for every source; same `GLD_DB` and keys as the server). No AI model is involved, and the only outbound requests are reads of the cited government pages.

**Singapore research agent (optional, open-weight models).** When it is on, the Singapore sources of an answer are chosen by a small agent (`src/gld/agents/`). The model searches the knowledge base in its own words, may read provisions in full, and returns up to 5 provision ids; it never writes the customer-facing answer. Code accepts only ids that exist and that its own searches returned. Limits: `GLD_AGENT_MAX_TURNS` (default 6) and `GLD_AGENT_TIMEOUT_S` (default 120). If the agent fails or runs out of turns, the keyword search is used, and the answer records which method found its sources, the agent's steps and its token counts (`knowledge_retrieval`). Off by default. Two ways to run the model: `GLD_RESEARCH_AGENT=bedrock` uses Amazon Bedrock (default Qwen3 32B in `ap-south-1`; `GLD_BEDROCK_MODEL`, `GLD_BEDROCK_REGION`), paid per request and nothing when unused, with credentials from the standard AWS settings (use an AWS user allowed only `bedrock:InvokeModel`). `GLD_RESEARCH_AGENT=ollama` uses [Ollama](https://ollama.com) on a machine you run (default `qwen3:4b-instruct-2507-q4_K_M`; `GLD_OLLAMA_URL`, `GLD_OLLAMA_MODEL`). `npm run agent-eval` compares the agent with the keyword search on 50 synthetic questions (`src/gld/agents/eval/sg_questions.json`: termination, pay and hours, leave, CPF and payroll, personal data, work passes, and 2 questions the knowledge base does not cover). Set `GLD_RESEARCH_AGENT=bedrock` to test Bedrock; `PRICE_IN_PER_M`/`PRICE_OUT_PER_M` print the cost; `--topic`, `--limit`, `--json <file>`; `--learned` adds the learned cases in `GLD_DB`; `--min-hit 0.9` exits with an error if the agent finds a relevant provision for fewer than 90% of questions or does worse than the keyword search. Results on 18 December 2026: Bedrock Qwen3 32B found a relevant provision for 50 of 50 (all expected provisions for 43; 18 extra picks off the topic), the keyword search for 29 of 50; 1.1 seconds and USD 0.00059 per question. The first run found 48: two questions in everyday words ("stealing", "trip home") were missed, and were fixed by adding everyday keywords to three provisions, telling the agent to search legal terms too, and folding word forms (dismissed/dismiss); fixed after seeing them fail, so the 50 flatters the agent a little (Mumbai on-demand prices USD 0.18 per million input tokens, 0.71 per million output tokens), about USD 0.58 per 1,000 questions. A later run missed a question about cutting jobs ("lay off", "cut jobs" and "job cuts" were then added to the retrenchment provisions; the rerun found 50 of 50, all expected for 44). The questions were written by the developers, not lawyers: lawyer feedback (below) is the better test.

**Lawyer feedback and learned cases.** On a Singapore ticket, the assigned attorney sees a "Sources check" card: they mark each knowledge-base provision the answer cited as right or wrong, add up to 5 provisions it missed, and write a short case summary (pre-filled from the question with emails, phone numbers, NRIC/FIN numbers and links removed; the attorney is asked to remove names and anything else identifying). Customers never see it; admins can read it. Each review is a learned case (table `source_feedback`): when the research agent handles a similar question, it is shown up to 3 similar active cases ("lawyers found these relevant / not relevant") and may choose their provisions, so feedback takes effect at once without retraining. Admins see all cases under Learned cases and can switch one off with a reason. Reviews and switching are audited. `npm run agent-eval -- --learned` adds active cases to the test (the eval runs the agent without the hints, so a case is not answered by being shown to itself).

**Singapore contract review agent (optional, open-weight models).** For Singapore matters, the contract review (`draft_review`) can add findings from a second agent (`src/gld/agents/sg_contract.ts`) to the rule-based review; it never replaces it. The contract is split into numbered clauses. Each clause is judged on its own words only (an earlier version also showed the model an outline of the whole contract, and on UAT it then flagged a clause naming the job for pay and work-pass rules, using the salary from another clause). For each clause, code picks up to 4 likely provisions from GLD's Singapore knowledge base (keyword search plus the agent's text search), and one model call gives a verdict on each, labelled R1, R2 and so on: conflict, must check, complies or not relevant, after writing down what the clause says and what the rule requires. In employment contracts, code first compares the figures it can read with the knowledge base's figures (`src/gld/agents/contract_numbers.ts`): salary payment date (within 7 days after the salary period), annual leave (7 days rising to 14), public holidays (11), overtime rate (1.5 times), minimum retirement age (64, then 65 from 1 January 2029), deductions (50% cap), sick and hospitalisation leave (14 and 60 days), hours (9 or 8 a day, 44 a week, 12 at most), a weekly rest day (added after a live UAT run flagged a 5-day week) and equal notice for both sides. A rule decided this way is not shown to the model, and a clause whose likely rules are all decided needs no model call. Each check runs only while the provision's rule text still states the figures it relies on, so if the knowledge base changes, the model decides instead; wording code cannot read is also left to the model. Code-found conflicts are reported as high, with "The figure in the clause was compared with this rule automatically, not by a lawyer". For the rules left to the model, code checks every answer: the quote must be the clause's exact words, the provision must be one shown for that clause, and a verdict is needed for every rule; failures are sent back once and then dropped. Only clear conflicts (marked high) are reported, plus "must check" on provisions that call for a lawyer's judgement (now only restraint of trade). Conflicts the model marks medium or low were mostly false alarms in testing, so they are kept for testing but not shown. A reported finding appears in the review as "(Singapore law check)" with the quoted words, the knowledge-base rule and its source, and "Checked by the contract review agent, not by a lawyer: confirm before relying on it". Findings feed the risk score and the AI answer's context, and the review records the agent's engine, time, tokens and any clause checks that failed (`agent`). If every check fails, the rule-based review is used unchanged. Off by default: `GLD_CONTRACT_AGENT=bedrock` or `ollama` uses the same model settings as the research agent; `GLD_CONTRACT_AGENT_PARALLEL` (clause checks at a time, default 4) and `GLD_CONTRACT_AGENT_TIMEOUT_S` (default 60). `npm run contract-eval` runs the agent on 6 synthetic contracts with 16 planted issues (`src/gld/agents/eval/sg_contracts.json`; one contract has no issues) and counts issues found and false alarms on clauses marked as compliant; `--set holdout` uses 3 contracts written after tuning (`sg_contracts_holdout.json`, 7 issues); `--min-found 0.75 --max-false 2` exits with an error below those levels; `--json`, `--limit`, and the price variables as above. Results on 18 December 2026 with Bedrock Qwen3 32B and the number checks, 2 runs each: main set 15 of 16 found with no false alarms (the miss: leave that lapses at year end, which has no figure to compare); held-out set 7 of 7 with no false alarms; about 2.5 seconds and USD 0.003 per contract. The number checks were written after both test sets had been seen, so these results flatter them: real contracts word figures in many more ways, and wording code cannot read falls back to the model, while a misread figure would be reported with more confidence than a model finding (`tests/gld_contract_numbers.test.ts` tests other wordings). Before the number checks, clause only, 2 runs each: main set 14 and 15 of 16 issues found, with 0 and 1 false alarms; held-out set 6 of 7 found, with 1 and 0 false alarms; about 3 seconds and USD 0.0033 per contract. (With the outline, 3 runs: main 14 or 15 found with 1, 1 and 4 false alarms; held-out 6 found with none; the outline was removed because of the UAT case, which the test sets did not catch.) The model's answers vary between runs even at temperature 0. The design was tuned on the main set: earlier versions found 5 to 10 issues with up to 10 false alarms, and two sets of keywords (salary payday, restraint of trade) were added after seeing misses, so the main-set results flatter the agent; the held-out set is the fairer test, and it is small. Typical misses: salary paid on the 15th or 20th of the next month (judged as allowed), and unequal notice periods. Typical false alarms: leave or pay that is above the minimum, misread as below it. The contracts were written by the developers, not lawyers, and real contracts are longer and less tidy: treat the findings as prompts for a lawyer's review.

Only a PYNK Admin creates accounts. There is no self-service sign-up:

- **Create user.** In **Users & access**, an admin creates a customer (with a new organisation on a 14-day trial, the customer as its owner), a lawyer (profile pending; not matched to customers until an admin verifies it in **Attorneys**) or another PYNK Admin. No second approval is needed, and every creation is recorded in the audit log. A temporary password is shown once; the user must replace it at first sign-in within 7 days, after which only a reset link helps. Email isn't connected, so the admin shares the credentials.
- **One profile per lawyer.** **Add attorney** (a profile without a login) and the command line refuse an email that already has a lawyer profile. Create user → Lawyer with that email instead gives the existing profile-only lawyer a login linked to their profile, which is kept as it is, verification status included. A profile that already has a login is refused. All of an account's records are written together, so a failure leaves nothing behind.
- **Change password.** In **Settings**, for every role. It needs the current password and signs out the user's other sessions.
- **Forgot password.** The sign-in page gives the same reply whether or not the email has an account. The request appears under **Users & access**, where an admin creates a one-time reset link (valid for 1 hour) and sends it to the user. Admins can also create a link for any user from that page. Email isn't connected yet, so links aren't emailed automatically.
- **Limits.** Forgot and reset password are limited per IP address. (`GLD_SIGNUP` is no longer used: sign-up was removed.) `GLD_TRUST_PROXY=1` is set in the compose file so the limits see the real client address behind Caddy.

Admins can also create accounts and reset passwords from the server's command line:

```sh
sudo docker compose exec gld npm run accounts -- customer --org "Org" --country India --email you@org.com --name "Name"
sudo docker compose exec gld npm run accounts -- attorney --email a@firm.com --name "Adv. Name" --countries India --areas employment,contracts --credential "Enrolled, Bar Council of ..." --year 2010
sudo docker compose exec gld npm run accounts -- password --email you@org.com
```

**UAT test data.** For UAT, `sudo docker compose exec gld npm run uat-data -- add` loads the sample attorney network and illustrative rate cards. Customers see these attorneys labelled "Sample profile". The command also creates attorney logins and prints their shared password. `status` shows what is loaded. Before real clients use GLD, run `remove`: the sample attorneys stop being matched, and their logins and the sample rate cards are deleted.

**Uploads.** Uploads accept PDF, Word (.docx) and text files up to 10 MB. The server extracts the text, and only the text is encrypted and kept; the original file isn't stored. Scanned PDFs without a text layer and old .doc files are refused with a message explaining why.

New attorneys must be verified in **Attorneys** before they are matched. Rate cards start empty: add them in **Rate Cards** before customers can get quotes. Payments stay in sandbox mode, because no payment provider is connected.

## Module test bench (Pynk)

```sh
npm run web:bench     # http://127.0.0.1:3000, rich sample data, in memory (PORT=4000 to change the port)
npm run web:persist   # the same, but saved to data/workspace.json and reloaded on the next start
npm run web:basic     # the small data set the tests use
```

The page is **Pynk Legal Counsel**. It is built around one flow: **intake (upload, speak or type) → Pynk AI analysis with follow-up questions → findings for the jurisdiction → answer, or matched counsel with a fixed-fee quote → proposals from matched counsel → matter with the chosen counsel**. Attorneys appear only as recommendations for a specific matter. There is no attorney directory to browse or search. The server listens on 127.0.0.1 only and uses Node's built-in `http` module. See [Sample data and persistence](#sample-data-and-persistence) for where the data comes from and how to keep it.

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
- `POST /api/intake/extract` (auto-fill) and `POST /api/intake/follow-ups` (Pynk AI's next questions).
- `/api/proposals`: list, filtered by `client_id`, `attorney_id` and `status`; create; and `/:id/submit`, `/decline`, `/accept` and `/withdraw`.
- `GET /api/tracker` (Pynk Admin case tracker) and `GET /api/personas` (workspace sign-in list).
- `/api/escalation/quote` and `/api/escalation/tickets`. Creating a ticket accepts an optional `attorney_id` (one of the recommendations) and an optional intake `document`.

Attorney matching is only available as `recommended_attorneys` in the triage result and as `GET /api/escalation/tickets/:id/matches` for an open matter.

Validation errors return 400 with field paths. Missing records return 404, actions a role may not take return 403, and actions the matter's current state doesn't allow return 409. Choosing an attorney who isn't recommended for the matter also returns 409.

### Pynk workspaces, theme and guided demo

The header has the Pynk branding, a **Light / Dark** toggle (it follows the system theme until you choose, and remembers your choice) and a **Workspace** switcher. The switcher is a stand-in for sign-in with no authentication. The modules still enforce every permission.

- **Customer.** Tabs: **New request**, **Proposals** and **My matters**.
  - **Business** is the active customer type. **Contractor / Freelancer** is marked *Coming soon* and only describes what is planned.
  - **Upload a document:** drop or choose a text file, or use the sample tribunal claim. **Speak:** this uses the browser's speech recognition (Chrome or Edge), or you can use the sample voice note. Either way, `POST /api/intake/extract` suggests the question, country, document type, deadline, company and other party. The filled-in fields are highlighted so you can check them. These are local heuristics; nothing is sent anywhere.
  - **Pynk AI conversation:** after each analysis, Pynk AI asks one follow-up question at a time from `POST /api/intake/follow-ups`, with quick replies, free text or Skip. It asks for the country and the response deadline when those are missing, for the notice or contract when none is attached, and for the facts a lawyer asks first: length of service and process for dismissals, prior contact for regulators, whether a demand is disputed, whose contract template it is. Answers fill the form or are added to the question as stated facts, and the analysis runs again. Triage decides on its own from that text; its logic is unchanged.
  - **Legal findings:** the research memo is shown per jurisdiction, with numbered citations, the law-as-of date, the confidence, gaps and changing-law flags. The sources and the full memo are folded away.
  - **Matched counsel and proposals:** when a lawyer is needed, the gate is unchanged. Pynk shows the reasons, the fixed-fee quote and the matched counsel. The customer invites up to five of them to propose; the top three are preselected. Engaging one directly at the fixed fee is still available under "Or engage one of them now".
  - **Proposals:** compare each counsel's approach, delivery time and what's included, all at the same fixed fee. **Accept** opens the matter with that counsel, files the intake document in the doc vault and records the proposal in the matter thread. **Withdraw** ends the request.
- **Counsel.** Tabs: **Proposal desk** and **My caseload**. On the desk they read Pynk AI's analysis, the question, the sources and the document. They send or update a proposal (delivery must be within the quote's SLA; **Fill sample proposal** gives one) or decline. In the caseload they start work, ask for information, message, attach files and resolve.
- **Pynk Admin.** The **Case tracker** shows every case by stage: awaiting proposals, proposals received, engaged, in progress, waiting on the customer, resolved, and cancelled or withdrawn. Cards carry flags for unassigned matters, breached or near SLAs, requests with no proposal after 24 hours, and requests where every invited counsel declined. Admin also has the intake, all proposals, all matters with assignment, and the engine tools.

**Guided demo** (header) has nine steps and switches workspace as it goes:
1. The customer uploads the tribunal claim.
2. Pynk AI analyses it and asks a follow-up.
3. The customer reads the findings and requests proposals.
4. Counsel sends a proposal.
5. The customer accepts it.
6. Counsel starts work and asks for information.
7. The customer replies.
8. Counsel delivers the opinion.
9. The customer reads it and the case shows as resolved in the tracker.

Each step is ticked off from the real state.

The rich fixtures include two proposal requests, so the desk and the tracker have work in them from the start:
- **PR-0001:** Acme Ltd's payment demand. Grace Nolan has proposed and Dan Price is still invited.
- **PR-0002:** Acme GmbH's works-council consultation, with two counsel invited.

Proposal requests are saved with the rest of the workspace when persistence is on. Files saved before this change still load.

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
- **`tests/web_pynk.test.ts`**:
  - the Pynk page markers;
  - document and voice auto-fill;
  - follow-up questions;
  - the proposal lifecycle (invite, propose, the delivery limit, who may accept, engaging and opening the matter, decline, withdraw);
  - the case tracker's stages and flags;
  - saving and reloading proposals.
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
  web/                        npm run web (server, API, workspace, fixtures, JSON persistence, intake auto-fill and
                              follow-ups, counsel proposal desk, Pynk UI page)
  cli/demo.ts                 npm run demo
  index.ts                    public exports
scripts/ask.ts                npm run ask (live Claude, one question)
tests/                        Vitest tests
```

## Disclaimer

Every response includes a disclaimer: the output is general legal information, not legal advice. The triage rules are keyword heuristics and are meant as a starting point, so review and tune them with your legal team before relying on them.
