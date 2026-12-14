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
import { buildPhase1View } from "./view_model.js";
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
    const body = (await readJsonBody(req)) as { request?: unknown; useClaude?: unknown; useVault?: unknown; useResearch?: unknown; entity?: unknown };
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

    let result;
    try {
      result = await pipeline.run({ request, ...(typeof body.entity === "string" && body.entity.trim() ? { entity: body.entity.trim() } : {}) });
    } catch (error) {
      // Not an AnswerUnavailableError: e.g. missing credentials or network failure.
      const message = error instanceof Error ? error.message : String(error);
      throw new HttpError(502, `Claude request failed: ${message}`);
    }
    sendJson(res, 200, {
      request,
      triage: result.triage,
      answer: result.answer,
      view: buildPhase1View(request, result.triage, result.answer, useClaude ? "claude" : "template"),
      pipeline: { steps: result.steps, escalation: result.escalation, vault_context: result.vault_context, research_memo: result.research_memo },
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";
  createWebServer().listen(port, host, () => {
    console.log(`Legal ops test bench running at http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  });
}
