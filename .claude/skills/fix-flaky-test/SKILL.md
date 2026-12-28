---
name: fix-flaky-test
description: Root-cause and fix a flaky or CI-only Playwright failure. Use when CI reports "N flaky", or a test fails only in CI or only sometimes.
argument-hint: "[spec path, test name, or CI run id]"
---

# Fix a flaky test: $ARGUMENTS

CLAUDE.md lists the known causes and the shortcuts that are not allowed. The site sells QA rigour, so fix the root cause.

1. **Get the facts.** `gh run list --limit 5`, then `gh run view <id> --log-failed`. A flake that passed on retry shows only in the full log: `gh run view <id> --log`, search for "flaky" and the test names under it. Note the project (desktop or mobile) and shard N. `gh run download <id> -n playwright-report-N` has the trace of the first retry (kept 14 days).
2. **Suspect.** `./bin/agent-cli lab check NNN` flags the known patterns with line numbers. `lab read NNN` shows the page's code.
3. **Reproduce.** `./bin/agent-cli lab verify NNN --repeat=20 --project=mobile` (or `desktop`). If it fails only in CI, suspect fonts first: force `font-family: Verdana`, then `"Courier New"`, in a scratch run and re-check widths, wraps and 24 px targets. If the page measures text itself, the assertion may allow a one-character or one-line difference. Mild CPU contention also helps: `npx playwright test <spec> --workers=2 --repeat-each=20`, never above 2 on this machine.
4. **Fix** the page, or the test if the test is wrong. Add a regression test that would have caught it. `lab/162-*.html` and `lab/_meta/162.json` show causes 1-3 with the real diffs.
5. **Prove it.** `lab verify NNN --repeat=20` passes 100%. Report the count (e.g. "180/180"). If the number of tests changed, `npm run build:data`.
6. If the cause is new, add one line to the list in `CLAUDE.md`.
