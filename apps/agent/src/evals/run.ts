// Replays every labeled case RUNS times. The model is the real one, and it
// gets the tool definitions from the MCP server, as in the digest. But
// get_page_edits answers from the frozen file instead of stats, so the runs
// differ only because of the model and our prompt or code. Prints a table and
// saves a report, to compare the next change against.
//
//   node --env-file=.env apps/agent/src/evals/run.ts
//
// EVAL_LABEL names the report (baseline, confidence-v2...), EVAL_RUNS sets the
// runs per case (3 by default)
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import {
  costUsd,
  investigate,
  type ToolRunner,
  type Usage,
} from '../investigate.ts';
import { connectMcpTools } from '../mcpTools.ts';

const CASES_DIR = process.env.EVAL_CASES ?? 'apps/agent/evals/cases';
const RESULTS_DIR = 'apps/agent/evals/results';
// The model answers a little differently every time: one run proves little
const RUNS = Number(process.env.EVAL_RUNS ?? 3);
// What this run tests, for the report's file name: baseline, confidence-v2...
const LABEL = process.env.EVAL_LABEL ?? 'baseline';

type EvalCase = {
  wiki: string;
  title: string;
  hours: number;
  expected: string[];
  note: string;
  toolOutput: unknown;
};

type Verdict = { category: string; confidence: string; summary: string };
type Run = Verdict | { error: string };

const usage: Usage = { inputTokens: 0, outputTokens: 0 };
const results: { name: string; expected: string[]; runs: Run[] }[] = [];
let offScript = 0;

const files = (await readdir(CASES_DIR)).filter((file) =>
  file.endsWith('.json'),
);
// Only for the definitions: no tool call goes to the server, so stats doesn't
// have to run
const mcp = await connectMcpTools();
for (const file of files) {
  const testCase: EvalCase = JSON.parse(
    await readFile(`${CASES_DIR}/${file}`, 'utf8'),
  );
  if (testCase.expected.length === 0) {
    console.error(`skipped ${file}: no expected categories yet`);
    continue;
  }

  // Only the frozen request has an answer. A call for another window has
  // nothing behind it: the model gets an error and has to decide without it
  const frozen: ToolRunner = async (name, input, defaultHours) => {
    const hours = input.hours ?? defaultHours;
    if (
      name !== 'get_page_edits' ||
      input.wiki !== testCase.wiki ||
      input.title !== testCase.title ||
      hours !== testCase.hours
    ) {
      offScript++;
      throw new Error(
        `Not available in this eval: only the last ${testCase.hours} hours were saved`,
      );
    }
    return JSON.stringify(testCase.toolOutput);
  };

  const runs: Run[] = [];
  for (let i = 0; i < RUNS; i++) {
    try {
      const verdict = (await investigate(
        testCase.wiki,
        testCase.title,
        testCase.hours,
        usage,
        { tools: mcp.tools, run: frozen },
      )) as Verdict;
      runs.push({
        category: verdict.category,
        confidence: verdict.confidence,
        summary: verdict.summary,
      });
    } catch (err) {
      runs.push({ error: err instanceof Error ? err.message : String(err) });
    }
  }
  results.push({
    name: `${testCase.wiki}:${testCase.title}`,
    expected: testCase.expected,
    runs,
  });
}
await mcp.close();

const categoryOf = (run: Run) => ('error' in run ? 'error' : run.category);
const correctRuns = (r: (typeof results)[number]) =>
  r.runs.filter((run) => r.expected.includes(categoryOf(run))).length;

console.table(
  results.map((r) => ({
    case: r.name,
    expected: r.expected.join(' | '),
    got: r.runs
      .map((run) =>
        'error' in run ? 'error' : `${run.category} (${run.confidence})`,
      )
      .join(', '),
    correct: `${correctRuns(r)}/${RUNS}`,
  })),
);

const total = results.length * RUNS;
const correct = results.reduce((sum, r) => sum + correctRuns(r), 0);
// Stable: every run of the case gave the same category, right or wrong
const stable = results.filter(
  (r) => new Set(r.runs.map(categoryOf)).size === 1,
).length;
const confidenceOf = (run: Run) => ('error' in run ? 'error' : run.confidence);
// Same confidence in every run of the case
const confidenceStable = results.filter(
  (r) => new Set(r.runs.map(confidenceOf)).size === 1,
).length;
// Confidence checked against the labels: a case labeled with two categories
// is borderline and shouldn't get "high"; a clear case shouldn't get "low".
// The model's summary of each such run shows why it was that sure
const calibrationIssues = results.flatMap((r) => {
  const borderline = r.expected.length > 1;
  const clear = r.expected.length === 1 && r.expected[0] !== 'unclear';
  const offending = r.runs.filter(
    (run): run is Verdict =>
      !('error' in run) &&
      ((borderline && run.confidence === 'high') ||
        (clear && run.confidence === 'low')),
  );
  if (offending.length === 0) return [];
  return [
    {
      case: r.name,
      confidences: r.runs.map(confidenceOf).join('/'),
      summaries: offending.map((run) => `${run.confidence}: ${run.summary}`),
    },
  ];
});
const cost = costUsd(usage.inputTokens, usage.outputTokens);
const summary = {
  accuracy: total ? correct / total : 0,
  correctRuns: correct,
  totalRuns: total,
  stableCases: stable,
  confidenceStableCases: confidenceStable,
  calibrationIssues,
  cases: results.length,
  offScriptToolCalls: offScript,
  costUsd: Math.round(cost * 1e6) / 1e6,
};
console.log(
  `accuracy ${correct}/${total} (${Math.round(summary.accuracy * 100)}%) · ` +
    `stable ${stable}/${results.length} cases · off-script tool calls ${offScript} · ` +
    `cost $${cost.toFixed(4)}`,
);

console.log(
  `confidence stable ${confidenceStable}/${results.length} cases · ` +
    `calibration issues ${calibrationIssues.length}`,
);
for (const issue of calibrationIssues) {
  console.log(`  ${issue.case}: ${issue.confidences}`);
  for (const summary of issue.summaries) console.log(`    ${summary}`);
}

await mkdir(RESULTS_DIR, { recursive: true });
const file = `${RESULTS_DIR}/${new Date().toISOString().replaceAll(':', '-')}-${LABEL}.json`;
await writeFile(
  file,
  JSON.stringify({ label: LABEL, runs: RUNS, summary, results }, null, 2) +
    '\n',
);
console.error(`report: ${file}`);
