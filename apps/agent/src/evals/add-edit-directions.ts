// One-off: the frozen cases were saved before page-edits returned
// summary.addingEdits and summary.removingEdits. The same request today would
// answer for another window, so this asks Postgres for the window each case
// was frozen in, checks that it still finds the same edits, and adds the
// counts the API returned then. The SQL mirrors ChangesRepository.getPageEdits.
//
//   node --env-file=.env apps/agent/src/evals/add-edit-directions.ts
import { readdir, readFile, writeFile } from 'node:fs/promises';
import pg from 'pg';

const DIRS = ['apps/agent/evals/cases', 'apps/agent/evals/holdout'];

// The window ends when the case was frozen ($4) instead of now()
const WINDOW = `wiki = $1
   AND title = $2
   AND type IN ('edit', 'new')
   AND event_time >= $4::timestamptz - make_interval(hours => $3)
   AND event_time <= $4::timestamptz`;

const COUNTS_SQL = `SELECT count(*) AS edits,
       count(DISTINCT author) AS authors,
       count(*) FILTER (WHERE length_new > COALESCE(length_old, 0)) AS adding_edits,
       count(*) FILTER (WHERE length_new < COALESCE(length_old, 0)) AS removing_edits
  FROM changes
 WHERE ${WINDOW}`;

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let updated = 0;
let mismatched = 0;

for (const dir of DIRS) {
  for (const file of (await readdir(dir)).filter((f) => f.endsWith('.json'))) {
    const path = `${dir}/${file}`;
    const testCase = JSON.parse(await readFile(path, 'utf8'));
    const summary = testCase.toolOutput.summary;
    if (summary.addingEdits !== undefined) {
      console.error(`skipped ${path}: already has adding edits`);
      continue;
    }

    const params = [
      testCase.wiki,
      testCase.title,
      testCase.hours,
      testCase.frozenAt,
    ];
    const counts = await pool.query(COUNTS_SQL, params);

    // Edits that arrived after the freeze would change the picture: such a
    // case is left alone rather than given counts it never saw
    const { edits, authors, adding_edits, removing_edits } = counts.rows[0];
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

    // When the list holds every edit of the window, the same counts come
    // from the file itself: a different answer means a bug in the SQL
    const listed: { bytesDelta: number | null }[] = testCase.toolOutput.edits;
    if (listed.length === summary.edits) {
      const adding = listed.filter((edit) => (edit.bytesDelta ?? 0) > 0).length;
      const removing = listed.filter(
        (edit) => (edit.bytesDelta ?? 0) < 0,
      ).length;
      if (
        adding !== Number(adding_edits) ||
        removing !== Number(removing_edits)
      ) {
        mismatched++;
        console.error(
          `MISMATCH ${path}: the list has +${adding} / -${removing}, ` +
            `the database +${adding_edits} / -${removing_edits}; left as is`,
        );
        continue;
      }
    }

    // Appended last, as the API puts them after topAuthors
    testCase.toolOutput.summary = {
      ...summary,
      addingEdits: Number(adding_edits),
      removingEdits: Number(removing_edits),
    };
    await writeFile(path, JSON.stringify(testCase, null, 2) + '\n');
    updated++;
    console.error(`updated ${path}: +${adding_edits} / -${removing_edits}`);
  }
}

await pool.end();
console.error(`${updated} updated, ${mismatched} mismatched`);
