// Freezes what get_page_edits returns right now for the given pages. The stats
// windows end at now(), so tomorrow the same request returns other data: an
// eval needs the exact tool output, kept in a file. The call goes through the
// MCP server, as the model's calls do, so the file holds what the model gets.
//
//   node apps/agent/src/evals/freeze.ts "ukwiki:Київ" "enwiki:Coffee"
import { mkdir, writeFile } from 'node:fs/promises';
import { connectMcpTools } from '../mcpTools.ts';

const HOURS = 12; // the digest window
const CASES_DIR = process.env.EVAL_CASES ?? 'apps/agent/evals/cases';

await mkdir(CASES_DIR, { recursive: true });
const mcp = await connectMcpTools();

for (const arg of process.argv.slice(2)) {
  const [wiki, ...rest] = arg.split(':');
  const title = rest.join(':'); // a title can contain ':' itself
  if (!wiki || !title) throw new Error(`Expected "wiki:title", got "${arg}"`);

  // No limit: the server's default, what the model gets when it leaves it out
  const toolOutput = JSON.parse(
    await mcp.run('get_page_edits', { wiki, title, hours: HOURS }, HOURS),
  );
  if (toolOutput.minutesBehind === null || toolOutput.minutesBehind > 60) {
    throw new Error(
      `Data is stale (minutesBehind: ${toolOutput.minutesBehind}), not freezing ${arg}`,
    );
  }

  // Characters Windows doesn't allow in file names, and spaces
  const file = `${CASES_DIR}/${wiki}--${title.replace(/[<>:"/\\|?*\s]+/g, '_')}.json`;
  const testCase = {
    wiki,
    title,
    hours: HOURS,
    frozenAt: new Date().toISOString(),
    // Fill in by hand: every category a careful person would accept for this
    // data alone, by the definitions in the system prompt
    expected: [],
    note: '',
    toolOutput,
  };
  // 'wx' fails if the file exists: re-freezing must not wipe the labels
  await writeFile(file, JSON.stringify(testCase, null, 2) + '\n', {
    flag: 'wx',
  });
  console.error(
    `frozen ${file}: ${toolOutput.summary.edits} edits, ${toolOutput.summary.authors} authors`,
  );
}
await mcp.close();
