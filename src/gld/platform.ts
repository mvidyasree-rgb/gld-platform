// Composition root: one instance of every GLD service over one SQLite database.

import { dirname } from "node:path";
import { docVaultAdviceRecorder, EscalationService, parseFeeSchedule } from "../attorney_escalation/index.js";
import { DocVault } from "../doc_vault/index.js";
import type { AnswerGenerator } from "../ai_answer/index.js";
import { AiProvider } from "./ai.js";
import { AuthService } from "./auth.js";
import { AuditService, RunLogger, type ServiceContract } from "./core.js";
import { GldDatabase, SqliteTicketStore, SqliteVaultStore, type Repo } from "./db.js";
import { integrationCatalogue } from "./integrations.js";
import type { Organisation, Subscription } from "./model.js";
import { Secrets } from "./secrets.js";
import { AIAnswerService } from "./services/answer.js";
import { AttorneyMatchingService } from "./services/attorneys.js";
import { DraftReviewService } from "./services/draft_review.js";
import { MatterService } from "./services/matters.js";
import { NotificationService } from "./services/notifications.js";
import { DisabledPaymentAdapter, PaymentService, SandboxPaymentAdapter } from "./services/payments.js";
import { resolveRuntime } from "./runtime.js";
import { RateCardService } from "./services/rate_cards.js";
import { ResearchService, SampleLibraryProvider, type LegalResearchProvider } from "./services/research.js";
import { WebResearchProvider } from "./services/live_research.js";
import { RICH_SOURCES } from "../web/fixtures.js";
import { AccountService } from "./services/accounts.js";
import { TicketService } from "./services/tickets.js";
import { TriageService } from "./services/triage.js";
import { DocumentVaultService } from "./services/vault.js";
import { HiringQuestionPlanner } from "./services/hiring_ai.js";
import { SourceWatchService, type SourceFetcher } from "./services/source_watch.js";
import { researchAgentFromEnv, type KnowledgeRetriever } from "./agents/sg_research.js";
import { contractAgentFromEnv, type ContractChecker } from "./agents/sg_contract.js";
import { LearnedCaseService } from "./services/learned_cases.js";
import { CountryAskService } from "./services/country_ask.js";
import { agentModelFromEnv } from "./agents/model_env.js";
import type { ChatFn } from "./ollama.js";
import type { JsonCompleter } from "./ai.js";

export interface PlatformOptions {
  /** SQLite file, or ":memory:" (default). */
  dbFile?: string;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  /** Override the Claude writer (tests). null forces the rules writer. */
  claude?: AnswerGenerator | null;
  /** Override the live research provider (tests). null uses the sample library only. */
  research?: LegalResearchProvider | null;
  /** Override the AI JSON completer used to plan hiring questions (tests). null forces the rules questions. */
  json?: JsonCompleter | null;
  /** Override how law sources are fetched by the source watcher (tests). */
  sourceFetcher?: SourceFetcher;
  /** Override how Singapore sources are found (tests). Default: GLD_RESEARCH_AGENT, else the keyword search. */
  knowledgeRetriever?: KnowledgeRetriever;
  /** Replaces the contract review agent chosen by GLD_CONTRACT_AGENT (tests); null switches it off. */
  contractChecker?: ContractChecker | null;
  /** Replaces the model for questions across countries (tests); null shows the matching notes only. Default: the GLD_RESEARCH_AGENT model. */
  countryAskChat?: ChatFn | null;
}

export type Platform = ReturnType<typeof createPlatform>;

