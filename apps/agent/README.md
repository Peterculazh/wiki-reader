# agent

An LLM agent on the Claude API that explains what is going on with the busiest Wikipedia pages. It reads data only through the [stats](../stats) API, picks a category for each page with evidence from the numbers, and stores a digest that the dashboard shows in its "AI digest" card. The model gets its tool from the project's [MCP server](../mcp), the same one Claude Code uses.

Plain Node 24 scripts, outside the Nest monorepo and with no build step: Node strips the TypeScript types itself. That is why imports end in `.ts` and types come in with `import type` (`erasableSyntaxOnly` in [tsconfig.json](tsconfig.json)).

## What a digest run does

```
digest.ts                       one runId per run, crypto.randomUUID()
  ├─ GET /reports/status        data more than 60 minutes behind: skip the run
  ├─ GET /reports/top-pages     the 50 busiest pages per wiki in the last 12 hours
  ├─ keep pages with 3+ authors one person's edits aren't worth an LLM call
  ├─ start the MCP server       apps/mcp as a child process, over stdio
  ├─ investigate() per page     Claude Haiku, up to 6 steps:
  │    get_page_edits           MCP tool call → GET /reports/page-edits
  │    submit_verdict           category, confidence, summary, evidence
  └─ POST /reports/digests      stats stores the run once, the dashboard shows the latest one
                                network error, timeout (10 s) or 5xx: retried after 1 s, then 3 s
                                still not saved, or a 4xx: written to digests/<time>.json
```

A run of 3 pages per wiki costs well under a cent; the agent prints the token count and the cost of every investigation.

## Run it

stats has to be running with fresh data, so the ingester and Kafka too. The key goes in the root `.env`, which git ignores.

```bash
# The digest: prints it and stores it in stats
node --env-file=.env apps/agent/src/digest.ts

# One page over the last 24 hours, prints the verdict
node --env-file=.env apps/agent/src/main.ts ukwiki "Київ"
```

| Variable            | Default                 | What it does                                   |
| ------------------- | ----------------------- | ---------------------------------------------- |
| `ANTHROPIC_API_KEY` |                         | Claude API key                                 |
| `STATS_URL`         | `http://localhost:3005` | Where the stats API is, for the MCP server too |
| `AGENT_WIKIS`       | `ukwiki,enwiki`         | Wikis the digest covers                        |
| `DIGEST_SIZE`       | `3`                     | Pages investigated per wiki                    |
| `MIN_AUTHORS`       | `3`                     | Pages with fewer distinct authors are skipped  |

The digest carries a `runId`, and stats saves each run once: a repeat of the same `runId` saves nothing and returns the id of the stored digest. That is what makes a retry safe when stats saved the digest but the response was lost. So the POST makes up to 3 attempts, each with a 10 s timeout, 1 s and then 3 s apart, and retries only network errors, timeouts and 5xx: a 4xx would fail again. Only this POST retries; the GETs before it don't.

stats checks every item against `DigestItem` in [libs/contracts](../../libs/contracts/src/index.ts) before saving: the dashboard renders stored items as that type without checking them again, so a malformed item has to be stopped at the POST. An item carries exactly one of `verdict` and `error`. Its own extra fields are allowed and stored as sent, so the agent can record more about a page without a stats release. `verdict` and the `topAuthors` entries must match the contract exactly. One bad item rejects the whole digest with a 400.

If stats still doesn't accept the digest, the run writes it, `runId` included, to `digests/` (git-ignored) and exits with code 1: the LLM calls are already paid for, so the result must not be lost. Posting that file to `/reports/digests` later saves it once, even if one of the attempts did get through.

## How the agent works

[investigate.ts](src/investigate.ts) runs a plain tool-use loop: it sends the conversation, runs every tool call the model makes, answers with a `tool_result` under the same id, and stops when the model calls `submit_verdict`.

- **The tools come from the MCP server.** [mcpTools.ts](src/mcpTools.ts) starts [apps/mcp](../mcp) the way Claude Code does from `.mcp.json`, lists its tools and gives the model only `get_page_edits`: the digest has already picked the pages, so `get_top_pages` and `get_edit_stats` would only cost tokens. The model's calls go to the server with `callTool`. The tool's description and schema live in one place, and Claude Code gets the wording the evals tuned. The server gets `STATS_URL` from the agent's environment, not the API key.
- **A failed tool call goes back to the model.** stats answered with an error or is down: the server returns `isError`. The arguments break the schema: the server rejects them before calling stats. Either way the model gets an `is_error` tool result and can try again or decide without the data.
- **The verdict is a tool call.** `submit_verdict` has `strict: true` and `additionalProperties: false`, so the category is always one of the seven and `evidence` is always an array. A plain-text answer gets a nudge to call it; no verdict after 6 steps is an error, and the digest keeps it as that page's `error`.
- **Code decides what code can decide.** Defaults live in code, not in the prompt: the agent fills in the task's window when the model leaves `hours` out, and the server lists 50 edits unless asked for fewer. The 3-author filter and the stale-data guard run before any LLM call.
- **Counting happens in SQL.** `get_page_edits` returns `summary.topAuthors`: the 5 authors with the most edits in the whole window and their share of all edits. The model used to count authors in the edit list, which stops at 50 edits, and got it slightly wrong. The same goes for `summary.addingEdits` and `summary.removingEdits`, the edits that add bytes and the ones that remove them, which the `news_or_event` rule compares.
- **Tool results are data.** The prompt says so, ahead of sending edit comments, which anyone on Wikipedia can write.

