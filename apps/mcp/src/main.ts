import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { callStats } from './helper/callStats.ts';

serveStdio(() => {
  const server = new McpServer(
    { name: 'wiki-reader', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  server.registerTool(
    'get_edit_stats',
    {
      title: 'Wikipedia edit statistics',
      description:
        'Edits across all Wikimedia wikis: per hour for the last 24 hours or per day for the last 7 days, with bot share and bytes added.',
      inputSchema: z.object({ range: z.enum(['24h', '7d']) }),
    },
    async ({ range }) => {
      return callStats(`/reports/edits?range=${range}`);
    },
  );

  server.registerTool(
    'get_top_pages',
    {
      title: 'Most edited Wikipedia pages',
      description:
        'Articles (main namespace) with the most edits in the last 1–24 hours, with bot edits and the number of distinct authors. ' +
        'Use it to find what is being edited right now. Without `wiki` it covers all Wikimedia wikis, where Wikidata items usually dominate; ' +
        'pass a wiki such as "enwiki" or "ukwiki" to focus on one Wikipedia.',
      inputSchema: z.object({
        hours: z.number().int().min(1).max(24).default(1),
        limit: z.number().int().min(1).max(50).default(10),
        wiki: z.string().optional(),
      }),
    },
    async ({ hours, limit, wiki }) => {
      const params = new URLSearchParams({
        hours: String(hours),
        limit: String(limit),
      });
      if (wiki) params.set('wiki', wiki);
      return callStats(`/reports/top-pages?${params}`);
    },
  );

  server.registerTool(
    'get_page_edits',
    {
      title: 'Edits of one Wikipedia page',
      // The wording the agent's evals settled on: the agent takes this tool
      // from here, so a change to it is a change to the agent's prompt
      description:
        'Recent edits of one Wikipedia page: a summary (edits, distinct authors, bot edits, net bytes) ' +
        'and the latest edits, newest first, with author, bot flag and bytes changed. ' +
        'The response starts with dataUntil and minutesBehind: how fresh the data is. ' +
        'summary counts every edit in the window; edits lists only the latest limit of them, so the list may not add up to the summary. ' +
        'summary.topAuthors lists up to 5 authors with the most edits in the whole window, each with edits, share of all edits (0 to 1), bytesDelta and bot. ' +
        'summary.addingEdits and summary.removingEdits count the edits in the whole window that add bytes and that remove them; an edit that changes nothing is in neither.',
      inputSchema: z.object({
        wiki: z.string().min(1).describe('Wiki id, e.g. "ukwiki" or "enwiki"'),
        title: z
          .string()
          .min(1)
          .describe('Exact page title, as get_top_pages returns it'),
        // No default: the window is the question's, so the caller always says it
        hours: z
          .number()
          .int()
          .min(1)
          .max(24)
          .describe('Look back this many hours'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(50)
          .describe('How many latest edits to list, 50 by default and at most'),
      }),
    },
    async ({ wiki, title, hours, limit }) => {
      const params = new URLSearchParams({
        wiki,
        title,
        hours: String(hours),
        limit: String(limit),
      });
      return callStats(`/reports/page-edits?${params}`);
    },
  );

  return server;
});
