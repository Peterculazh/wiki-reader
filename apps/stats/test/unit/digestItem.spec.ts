// Nest loads it in the app; @Type in the DTO needs it
import 'reflect-metadata';
import { digestItemErrors } from '../../src/api/dto/digestItemDTO.js';

const verdictItem = {
  wiki: 'ukwiki',
  title: 'Київ',
  edits: 5,
  authors: 4,
  verdict: {
    category: 'news_or_event',
    confidence: 'low',
    summary: '5 edits by 4 authors.',
    evidence: ['Summary: 5 edits, 4 distinct authors.'],
  },
};

const errorItem = {
  wiki: 'enwiki',
  title: 'Kyiv',
  edits: 50,
  authors: 11,
  error: 'stats responded with 500: Internal Server Error',
};

const topAuthor = {
  author: 'Someone',
  edits: 3,
  share: 0.6,
  bytesDelta: -120,
  bot: false,
};

const paths = (item: unknown) => digestItemErrors(item).map((e) => e.path);

describe('digestItemErrors', () => {
  it.each([
    ['an item with a verdict', verdictItem],
    ['an item with an error', errorItem],
    ['an item with topAuthors', { ...verdictItem, topAuthors: [topAuthor] }],
    ['an item with empty topAuthors', { ...errorItem, topAuthors: [] }],
    [
      'an item with extra fields at the top level',
      { ...verdictItem, model: 'claude-haiku-5-5', meta: { durationMs: 1200 } },
    ],
  ])('Should accept %s', (_, item) => {
    expect(digestItemErrors(item)).toEqual([]);
  });

  it.each([
    ['wiki', { ...verdictItem, wiki: undefined }],
    ['title', { ...verdictItem, title: undefined }],
    ['edits', { ...verdictItem, edits: undefined }],
    ['authors', { ...verdictItem, authors: undefined }],
    ['wiki', { ...verdictItem, wiki: '' }],
    ['edits', { ...verdictItem, edits: '5' }],
    ['authors', { ...verdictItem, authors: 1.5 }],
    ['error', { ...errorItem, error: 42 }],
    ['error', { ...errorItem, error: '' }],
    ['verdict', { ...errorItem, error: undefined, verdict: 'news' }],
    [
      'verdict.category',
      {
        ...verdictItem,
        verdict: { ...verdictItem.verdict, category: 'drama' },
      },
    ],
    [
      'verdict.confidence',
      {
        ...verdictItem,
        verdict: { ...verdictItem.verdict, confidence: 'certain' },
      },
    ],
    [
      'verdict.summary',
      {
        ...verdictItem,
        verdict: { ...verdictItem.verdict, summary: undefined },
      },
    ],
    [
      'verdict.evidence',
      {
        ...verdictItem,
        verdict: { ...verdictItem.verdict, evidence: 'one fact' },
      },
    ],
    [
      'verdict.model',
      {
        ...verdictItem,
        verdict: { ...verdictItem.verdict, model: 'claude-haiku-5-5' },
      },
    ],
    ['topAuthors', { ...verdictItem, topAuthors: { author: 'Someone' } }],
    ['topAuthors', { ...verdictItem, topAuthors: [[topAuthor]] }],
    ['topAuthors', { ...verdictItem, topAuthors: [[]] }],
    [
      'topAuthors.0.share',
      { ...verdictItem, topAuthors: [{ ...topAuthor, share: 1.5 }] },
    ],
    [
      'topAuthors.0.bot',
      { ...verdictItem, topAuthors: [{ ...topAuthor, bot: 'no' }] },
    ],
    [
      'topAuthors.0.email',
      {
        ...verdictItem,
        topAuthors: [{ ...topAuthor, email: 'x@example.org' }],
      },
    ],
  ])('Should report %s when it is missing or wrong', (path, item) => {
    expect(paths(item)).toContain(path);
  });

  it('Should reject an item with both a verdict and an error', () => {
    expect(digestItemErrors({ ...verdictItem, error: 'timeout' })).toEqual([
      { path: '', message: 'must have exactly one of verdict or error' },
    ]);
  });

  it('Should reject an item with neither a verdict nor an error', () => {
    const { verdict: _, ...bare } = verdictItem;
    expect(digestItemErrors(bare)).toEqual([
      { path: '', message: 'must have exactly one of verdict or error' },
    ]);
  });

  it('Should reject a null verdict', () => {
    expect(paths({ ...verdictItem, verdict: null })).toContain('verdict');
  });

  it.each([
    ['a string', 'Київ'],
    ['null', null],
    ['an array', [verdictItem]],
  ])('Should reject an item that is %s', (_, item) => {
    expect(digestItemErrors(item)).toEqual([
      { path: '', message: 'must be an object' },
    ]);
  });

  it('Should leave the item it checks unchanged', () => {
    const item = { ...verdictItem, model: 'claude-haiku-5-5' };
    const copy = structuredClone(item);
    digestItemErrors(item);
    expect(item).toEqual(copy);
  });
});
