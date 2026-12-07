/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * The agent sends one run_id per digest run and may post the same run again
 * after a lost response: the unique constraint keeps it to one row.
 *
 * Existing rows get a generated value from the default. The default stays, so
 * a stats instance still running the previous code can insert while it rolls
 * out; the API itself requires runId.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE digests
      ADD COLUMN run_id uuid NOT NULL DEFAULT gen_random_uuid(),
      ADD CONSTRAINT digests_run_id_key UNIQUE (run_id)
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql('ALTER TABLE digests DROP COLUMN run_id');
};
