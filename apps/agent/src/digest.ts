import {
  costUsd,
  investigate,
  type ToolRunner,
  type Usage,
} from './investigate.ts';
import { getJson, postJsonWithRetry } from './helper/callStats.ts';
import { connectMcpTools } from './mcpTools.ts';
import { mkdir, writeFile } from 'node:fs/promises';

const WIKIS = (process.env.AGENT_WIKIS ?? 'ukwiki,enwiki').split(',');
const DIGEST_SIZE = Number(process.env.DIGEST_SIZE ?? 3);
const MIN_AUTHORS = Number(process.env.MIN_AUTHORS ?? 3);
const HOURS = 12;
// top-pages returns up to 50 pages: take a wide sample, then decide here
// which of them are worth paying an LLM investigation for
const CANDIDATES_LIMIT = 50;

type TopPage = { wiki: string; title: string; edits: number; authors: number };

async function digest() {
  const status = await getJson('/reports/status');
  if (status.minutesBehind === null || status.minutesBehind > 60) {
    console.error(
      `Data is stale (minutesBehind: ${status.minutesBehind}), skipping the digest`,
    );
    return null;
  }

  const pages: TopPage[] = [];
  let skippedPages = 0;
  for (const wiki of WIKIS) {
    const params = new URLSearchParams({
      wiki,
      hours: String(HOURS),
      limit: String(CANDIDATES_LIMIT),
    });
    const top: { pages: TopPage[] } = await getJson(
      `/reports/top-pages?${params}`,
    );

    // A page edited by one author is single_author before any investigation:
    // the LLM would only confirm it, so it is counted here, not investigated
    const candidates = top.pages.filter((page) => page.authors >= MIN_AUTHORS);
    skippedPages += top.pages.length - candidates.length;

    // top-pages is sorted by edits, so these are the busiest of the rest
    pages.push(...candidates.slice(0, DIGEST_SIZE));
  }

  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  const items = [];
  // The model reads data through the MCP server: it runs as a child process
  // for the whole digest and stops when the last page is done
  const mcp = await connectMcpTools();
  try {
    for (const page of pages) {
      const base = {
        wiki: page.wiki,
        title: page.title,
        edits: page.edits,
        authors: page.authors,
      };
      // Keep who made the edits, as the model saw it for the digest window, so
      // the dashboard can show it next to the verdict
      let topAuthors: unknown;
      const recording: ToolRunner = async (name, input, defaultHours) => {
        const output = await mcp.run(name, input, defaultHours);
        if (
          name === 'get_page_edits' &&
          (input.hours ?? defaultHours) === HOURS
        ) {
          topAuthors = JSON.parse(output).summary?.topAuthors;
        }
        return output;
      };

      try {
        const verdict = await investigate(page.wiki, page.title, HOURS, usage, {
          tools: mcp.tools,
          run: recording,
        });
        items.push({ ...base, verdict, topAuthors });
      } catch (err) {
        items.push({
          ...base,
          topAuthors,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } finally {
    await mcp.close();
  }

  return {
    // stats saves a run once, so the POST below can be retried safely
    runId: crypto.randomUUID(),
    generatedAt: new Date().toISOString(),
    hours: HOURS,
    wikis: WIKIS,
    dataUntil: status.dataUntil,
    skippedPages,
    costUsd:
      Math.round(costUsd(usage.inputTokens, usage.outputTokens) * 1e6) / 1e6,
    items,
  };
}

const result = await digest();
console.log(JSON.stringify(result, null, 2));

if (result) {
  try {
    const { id } = await postJsonWithRetry('/reports/digests', result);
    console.error(`Digest saved to stats, id ${id}`);
  } catch (err) {
    // Every attempt failed. The LLM calls are already paid for: the result
    // must not be lost, and with its runId it can be posted again later
    const file = `digests/${result.generatedAt.replaceAll(':', '-')}.json`;
    await mkdir('digests', { recursive: true });
    await writeFile(file, JSON.stringify(result, null, 2));
    console.error(
      `Couldn't save the digest to stats (${err instanceof Error ? err.message : err}), wrote it to ${file}`,
    );
    process.exitCode = 1;
  }
}