export function createPlatform(options: PlatformOptions = {}) {
  const now = options.now ?? (() => new Date());
  const dbFile = options.dbFile ?? ":memory:";
  // Production mode, payments and demo safeguards (throws on an invalid setting).
  const runtime = resolveRuntime(options.env ?? process.env);
  const db = new GldDatabase(dbFile);
  const secrets = new Secrets(dbFile === ":memory:" ? null : dirname(dbFile), options.env);
  const audit = new AuditService(db, now);
  const runs = new RunLogger(db, now);
  const auth = new AuthService(db, now, { production: runtime.production });
  const orgs: Repo<Organisation> = db.table<Organisation>("organisations", (o) => ({ status: o.type }));
  const subscriptions: Repo<Subscription> = db.table<Subscription>("subscriptions", (s) => ({ org_id: s.org_id, status: s.status }));

  // Client text in doc_vault records (opinions) is encrypted with the document key.
  const vaultModule = new DocVault({ store: new SqliteVaultStore(db, secrets), now });
  const vault = new DocumentVaultService(db, vaultModule, secrets, audit, orgs, now);
  const matching = new AttorneyMatchingService(db, audit, now);
  const ticketStore = new SqliteTicketStore(db);
  // The base schedule is never used for GLD quotes (rate cards price those); it satisfies the module.
  const escalation = new EscalationService({
    attorneys: matching.directory,
    fees: parseFeeSchedule({ entries: [{ matter_type: "consultation", country: "*", currency: "USD", base_fee_minor: 100, sla_hours: 72, includes: "Placeholder; GLD prices from rate cards." }] }),
    tickets: ticketStore,
    postResolutionHooks: [docVaultAdviceRecorder(vaultModule)],
    now,
  });
  matching.attach(escalation);
  const rates = new RateCardService(db, ticketStore, matching.directory, audit, now);
  // Sandbox payments only where runtime.ts allows them; production defaults to no payments.
  const paymentAdapter = runtime.payments === "sandbox" ? new SandboxPaymentAdapter() : new DisabledPaymentAdapter();
  const payments = new PaymentService(db, paymentAdapter, audit, now, { outcomeSelectable: runtime.paymentOutcomeSelectable });
  const notifications = new NotificationService(db, [], now);
  const ai = new AiProvider({ ...(options.claude !== undefined ? { claude: options.claude } : {}), ...(options.json !== undefined ? { json: options.json } : {}), ...(options.env ? { env: options.env } : {}) });
  // Live research runs on the same Anthropic credentials as the AI writer, unless
  // GLD_RESEARCH=sample forces the sample library. Tests inject their own client.
  const env = options.env ?? process.env;
  const liveResearch = options.research !== undefined
    ? options.research
    : new WebResearchProvider(ai.claudeConfigured && options.claude === undefined && env.GLD_RESEARCH !== "sample", { now, model: ai.claudeModel });
  const research = new ResearchService([...(liveResearch ? [liveResearch] : []), new SampleLibraryProvider(now, RICH_SOURCES)], now);
  const triage = new TriageService(now);
  // Contract review: rules, plus the Singapore contract review agent when GLD_CONTRACT_AGENT is set.
  const contractAgent = options.contractChecker !== undefined ? (options.contractChecker ? { checker: options.contractChecker, label: "injected" } : null) : contractAgentFromEnv(env);
  const review = new DraftReviewService({ agent: contractAgent?.checker ?? null, now });
  // Checks the official sources cited by the Singapore knowledge base for changes; answers citing
  // a provision whose source changed (and is not reviewed yet) say it may be out of date.
  const sourceWatch = new SourceWatchService(db, {
    audit,
    notifications,
    admins: () => auth.users.list({ status: "admin" }),
    now,
    ...(options.sourceFetcher ? { fetcher: options.sourceFetcher } : {}),
  });
  // The Singapore research agent (open-weight model on Ollama) when GLD_RESEARCH_AGENT=ollama.
  // Lawyer feedback on Singapore sources; the agent is shown similar reviewed cases before it chooses.
  // (The ticket service, which checks who may give feedback, is created below.)
  const learnedCases = new LearnedCaseService(db, { audit, now, feedbackTarget: (ctx, id) => tickets.feedbackTarget(ctx, id) });
  const agent = options.knowledgeRetriever ? { retriever: options.knowledgeRetriever, label: "injected" } : researchAgentFromEnv(env, { learned: (q) => learnedCases.similar(q) });
  const answer = new AIAnswerService(ai, { sourceAlerts: () => sourceWatch.alerts(), ...(agent ? { retriever: agent.retriever } : {}) });
  const planner = new HiringQuestionPlanner(ai.json);
  const matters = new MatterService(db, { triage, planner, research, review, answer, vault, rates, runs, audit, orgs, now, counter: () => db.next("matter") });
  // Attorneys read a matter's documents only while a paid ticket of theirs on it is open to them
  // (until 7 days after it closes); wired below once the ticket service exists.
  const tickets = new TicketService(db, {
    escalation,
    payments,
    rates,
    vault,
    matching,
    notifications,
    audit,
    auth,
    matters: matters.repo,
    orgs,
    onMatterChange: (m) => matters.matters.put({ ...(matters.matters.get(m.id) ?? { chat: [] }), ...m }),
    now,
  });
  vault.attorneyGate = (attorneyId, matterId) => tickets.attorneyMayReadMatter(attorneyId, matterId);

  // Customers' own questions across countries use the research agent's model, answering only from checked notes.
  const askModel = options.countryAskChat !== undefined ? (options.countryAskChat ? { chat: options.countryAskChat, engine: "injected" } : null) : agentModelFromEnv(env, "GLD_RESEARCH_AGENT", { maxTokens: 700 });
  const countryAsk = new CountryAskService({ chat: askModel?.chat ?? null, engine: askModel?.engine ?? null, now });

  const accounts = new AccountService(db, { auth, orgs, subscriptions, matching, audit, notifications, now });

  const contracts: ServiceContract[] = [triage.contract, research.contract, review.contract, vault.contract, answer.contract, matching.contract, rates.contract, payments.contract, tickets.contract, notifications.contract, accounts.contract];

  return {
    db,
    now,
    secrets,
    audit,
    runs,
    auth,
    orgs,
    subscriptions,
    vaultModule,
    vault,
    matching,
    escalation,
    rates,
    payments,
    runtime,
    notifications,
    ai,
    research,
    triage,
    review,
    answer,
    matters,
    tickets,
    accounts,
    sourceWatch,
    learnedCases,
    countryAsk,
    researchAgent: agent?.label ?? null,
    contractAgent: contractAgent?.label ?? null,
    contracts,
    integrations: () => integrationCatalogue({ payments: runtime.payments, claudeConfigured: ai.claudeConfigured, geminiConfigured: ai.geminiConfigured, activeAi: ai.active, dbFile: dbFile === ":memory:" ? "memory (not persisted)" : dbFile, keySource: secrets.source, researchLive: research.providers.some((p) => p.kind === "live" && p.connected()) }),
    close: () => db.close(),
  };
}
