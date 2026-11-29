// One-off: the frozen cases were saved before page-edits returned
// summary.topAuthors. The same request today would answer for another window,
// so this asks Postgres for the window each case was frozen in, checks that it
// still finds the same edits, and adds the top authors the API would have
// returned then. The SQL mirrors ChangesRepository.getPageEdits.
//
//   node --env-file=.env apps/agent/src/evals/add-top-authors.ts
import { readdir, readFile, writeFile } from 'node:fs/promises';
import pg from 'pg';

const DIRS = ['apps/agent/evals/cases', 'apps/agent/evals/holdout'];

// The window ends when the case was frozen ($4) instead of now()
const WINDOW = `wiki = $1
   AND title = $2
   AND type IN ('edit', 'new')
   AND event_time >= $4::timestamptz - make_interval(hours => $3)
   AND event_time <= $4::timestamptz`;

const COUNTS_SQL = `SELECT count(*) AS edits, count(DISTINCT author) AS authors
  FROM changes
 WHERE ${WINDOW}`;

const TOP_AUTHORS_SQL = `SELECT author,
       bool_or(bot)                                           AS bot,
       count(*)                                               AS edits,
       COALESCE(sum(length_new - COALESCE(length_old, 0)), 0) AS bytes_delta,
       round(count(*) / sum(count(*)) OVER (), 3)             AS share
  FROM changes
 WHERE ${WINDOW}
 GROUP BY author
 ORDER BY edits DESC, author
 LIMIT 5`;

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let updated = 0;
let mismatched = 0;

for (const dir of DIRS) {
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.json'))) {
    const path = `${dir}/${file}`;
    const testCase = JSON.parse(await readFile(path, 'utf8'));
    const summary = testCase.toolOutput.summary;
    if (summary.topAuthors) {
      console.error(`skipped ${path}: already has topAuthors`);
      continue;
    }

    const params = [
      testCase.wiki,
      testCase.title,
      testCase.hours,
      testCase.frozenAt,
    ];
    const [counts, top] = await Promise.all([
      pool.query(COUNTS_SQL, params),
      pool.query(TOP_AUTHORS_SQL, params),
    ]);

    // Edits that arrived after the freeze would change the picture: such a
    // case is left alone rather than given authors it never saw
    const { edits, authors } = counts.rows[0];
    if (
      Number(edits) !== summary.edits ||
      Number(authors) !== summary.authors
    ) {
      mismatched++;
      console.error(
        `MISMATCH ${path}: frozen ${summary.edits} edits / ${summary.authors} authors, ` +
          `the database has ${edits} / ${authors} now; left as is`,
      );
      continue;
    }

    // Appended last, in the same shape as the API response
    testCase.toolOutput.summary = {
      ...summary,
      topAuthors: top.rows.map((row) => ({
        author: row.author,
        edits: Number(row.edits),
        share: Number(row.share),
        bytesDelta: Number(row.bytes_delta),
        bot: row.bot,
      })),
    };
    await writeFile(path, JSON.stringify(testCase, null, 2) + '\n');
    updated++;
    console.error(
      `updated ${path}: ${top.rows[0].author} ${Number(top.rows[0].share) * 100}%`,
    );
  }
}

await pool.end();
console.error(`${updated} updated, ${mismatched} mismatched`);
