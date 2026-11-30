import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connectMcpTools, type McpTools } from '../src/mcpTools.ts';

const STATUS = { dataUntil: '2026-11-29T08:00:00.000Z', minutesBehind: 0 };

// A fake stats API: /reports/status answers with STATUS, page-edits with what
// the test sets. It records every request, to see what reached stats
let pageEdits: { status: number; body: object };
const requests: URL[] = [];
const stats = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://stats');
  requests.push(url);
  const { status, body } =
    url.pathname === '/reports/status'
      ? { status: 200, body: STATUS }
      : pageEdits;
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
});

const pageEditsQuery = () =>
  requests.find((url) => url.pathname === '/reports/page-edits')?.searchParams;

// The real MCP server from apps/mcp, started as a child process the way the
// digest starts it, and pointed at the fake stats API
let mcp: McpTools;

describe('connectMcpTools', () => {
  beforeAll(async () => {
    await new Promise<void>((resolve) => stats.listen(0, '127.0.0.1', resolve));
    const { port } = stats.address() as AddressInfo;
    mcp = await connectMcpTools(`http://127.0.0.1:${port}`);
  }, 30_000);

  afterAll(async () => {
    await mcp?.close();
    stats.close();
  });

  beforeEach(() => {
    requests.length = 0;
    pageEdits = {
      status: 200,
      body: { wiki: 'ukwiki', title: 'Київ', summary: { edits: 3 } },
    };
  });

  it('Should give the model only get_page_edits, as the server defines it', () => {
    expect(mcp.tools.map((tool) => tool.name)).toEqual(['get_page_edits']);
    expect(mcp.tools[0].description).toContain('summary.topAuthors');
    expect(mcp.tools[0].description).toContain('summary.addingEdits');
    expect(mcp.tools[0].input_schema.required).toEqual([
      'wiki',
      'title',
      'hours',
    ]);
  });

  it('Should use the task window and 50 edits when the model leaves them out', async () => {
    const output = await mcp.run(
      'get_page_edits',
      { wiki: 'ukwiki', title: 'Київ' },
      12,
    );

    expect(pageEditsQuery()?.get('hours')).toBe('12');
    expect(pageEditsQuery()?.get('limit')).toBe('50');
    expect(JSON.parse(output)).toEqual({ ...STATUS, ...pageEdits.body });
  });

  it('Should keep the window and limit the model asked for', async () => {
    await mcp.run(
      'get_page_edits',
      { wiki: 'ukwiki', title: 'Київ', hours: 2, limit: 10 },
      12,
    );

    expect(pageEditsQuery()?.get('hours')).toBe('2');
    expect(pageEditsQuery()?.get('limit')).toBe('10');
  });

  it('Should throw what stats answered when the tool fails', async () => {
    pageEdits = { status: 500, body: { message: 'Internal server error' } };

    await expect(
      mcp.run('get_page_edits', { wiki: 'ukwiki', title: 'Київ' }, 12),
    ).rejects.toThrow('stats responded with 500');
  });

  it('Should throw without calling stats when the arguments break the schema', async () => {
    await expect(
      mcp.run(
        'get_page_edits',
        { wiki: 'ukwiki', title: 'Київ', hours: 48 },
        12,
      ),
    ).rejects.toThrow(/hours/);
    expect(requests).toEqual([]);
  });

  it('Should refuse a tool the model was not given', async () => {
    await expect(mcp.run('get_top_pages', { hours: 1 }, 12)).rejects.toThrow(
      'Unexpected tool - get_top_pages',
    );
    expect(requests).toEqual([]);
  });
});
