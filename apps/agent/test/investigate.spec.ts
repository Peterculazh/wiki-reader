const create = vi.hoisted(() => vi.fn());

// investigate.ts builds its client with `new Anthropic()`: this fake answers
// with whatever each test queues up, so no API call and no key are needed
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create };
  },
}));

import { investigate } from '../src/investigate.ts';

function reply(stopReason: string, content: unknown[]) {
  return {
    stop_reason: stopReason,
    content,
    usage: { input_tokens: 100, output_tokens: 10 },
  };
}

const askForEdits = reply('tool_use', [
  {
    type: 'tool_use',
    id: 'call-1',
    name: 'get_page_edits',
    input: { wiki: 'ukwiki', title: 'Київ' },
  },
]);
const verdict = {
  category: 'news_or_event',
  confidence: 'high',
  summary: 'Many people are adding content.',
  evidence: ['21 authors'],
};
const submitVerdict = reply('tool_use', [
  { type: 'tool_use', id: 'call-2', name: 'submit_verdict', input: verdict },
]);
const newUsage = () => ({ inputTokens: 0, outputTokens: 0 });

describe('investigate', () => {
  beforeEach(() => {
    create.mockReset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({})),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Should return the verdict after the model has read the edits', async () => {
    create
      .mockResolvedValueOnce(askForEdits)
      .mockResolvedValueOnce(submitVerdict);
    const usage = newUsage();

    await expect(investigate('ukwiki', 'Київ', 12, usage)).resolves.toEqual(
      verdict,
    );
    expect(create).toHaveBeenCalledTimes(2);
    expect(usage).toEqual({ inputTokens: 200, outputTokens: 20 });
  });

  it('Should nudge the model when it answers with plain text', async () => {
    create
      .mockResolvedValueOnce(
        reply('end_turn', [{ type: 'text', text: 'Looks like news.' }]),
      )
      .mockResolvedValueOnce(submitVerdict);

    await expect(
      investigate('ukwiki', 'Київ', 12, newUsage()),
    ).resolves.toEqual(verdict);
    expect(create.mock.calls[1][0].messages).toContainEqual({
      role: 'user',
      content:
        'Finish by calling submit_verdict. Do not answer with plain text.',
    });
  });

  it('Should give up after 6 steps without a verdict', async () => {
    create.mockResolvedValue(askForEdits);

    await expect(investigate('ukwiki', 'Київ', 12, newUsage())).rejects.toThrow(
      'No verdict after 6 steps',
    );
    expect(create).toHaveBeenCalledTimes(6);
  });
});
