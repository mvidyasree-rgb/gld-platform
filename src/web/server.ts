// Local Phase 1 web UI for triage + aiAnswer. Built-in node:http, no extra dependencies.
//
//   npm run web            http://127.0.0.1:3000
//   PORT=4000 npm run web

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { ZodError } from "zod";
import { aiAnswer, claudeAnswerGenerator, templateAnswerGenerator, type AnswerGenerator } from "../ai_answer/index.js";
import { LegalRequestSchema } from "../schemas.js";
import { triage } from "../triage/index.js";
import { buildPhase1View } from "./view_model.js";

const MAX_BODY_BYTES = 64 * 1024;

export interface WebServerOptions {
  /** Used when the UI's "Use Claude" toggle is on. Defaults to claudeAnswerGenerator(). */
  claudeGenerator?: AnswerGenerator;
  /** Used otherwise. Defaults to the offline template generator. */
  templateGenerator?: AnswerGenerator;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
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

  async function handleTriage(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = (await readJsonBody(req)) as { request?: unknown; useClaude?: unknown };
    const request = LegalRequestSchema.parse(body.request ?? {});
    const useClaude = body.useClaude === true;
    const generator = useClaude ? (claudeGenerator ??= claudeAnswerGenerator()) : templateGenerator;

    const triageResult = triage(request);
    let answer;
    try {
      answer = await aiAnswer(request, triageResult, { generator });
    } catch (error) {
      // Not an AnswerUnavailableError: e.g. missing credentials or network failure.
      const message = error instanceof Error ? error.message : String(error);
      throw new HttpError(502, `Claude request failed: ${message}`);
    }
    sendJson(res, 200, {
      request,
      triage: triageResult,
      answer,
      view: buildPhase1View(request, triageResult, answer, useClaude ? "claude" : "template"),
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
      } else {
        throw new HttpError(404, "Not found.");
      }
    } catch (error) {
      if (error instanceof ZodError) {
        sendJson(res, 400, {
          error: "Invalid request.",
          issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        });
      } else if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message, details: error.details });
      } else {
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
    console.log(`Phase 1 triage UI running at http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  });
}
