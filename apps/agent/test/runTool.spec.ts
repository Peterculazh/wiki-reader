import { runTool } from '../src/investigate.ts';

describe('runTool: get_page_edits', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // A new Response per call: a body can be read only once
    fetchMock = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // callStats also fetches /reports/status: pick the page-edits request
  function pageEditsParams() {
    const url = fetchMock.mock.calls
      .map(([url]) => String(url))
      .find((url) => url.includes('/reports/page-edits'));
    return new URL(url!).searchParams;
  }

  it('Should use the digest window and limit 50 when the model leaves them out', async () => {
    await runTool('get_page_edits', { wiki: 'ukwiki', title: 'Київ' }, 12);

    expect(pageEditsParams().get('hours')).toBe('12');
    expect(pageEditsParams().get('limit')).toBe('50');
  });

  it('Should keep the window and limit the model asked for', async () => {
    await runTool(
      'get_page_edits',
      { wiki: 'ukwiki', title: 'Київ', hours: 2, limit: 10 },
      12,
    );

    expect(pageEditsParams().get('hours')).toBe('2');
    expect(pageEditsParams().get('limit')).toBe('10');
  });
});
