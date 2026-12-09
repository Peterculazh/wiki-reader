import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { DB_POOL } from '@app/postgres';
import type { DigestItem } from '@app/contracts';

export type DigestCreate = {
  runId: string;
  generatedAt: string;
  hours: number;
  wikis: string[];
  dataUntil: string | null;
  skippedPages: number;
  costUsd: number;
  items: DigestItem[];
};

export type DigestRow = {
  id: string;
  run_id: string;
  generated_at: Date;
  hours: number;
  wikis: string[];
  data_until: Date | null;
  skipped_pages: number;
  cost_usd: string;
  items: DigestItem[];
};

@Injectable()
export class DigestRepository {
  constructor(@Inject(DB_POOL) private readonly pool: Pool) {}

  /**
   * Saves a digest run once: a repeat with the same runId saves nothing and
   * returns the id of the stored run, whatever else it carries.
   */
  async save(digest: DigestCreate): Promise<string> {
    // A concurrent insert of the same run_id makes this one wait for it, then
    // skip: no unique violation, and no row returned
    const inserted = await this.pool.query(
      `
      INSERT INTO digests (run_id, generated_at, hours, wikis, data_until, skipped_pages, cost_usd, items)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
      ON CONFLICT (run_id) DO NOTHING
      RETURNING id
      `,
      [
        digest.runId,
        digest.generatedAt,
        digest.hours,
        digest.wikis,
        digest.dataUntil,
        digest.skippedPages,
        digest.costUsd,
        JSON.stringify(digest.items),
      ],
    );
    if (inserted.rows[0]) return inserted.rows[0].id;

    // A separate statement: its snapshot sees the row the conflicting insert
    // committed, one inside the INSERT statement would not
    const existing = await this.pool.query(
      `SELECT id FROM digests WHERE run_id = $1`,
      [digest.runId],
    );
    if (!existing.rows[0]) {
      throw new Error(`Digest run ${digest.runId} conflicted but wasn't found`);
    }
    return existing.rows[0].id;
  }

  async findLatest(): Promise<DigestRow | null> {
    const result = await this.pool.query(
      `SELECT * FROM digests ORDER BY generated_at DESC LIMIT 1`,
    );

    return result.rows[0] ?? null;
  }
}