The categories, with the thresholds the evals below settled on:

| Category              | When                                                                             |
| --------------------- | -------------------------------------------------------------------------------- |
| `news_or_event`       | 5 or more distinct human authors, and more edits add bytes than remove them      |
| `single_author`       | one author made 80% or more of the edits                                         |
| `no_unusual_activity` | 3 or fewer authors and 10 or fewer edits                                         |
| `edit_war`            | the same authors undo each other several times, bytes alternate like +X, then -X |
| `vandalism_reverted`  | a damaging edit, often from a temporary account, quickly undone by other people  |
| `bots`                | most edits come from bots                                                        |
| `unclear`             | weak or mixed evidence, or data more than 60 minutes behind                      |

## Tests

```bash
npm test -- apps/agent
```

[callStats.spec.ts](test/callStats.spec.ts) runs the digest POST against a fake `fetch`: it retries a network error, a timeout and a 5xx, stops after 3 attempts, waits 1 s and then 3 s, and never retries a 4xx.

[mcpTools.spec.ts](test/mcpTools.spec.ts) starts the real MCP server, pointed at a fake stats API: the model gets only `get_page_edits`, the window is filled in when the model leaves it out, errors from stats and from the schema come back as errors, and other tools are refused. The loop returns the verdict after a tool call, offers the model the server's tools and `submit_verdict`, sends a failed tool call back as an error, nudges after a plain-text answer and gives up after 6 steps. The loop tests run against a fake Anthropic client: no API calls and no key needed.

## Evals (prompt evaluation)

Evals are automated tests for the agent's answers: a fixed set of cases with labeled answers, replayed after every change to the prompt, the tools or the model. A unit test checks an exact value, but here the model answers a little differently every time, and "right" is a judgment. So a change is judged by how often the verdicts match the labels and how stable they are across runs, not by one example.

| Path                                                                 | What it is                                                 |
| -------------------------------------------------------------------- | ---------------------------------------------------------- |
| [evals/cases](evals/cases)                                           | 11 cases the prompt is tuned on                            |
| [evals/holdout](evals/holdout)                                       | 8 more, labeled before their first run, see Limits         |
| [evals/results](evals/results)                                       | One JSON report per run, named after its label             |
| [src/evals/freeze.ts](src/evals/freeze.ts)                           | Saves what `get_page_edits` returns right now, through MCP |
| [src/evals/run.ts](src/evals/run.ts)                                 | Replays the cases with the real model                      |
| [src/evals/add-top-authors.ts](src/evals/add-top-authors.ts)         | One-off migration of the frozen cases, see below           |
| [src/evals/add-edit-directions.ts](src/evals/add-edit-directions.ts) | The same for `addingEdits` and `removingEdits`             |

### Freeze

```bash
node apps/agent/src/evals/freeze.ts "enwiki:Coffee" "ukwiki:Київ"
```

The stats windows end at the current time, so tomorrow the same request returns other edits. A frozen case keeps the exact tool output, so two runs differ only because of the model or our change. The script refuses stale data and never overwrites a case, so a label can't be lost. `EVAL_CASES` picks the folder (`apps/agent/evals/holdout` for the held-out set).

### Label

In each file, `expected` lists every category a careful person would accept for that data alone, and `note` says why. The labels follow the thresholds in the table above. A case close to a line gets two categories, one of them `unclear`.

### Run

```bash
node --env-file=.env apps/agent/src/evals/run.ts
```

`EVAL_LABEL` names the report, `EVAL_RUNS` sets the runs per case (3 by default), `EVAL_CASES` picks the folder. The model gets the tool definitions from the MCP server, as in the digest, but `get_page_edits` answers from the frozen file, so stats doesn't have to run. A call for another window gets an error and counts as "off-script". The step-by-step log goes to stderr (`2> $null` in PowerShell hides it). The report shows:

