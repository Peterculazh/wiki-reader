const create = vi.hoisted(() => vi.fn());

// investigate.ts builds its client with `new Anthropic()`: this fake answers
// with whatever each test queues up, so no API call and no key are needed
vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    messages = { create };
  },
}));

import type { Mock } from 'vitest';
import { investigate, type Toolbox } from '../src/investigate.ts';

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

// Stands in for the MCP server's tools: one definition and a runner that
// answers what each test needs
const pageEditsTool = {
  name: 'get_page_edits',
  description: 'Edits of one page',
  input_schema: { type: 'object' as const },
};
let run: Mock<Toolbox['run']>;
const toolbox = (): Toolbox => ({ tools: [pageEditsTool], run });

describe('investigate', () => {
  beforeEach(() => {
    create.mockReset();
    run = vi.fn<Toolbox['run']>(async () => '{"summary":{"edits":21}}');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Should return the verdict after the model has read the edits', async () => {
    create
      .mockResolvedValueOnce(askForEdits)
      .mockResolvedValueOnce(submitVerdict);
    const usage = newUsage();

    await expect(
      investigate('ukwiki', 'Київ', 12, usage, toolbox()),
    ).resolves.toEqual(verdict);
    expect(run).toHaveBeenCalledWith(
      'get_page_edits',
      { wiki: 'ukwiki', title: 'Київ' },
      12,
    );
    expect(create).toHaveBeenCalledTimes(2);
    expect(usage).toEqual({ inputTokens: 200, outputTokens: 20 });
  });

  it('Should offer the model the given tools and submit_verdict', async () => {
    create.mockResolvedValueOnce(submitVerdict);

    await investigate('ukwiki', 'Київ', 12, newUsage(), toolbox());

    const tools: { name: string }[] = create.mock.calls[0][0].tools;
    expect(tools.map((tool) => tool.name)).toEqual([
      'get_page_edits',
      'submit_verdict',
    ]);
  });

  it('Should send a failed tool call back to the model as an error', async () => {
    run.mockRejectedValueOnce(new Error('stats responded with 500: boom'));
    create
      .mockResolvedValueOnce(askForEdits)
      .mockResolvedValueOnce(submitVerdict);

    await expect(
      investigate('ukwiki', 'Київ', 12, newUsage(), toolbox()),
    ).resolves.toEqual(verdict);
    expect(create.mock.calls[1][0].messages).toContainEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'call-1',
          content: 'stats responded with 500: boom',
          is_error: true,
        },
      ],
    });
  });

  it('Should nudge the model when it answers with plain text', async () => {
    create
      .mockResolvedValueOnce(
        reply('end_turn', [{ type: 'text', text: 'Looks like news.' }]),
      )
      .mockResolvedValueOnce(submitVerdict);

    await expect(
      investigate('ukwiki', 'Київ', 12, newUsage(), toolbox()),
    ).resolves.toEqual(verdict);
    expect(create.mock.calls[1][0].messages).toContainEqual({
      role: 'user',
      content:
        'Finish by calling submit_verdict. Do not answer with plain text.',
    });
  });

  it('Should give up after 6 steps without a verdict', async () => {
    create.mockResolvedValue(askForEdits);

    await expect(
      investigate('ukwiki', 'Київ', 12, newUsage(), toolbox()),
    ).rejects.toThrow('No verdict after 6 steps');
    expect(create).toHaveBeenCalledTimes(6);
  });
});
