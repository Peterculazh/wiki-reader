import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { Pool } from 'pg';
import { DB_POOL } from '@app/postgres';
import { InMemoryKafka, overrideKafka } from '@app/kafka/testing';
import { StatsModule } from '../../src/stats.module.js';
import { configureApp } from '../../src/configure-app.js';
import { startTestDatabase } from '../postgres.js';
import { makeDigest } from '../fixtures.js';

describe('Stats (e2e): NEGATIVE', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>;
  let kafka: InMemoryKafka;
  let app: INestApplication<App>;

  beforeAll(async () => {
    db = await startTestDatabase();
    kafka = new InMemoryKafka();

    const moduleRef = await overrideKafka(
      Test.createTestingModule({ imports: [StatsModule] }),
      kafka,
    )
      .overrideProvider(DB_POOL)
      .useFactory({ factory: () => new Pool({ connectionString: db.url }) })
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await db?.stop();
  });

  beforeEach(async () => {
    await db.pool.query('TRUNCATE changes, digests');
  });

  it('Should return a 400 for not valid range', async () => {
    await request(app.getHttpServer())
      .get('/reports/edits.csv?range=foo')
      .expect(400);
  });

  it('Should return a 400 for not provided range value', async () => {
    await request(app.getHttpServer()).get('/reports/edits.csv').expect(400);
  });

  it('Should return a 400 for extra value', async () => {
    await request(app.getHttpServer())
      .get('/reports/edits.csv?range=24h&foo=1')
      .expect(400);
  });

  describe('GET /reports/page-edits', () => {
    it.each([
      ['no wiki', { title: 'Київ' }],
      ['no title', { wiki: 'ukwiki' }],
      ['an empty wiki', { wiki: '', title: 'Київ' }],
      ['an empty title', { wiki: 'ukwiki', title: '' }],
      ['hours below 1', { wiki: 'ukwiki', title: 'Київ', hours: 0 }],
      ['hours above 24', { wiki: 'ukwiki', title: 'Київ', hours: 25 }],
      [
        'hours that is not a number',
        { wiki: 'ukwiki', title: 'Київ', hours: 'abc' },
      ],
      ['limit below 1', { wiki: 'ukwiki', title: 'Київ', limit: 0 }],
      ['limit above 50', { wiki: 'ukwiki', title: 'Київ', limit: 51 }],
    ])('Should return a 400 for %s', async (_, query) => {
      await request(app.getHttpServer())
        .get('/reports/page-edits')
        .query(query)
        .expect(400);
    });
  });

  describe('POST /reports/digests', () => {
    const [verdictItem, , errorItem] = makeDigest().items;
    const withItem = (item: unknown) => ({ ...makeDigest(), items: [item] });
    const topAuthor = {
      author: 'Physics Sci',
      edits: 4,
      share: 0.8,
      bytesDelta: 320,
      bot: false,
    };

    // JSON drops undefined, so `field: undefined` sends no field at all
    it.each([
      ['no runId', { ...makeDigest(), runId: undefined }],
      ['runId that is not a UUID', { ...makeDigest(), runId: 'run-1' }],
      ['an empty runId', { ...makeDigest(), runId: '' }],
      ['runId as a number', { ...makeDigest(), runId: 42 }],
      [
        'runId that is a UUID but not v4',
        { ...makeDigest(), runId: 'a8098c1a-f86e-11da-bd1a-00112444be1e' },
      ],
      ['no generatedAt', { ...makeDigest(), generatedAt: undefined }],
      [
        'generatedAt that is not a date',
        { ...makeDigest(), generatedAt: 'yesterday' },
      ],
      ['hours below 1', { ...makeDigest(), hours: 0 }],
      ['hours above 24', { ...makeDigest(), hours: 25 }],
      ['hours that is not an integer', { ...makeDigest(), hours: 1.5 }],
      ['hours as a string', { ...makeDigest(), hours: '12' }],
      ['empty wikis', { ...makeDigest(), wikis: [] }],
      ['wikis that is not an array', { ...makeDigest(), wikis: 'ukwiki' }],
      [
        'a wiki that is not a string',
        { ...makeDigest(), wikis: ['ukwiki', 1] },
      ],
      ['dataUntil that is not a date', { ...makeDigest(), dataUntil: 'soon' }],
      ['negative skippedPages', { ...makeDigest(), skippedPages: -1 }],
      ['negative costUsd', { ...makeDigest(), costUsd: -0.01 }],
      ['costUsd as a string', { ...makeDigest(), costUsd: '0.005' }],
      ['no items', { ...makeDigest(), items: undefined }],
      ['items that is not an array', { ...makeDigest(), items: {} }],
      ['an unknown field', { ...makeDigest(), model: 'claude-haiku-5-5' }],
      ['an item without wiki', withItem({ ...verdictItem, wiki: undefined })],
      ['an item without title', withItem({ ...verdictItem, title: undefined })],
      ['an item without edits', withItem({ ...verdictItem, edits: undefined })],
      [
        'an item without authors',
        withItem({ ...verdictItem, authors: undefined }),
      ],
      [
        'an item with edits as a string',
        withItem({ ...verdictItem, edits: '5' }),
      ],
      ['an item with an empty error', withItem({ ...errorItem, error: '' })],
      [
        'an item with both a verdict and an error',
        withItem({ ...verdictItem, error: 'timeout' }),
      ],
      [
        'an item with neither a verdict nor an error',
        withItem({ ...errorItem, error: undefined }),
      ],
      [
        'an item with a null verdict',
        withItem({ ...verdictItem, verdict: null }),
      ],
      [
        'an item with an unknown category',
        withItem({
          ...verdictItem,
          verdict: { ...verdictItem.verdict, category: 'drama' },
        }),
      ],
      [
        'an extra field inside a verdict',
        withItem({
          ...verdictItem,
          verdict: { ...verdictItem.verdict, model: 'claude-haiku-5-5' },
        }),
      ],
      [
        'an extra field inside a topAuthors entry',
        withItem({
          ...verdictItem,
          topAuthors: [{ ...topAuthor, email: 'someone@example.org' }],
        }),
      ],
      [
        'a topAuthors entry that is an array',
        withItem({ ...verdictItem, topAuthors: [[topAuthor]] }),
      ],
      ['an item that is a string', withItem('Київ')],
      [
        'one bad item among good ones',
        {
          ...makeDigest(),
          items: [verdictItem, { ...errorItem, wiki: undefined }],
        },
      ],
    ])('Should return a 400 for %s and save nothing', async (_, body) => {
      await request(app.getHttpServer())
        .post('/reports/digests')
        .send(body)
        .expect(400);

      const { rows } = await db.pool.query('SELECT count(*) FROM digests');
      expect(rows[0].count).toBe('0');
    });
  });
});