- **accuracy**: runs whose category is among the expected ones;
- **stable cases**: the same category in every run;
- **confidence stable**: the same confidence in every run;
- **calibration issues**: `high` on a case labeled with two categories, or `low` on a clear one;
- **off-script tool calls** and the **cost** (about $0.03 for the 11 cases × 3 runs).

### When the tool's output changes

Frozen cases keep the shape the API had when they were saved, and the same window can't be fetched again. When `page-edits` got `topAuthors`, [add-top-authors.ts](src/evals/add-top-authors.ts) asked Postgres for the window each case was frozen in, checked that the edit and author counts still matched the frozen ones, and only then added the field. [add-edit-directions.ts](src/evals/add-edit-directions.ts) did the same for `addingEdits` and `removingEdits`, and where the frozen list holds every edit of the window, it also checked the counts against the list.

### Results so far

| Report                   | What changed                                                        | Cases (11 × 3)                          | Holdout (8 × 3)                                            |
| ------------------------ | ------------------------------------------------------------------- | --------------------------------------- | ---------------------------------------------------------- |
| `baseline`               |                                                                     | 85%, 9/11 stable                        |                                                            |
| `thresholds`             | Numbers instead of "almost all", "few", "a few hours"               | 100%, 11/11 stable                      | 100%, 8/8 stable                                           |
| `top-authors-data`       | `topAuthors` in the tool output, prompt unchanged                   | 100%, 11/11 stable                      | 100%, 8/8 stable                                           |
| `top-authors-prompt`     | The prompt points at `summary.topAuthors`                           | 100%, 10/11 stable                      | 100%, 8/8 stable                                           |
| `confidence-baseline`    | Confidence checks in the report                                     | 100%, 11/11; confidence 10/11, 0 issues | 100%, 8/8; confidence 7/8, 0 issues                        |
| `tool-descriptions`      | The tool description: what summary counts, defaults                 | 100%, 11/11; confidence 9/11, 0 issues  | 100%, 8/8; confidence 7/8, 1 issue                         |
| `mcp-tools`              | Tool definitions from the MCP server                                | 100%, 11/11; confidence 11/11, 0 issues | two runs: 96%, 7/8 and 100%, 8/8; confidence 7/8, 0 issues |
| `adding-removing-data`   | `addingEdits`, `removingEdits` in the tool output, prompt unchanged | 100%, 11/11; confidence 10/11, 0 issues | 92%, 7/8; confidence 7/8, 0 issues                         |
| `adding-removing-prompt` | The `news_or_event` rule and the tool description name them         | 100%, 11/11; confidence 10/11, 0 issues | 100%, 8/8; confidence 7/8, 0 issues                        |

What they show:

- **Vague words were the main source of instability.** With "almost all" and "a few hours", Grand Theft Auto VI got three different categories in three runs; with numeric thresholds it got the same one every time.
- **The data helped, the prompt hint didn't.** With exact shares from SQL, "Can This Love Be Translated?" (80 edits, 50 of them listed) went from medium, medium, low to high three times, before the prompt mentioned the new field. Pointing the prompt at it added nothing measurable beyond run-to-run noise.
- **Confidence was left as it is.** It is low on borderline cases and medium or high on clear ones; what moves is high versus medium on clear cases. Exact thresholds would turn it into a formula, and a formula belongs in code, not in the model.
- **Moving the tool to the MCP server changed nothing measurable.** Accuracy, stability and cost stayed within run-to-run noise, and the now required `hours` brought no off-script calls. The one miss in 48 holdout runs, Alpöge's proof as `news_or_event`, took the positive net bytes (+248) for more additions than removals, while 14 edits removed content and 13 added it.
- **The counts changed how the model argues.** With `addingEdits` and `removingEdits` in the output, 20 of 21 `news_or_event` summaries compared them; in `mcp-tools`, counting by hand, 11 of 31 did. Alpöge's proof (14 removing edits, 13 adding) went to `vandalism_reverted` and `edit_war` in two of three runs with the data alone, and to `unclear` three times out of three once the rule named the fields. Three runs each can't tell that apart from noise. The rule names the fields anyway: on a page with more than 50 edits, only they can answer it.

### Limits

- 19 cases in all, and none yet for `edit_war`, `vandalism_reverted` or `bots`. Their rules still go by words like "several times" and "quickly", and there is nothing yet to set numbers on.
- The holdout is no longer untouched: it was run after every change, and the counts in `summary` came from a miss on it (Alpöge's proof). A fresh set, labeled before its first run, would be a cleaner check.
- The frozen answers skip the server's argument checks: a call with `limit` above 50 gets the frozen answer in an eval and a validation error in production.
- The labels follow the same thresholds as the prompt. The holdout shows that the model applies them consistently to new data, not that they are what a reader wants: steady edits by many people on a popular article, like "Mass media", count as `news_or_event`.
