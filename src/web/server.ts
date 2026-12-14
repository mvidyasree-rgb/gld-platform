// Local web UI for every module: triage + aiAnswer (through the pipeline), doc_vault,
// draft_review, research and attorney_escalation. Built-in node:http, no extra dependencies.
// All data is in memory (seeded with demo data) and resets on restart.
//
//   npm run web            http://127.0.0.1:3000
//   PORT=4000 npm run web

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { claudeAnswerGenerator, templateAnswerGenerator, type AnswerGenerator } from "../ai_answer/index.js";
import { LegalPipeline } from "../pipeline/index.js";
import { LegalRequestSchema } from "../schemas.js";
import { errorResponse, handleApi, HttpError } from "./api.js";
import { buildPhase1View, type Phase1View } from "./view_model.js";
import { createWorkspace, type Workspace } from "./workspace.js";

const MAX_BODY_BYTES = 64 * 1024;

export interface WebServerOptions {
  /** Used when the UI's "Use Claude" toggle is on. Defaults to claudeAnswerGenerator(). */
  claudeGenerator?: AnswerGenerator;
  /** Used otherwise. Defaults to the offline template generator. */
  templateGenerator?: AnswerGenerator;
  /** The module services behind the API. Defaults to a fresh workspace seeded with demo data. */
  workspace?: Workspace | Promise<Workspace>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body too large.");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "Request body is not valid JSON.");
  }
}

/**
 * The answer alone can say "self-serve" while another engine step (such as the contract
 * review) still recommends a lawyer. The page then shows the escalation outcome, so the
 * banner and the attorney recommendation never contradict each other.
 */
function escalatedView(view: Phase1View, escalationOffered: boolean): Phase1View {
  if (!escalationOffered || view.resolution !== "close_matter") return view;
  return {
    ...view,
    resolution: "open_paid_ticket",
    recommended_action: "open_paid_ticket",
    next_actions: ["open_paid_ticket", ...view.next_actions.filter((a) => a !== "open_paid_ticket" && a !== "close_matter")],
  };
}

interface IntakeDocument {
  text: string;
  title?: string;
  contract_type?: "vendor" | "customer" | "nda" | "employment" | "lease" | "other";
  counterparty?: string;
}

/** Reads the optional document attached at intake; ignores anything malformed or empty. */
function intakeDocument(value: unknown): IntakeDocument | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const text = typeof v.text === "string" ? v.text.trim() : "";
  if (!text) return null;
  const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : undefined);
  const types = ["vendor", "customer", "nda", "employment", "lease", "other"] as const;
  const contract_type = types.find((t) => t === v.contract_type);
  return {
    text,
    ...(str(v.title) ? { title: str(v.title)! } : {}),
    ...(contract_type ? { contract_type } : {}),
    ...(str(v.counterparty) ? { counterparty: str(v.counterparty)! } : {}),
  };
}

/** Rough page count for quoting (about 400 words a page). */
const estimatePages = (text: string) => Math.max(1, Math.ceil(text.split(/\s+/).filter(Boolean).length / 400));

