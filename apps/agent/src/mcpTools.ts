import { fileURLToPath } from 'node:url';
import type Anthropic from '@anthropic-ai/sdk';
import { Client } from '@modelcontextprotocol/client';
import {
  StdioClientTransport,
  getDefaultEnvironment,
} from '@modelcontextprotocol/client/stdio';
import type { ToolRunner } from './investigate.ts';

// The project's MCP server, the same one Claude Code starts from .mcp.json
const SERVER = fileURLToPath(new URL('../../mcp/src/main.ts', import.meta.url));

// The server has more tools, but the agent investigates one page that the
// digest has already picked: get_top_pages and get_edit_stats would only cost
// tokens and give the model ways to wander off
const ALLOWED_TOOLS = ['get_page_edits'];

export type McpTools = {
  /** The allowed tools as the server defines them, in the Claude API format */
  tools: Anthropic.Tool[];
  run: ToolRunner;
  close: () => Promise<void>;
};

export async function connectMcpTools(
  statsUrl = process.env.STATS_URL,
): Promise<McpTools> {
  const client = new Client({ name: 'wiki-reader-agent', version: '0.2.0' });
  await client.connect(
    new StdioClientTransport({
      // The Node that runs the agent: no PATH lookup, the same version
      command: process.execPath,
      args: [SERVER],
      // Only what the server needs. Not the whole process.env: the agent's
      // ANTHROPIC_API_KEY has no business in the server
      env: {
        ...getDefaultEnvironment(),
        ...(statsUrl ? { STATS_URL: statsUrl } : {}),
      },
    }),
  );

  try {
    const { tools } = await client.listTools();
    const allowed = tools.filter((tool) => ALLOWED_TOOLS.includes(tool.name));
    // A renamed tool should stop the run here, before any paid LLM call
    const missing = ALLOWED_TOOLS.filter(
      (name) => !allowed.some((tool) => tool.name === name),
    );
    if (missing.length > 0) {
      throw new Error(`The MCP server has no ${missing.join(', ')}`);
    }

    return {
      tools: allowed.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
      })),

      run: async (name, input, defaultHours) => {
        if (!ALLOWED_TOOLS.includes(name)) {
          throw new Error(`Unexpected tool - ${name}`);
        }
        const result = await client.callTool({
          name,
          // The schema requires hours, but a model that leaves it out gets the
          // task's window instead of a validation error and one more step
          arguments: { ...input, hours: input.hours ?? defaultHours },
        });
        const text = result.content
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('\n');
        // The tool ran and failed, e.g. stats answered 400 or was down. A
        // protocol failure throws from callTool itself. Both reach the model
        // as an is_error tool_result, see investigate
        if (result.isError) throw new Error(text);
        return text;
      },

      close: () => client.close(),
    };
  } catch (err) {
    await client.close();
    throw err;
  }
}
