import { DigestRepository } from '../../src/domain/digest.repository.js';
import { makeDigest } from '../fixtures.js';
import { startTestDatabase } from '../postgres.js';

describe('DigestRepository', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>;
  let repo: DigestRepository;

  beforeAll(async () => {
    db = await startTestDatabase();
    repo = new DigestRepository(db.pool);
  }, 60_000);

  afterAll(async () => {
    await db?.stop();
  });

  beforeEach(async () => {
    await db.pool.query('TRUNCATE digests');
  });

  it('Should save digest', async () => {
    const digest = makeDigest();
    await repo.save(digest);

    const { rows } = await db.pool.query('SELECT count(*) FROM digests');
    expect(rows[0].count).toBe('1');
  });

  it('Should save two digest and retrive latest', async () => {
    const latestDigest = makeDigest({
      generatedAt: '2026-11-24T16:00:00.000Z',
    });
    await repo.save(latestDigest);
    await repo.save(makeDigest({ generatedAt: '2026-11-24T04:00:00.000Z' }));

    const digest = await repo.findLatest();
    expect(digest).toBeTruthy();
    expect(digest?.generated_at.toISOString()).toBe(latestDigest.generatedAt);
  });

  it(`Should save and read digest`, async () => {
    const digest = makeDigest();
    await repo.save(digest);

    expect(await repo.findLatest()).toEqual({
      id: expect.any(String),
      run_id: digest.runId,
      generated_at: new Date('2026-11-24T16:29:28.443Z'),
      hours: 12,
      wikis: ['ukwiki', 'enwiki'],
      data_until: new Date('2026-11-24T16:28:56.675Z'),
      skipped_pages: 81,
      cost_usd: '0.005253',
      items: digest.items,
    });
  });

  it('Should save and read extra fields at the top level of items as they were sent', async () => {
    const [verdictItem, , errorItem] = makeDigest().items;
    // Built in a variable first: TypeScript rejects unknown keys in a literal
    const items = [
      { ...verdictItem, model: 'claude-haiku-5-5', steps: 3 },
      {
        ...errorItem,
        failedAt: { step: 6, tool: 'get_page_edits' },
        retries: [1, 3],
      },
    ];
    await repo.save(makeDigest({ items }));

    const stored = await repo.findLatest();
    expect(stored?.items).toEqual(items);
  });

  it('Should keep extra fields that hold null, Unicode or empty values', async () => {
    const [verdictItem] = makeDigest().items;
    const items = [
      { ...verdictItem, note: 'Іриней — «перевірено»', tags: [], parent: null },
    ];
    await repo.save(makeDigest({ items }));

    const stored = await repo.findLatest();
    expect(stored?.items).toEqual(items);
  });

  it('Should save a run once and return the same id for a repeat', async () => {
    const digest = makeDigest();
    const firstId = await repo.save(digest);
    const repeatId = await repo.save(digest);

    expect(repeatId).toBe(firstId);
    const { rows } = await db.pool.query('SELECT count(*) FROM digests');
    expect(rows[0].count).toBe('1');
  });

  it('Should keep the stored digest when a repeat carries other data', async () => {
    const digest = makeDigest();
    const firstId = await repo.save(digest);
    const repeatId = await repo.save({
      ...digest,
      generatedAt: '2026-11-25T16:29:28.443Z',
      costUsd: 1,
      items: [],
    });

    expect(repeatId).toBe(firstId);
    const stored = await repo.findLatest();
    expect(stored?.generated_at).toEqual(new Date(digest.generatedAt));
    expect(stored?.cost_usd).toBe('0.005253');
    expect(stored?.items).toEqual(digest.items);
  });

  it('Should save concurrent saves of one run once', async () => {
    const digest = makeDigest();
    // Pool connections, so the inserts race in Postgres
    const ids = await Promise.all(
      Array.from({ length: 5 }, () => repo.save(digest)),
    );

    expect(new Set(ids).size).toBe(1);
    const { rows } = await db.pool.query('SELECT id FROM digests');
    expect(rows).toEqual([{ id: ids[0] }]);
  });

  it('Should save different runs as different digests', async () => {
    const firstId = await repo.save(makeDigest());
    const secondId = await repo.save(makeDigest());

    expect(secondId).not.toBe(firstId);
    const { rows } = await db.pool.query('SELECT count(*) FROM digests');
    expect(rows[0].count).toBe('2');
  });
});