export function createWebServer(options: WebServerOptions = {}): Server {
  const html = readFileSync(new URL("./public/index.html", import.meta.url), "utf8");
  const templateGenerator = options.templateGenerator ?? templateAnswerGenerator;
  let claudeGenerator = options.claudeGenerator;
  const workspace = Promise.resolve(options.workspace ?? createWorkspace());
  // Avoid an unhandled rejection before the first request; errors surface per request.
  workspace.catch(() => {});

  /**
   * Phase 1: triage + aiAnswer, run through the pipeline so the escalation gate can
   * quote a fixed fee. Vault context and research are opt-in from the UI.
   */
  async function handleTriage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = (await readJsonBody(req)) as { request?: unknown; useClaude?: unknown; useVault?: unknown; useResearch?: unknown; entity?: unknown; document?: unknown };
    const request = LegalRequestSchema.parse(body.request ?? {});
    const useClaude = body.useClaude === true;
    const generator = useClaude ? (claudeGenerator ??= claudeAnswerGenerator()) : templateGenerator;
    const ws = await workspace;
    const pipeline = new LegalPipeline({
      escalation: ws.escalation,
      ...(body.useVault === true ? { vault: ws.vault } : {}),
      ...(body.useResearch === true ? { research: ws.research } : {}),
      answerGenerator: generator,
    });

    // A contract attached at intake is reviewed by the pipeline; other documents travel with the matter.
    const doc = intakeDocument(body.document);
    const contract =
      doc && request.document_type === "contract" && doc.text.length >= 20
        ? { text: doc.text, contract_type: doc.contract_type ?? "vendor", ...(doc.counterparty ? { counterparty: doc.counterparty } : {}), ...(doc.title ? { title: doc.title } : {}) }
        : undefined;

    let result;
    try {
      result = await pipeline.run({
        request,
        ...(typeof body.entity === "string" && body.entity.trim() ? { entity: body.entity.trim() } : {}),
        ...(contract ? { contract } : {}),
        ...(doc ? { escalation: { page_count: estimatePages(doc.text) } } : {}),
      });
    } catch (error) {
      // Not an AnswerUnavailableError: e.g. missing credentials or network failure.
      const message = error instanceof Error ? error.message : String(error);
      throw new HttpError(502, `Claude request failed: ${message}`);
    }
    sendJson(res, 200, {
      request,
      triage: result.triage,
      answer: result.answer,
      view: escalatedView(buildPhase1View(request, result.triage, result.answer, useClaude ? "claude" : "template"), result.escalation.offered),
      pipeline: { steps: result.steps, escalation: result.escalation, vault_context: result.vault_context, research_memo: result.research_memo, contract_review: result.contract_review },
    });
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(html);
      } else if (url.pathname === "/api/triage") {
        if (req.method !== "POST") throw new HttpError(405, "Use POST.");
        await handleTriage(req, res);
      } else if (req.method === "GET" && url.pathname === "/api/health") {
        sendJson(res, 200, { ok: true });
      } else if (url.pathname.startsWith("/api/")) {
        const out = await handleApi(await workspace, { method: req.method ?? "GET", path: url.pathname, query: url.searchParams, body: () => readJsonBody(req) });
        if (!out) throw new HttpError(404, "Not found.");
        sendJson(res, out.status, out.body);
      } else {
        throw new HttpError(404, "Not found.");
      }
    } catch (error) {
      const mapped = errorResponse(error);
      if (mapped) sendJson(res, mapped.status, mapped.body);
      else {
        console.error(error);
        sendJson(res, 500, { error: "Internal server error." });
      }
    }
  });
}

export interface CliOptions {
  fixtures: "basic" | "rich";
  dataFile: string | null;
}

/**
 * Command-line options for `npm run web`:
 *   --fixtures basic|rich   sample data to start from (default rich; env GLD_FIXTURES)
 *   --data <file>           load from and save to a JSON snapshot (env GLD_DATA_FILE)
 *   --memory                ignore GLD_DATA_FILE and keep everything in memory
 */
export function parseCliOptions(argv: string[], env: Record<string, string | undefined> = {}): CliOptions {
  let fixtures = env.GLD_FIXTURES ?? "rich";
  let dataFile: string | null = env.GLD_DATA_FILE?.trim() || null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, undefined];
    const value = () => {
      const v = inline ?? argv[++i];
      if (!v || v.startsWith("--")) throw new Error(`${flag} needs a value.`);
      return v;
    };
    if (flag === "--fixtures") fixtures = value();
    else if (flag === "--data") dataFile = value();
    else if (flag === "--memory") dataFile = null;
    else throw new Error(`Unknown option ${arg}. Use --fixtures basic|rich, --data <file> or --memory.`);
  }
  if (fixtures !== "basic" && fixtures !== "rich") throw new Error(`--fixtures must be "basic" or "rich", not "${fixtures}".`);
  return { fixtures, dataFile };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";
  let cli: CliOptions;
  try {
    cli = parseCliOptions(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }
  let workspace: Workspace;
  try {
    workspace = await createWorkspace({ fixtures: cli.fixtures, ...(cli.dataFile ? { dataFile: cli.dataFile } : {}) });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  const p = workspace.persistence?.status;
  createWebServer({ workspace }).listen(port, host, () => {
    console.log(`Legal ops test bench running at http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
    console.log(
      p
        ? `Data: ${p.origin === "loaded" ? "loaded from" : `seeded with ${workspace.fixtures} fixtures and saved to`} ${p.file}; every change is saved there.`
        : `Data: ${workspace.fixtures} fixtures, in memory only (resets on restart). Use --data <file> to keep changes.`,
    );
  });
  // Finish any pending save before exiting.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void (workspace.persistence?.flush() ?? Promise.resolve()).finally(() => process.exit(0));
    });
  }
}
