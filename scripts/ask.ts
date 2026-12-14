// Live smoke test: triage a question and, if self-serve, answer it with Claude.
// Usage: npm run ask -- "question text" [employee_country]
import { aiAnswer, claudeAnswerGenerator, triage } from "../src/index.js";

const [question, country] = process.argv.slice(2);
if (!question) {
  console.error('Usage: npm run ask -- "question" [employee_country]');
  process.exit(1);
}

const request = { question, employee_country: country, jurisdiction: country };
const result = triage(request);
console.log("Triage:", JSON.stringify(result, null, 2));
console.log(JSON.stringify(await aiAnswer(request, result, { generator: claudeAnswerGenerator() }), null, 2));
