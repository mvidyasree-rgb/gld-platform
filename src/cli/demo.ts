// Demo runner: three sample requests end-to-end through triage + aiAnswer.
//
//   npm run demo              offline (template answer writer, no network)
//   npm run demo -- --json    print the full JSON for each scenario
//   npm run demo -- --claude  answer the self-serve request with Claude (needs credentials)

import { pathToFileURL } from "node:url";
import {
  aiAnswer,
  claudeAnswerGenerator,
  templateAnswerGenerator,
  type AnswerGenerator,
} from "../ai_answer/index.js";
import type { AiAnswer, LegalRequestInput, TriageResult } from "../schemas.js";
import { triage } from "../triage/index.js";

export interface DemoScenario {
  title: string;
  request: LegalRequestInput;
}

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    title: "Missing jurisdiction (employee country not given)",
    request: {
      id: "demo-1",
      question: "Can we change an employee's working hours without their consent?",
    },
  },
  {
    title: "Standard self-serve question",
    request: {
      id: "demo-2",
      question: "What is the statutory notice period for an employee who resigns?",
      employee_country: "Germany",
    },
  },
  {
    title: "High-risk court notice",
    request: {
      id: "demo-3",
      question: "We received a court notice from a former employee's lawyer claiming unfair dismissal.",
      employee_country: "United Kingdom",
      document_type: "court_notice",
    },
  },
];

export interface DemoResult {
  scenario: DemoScenario;
  triage: TriageResult;
  answer: AiAnswer;
}

export async function runDemo(generator: AnswerGenerator = templateAnswerGenerator): Promise<DemoResult[]> {
  const results: DemoResult[] = [];
  for (const scenario of DEMO_SCENARIOS) {
    const triageResult = triage(scenario.request);
    const answer = await aiAnswer(scenario.request, triageResult, { generator });
    results.push({ scenario, triage: triageResult, answer });
  }
  return results;
}

export function formatSummary({ scenario, triage: t, answer }: DemoResult, index: number): string {
  const lines = [
    `${index + 1}. ${scenario.title}`,
    `   Question:       ${scenario.request.question}`,
    `   Category:       ${t.category}  |  Jurisdiction: ${t.resolved_jurisdiction ?? "(unknown)"}`,
    `   Risk:           ${t.risk_level}${t.high_risk_flag ? "  [HIGH RISK]" : ""}`,
    `   Route:          ${t.route}`,
    `   Status:         ${answer.status}`,
    `   Recommended:    ${answer.recommended_action}  (options: ${answer.next_actions.join(", ")})`,
  ];
  if (answer.missing_info_questions.length > 0) {
    lines.push("   Questions:");
    for (const q of answer.missing_info_questions) lines.push(`     - ${q}`);
  }
  if (answer.answer) {
    lines.push("   Answer:");
    for (const line of answer.answer.split("\n")) lines.push(`     ${line}`);
  }
  if (answer.fallback_reason) lines.push(`   Fallback:       ${answer.fallback_reason}`);
  lines.push(`   Disclaimer:     ${answer.disclaimer}`);
  return lines.join("\n");
}

async function main(argv: string[]): Promise<void> {
  const useClaude = argv.includes("--claude");
  const asJson = argv.includes("--json");
  const generator = useClaude ? claudeAnswerGenerator() : templateAnswerGenerator;

  console.log(`Legal triage demo — answer writer: ${useClaude ? "Claude (live API)" : "template (offline)"}\n`);
  const results = await runDemo(generator);

  results.forEach((result, i) => {
    console.log(formatSummary(result, i));
    if (asJson) {
      console.log(JSON.stringify({ request: result.scenario.request, triage: result.triage, answer: result.answer }, null, 2));
    }
    console.log();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
