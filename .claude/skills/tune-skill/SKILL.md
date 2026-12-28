---
name: tune-skill
description: "Measure and speed up a skill, slash command or subagent. Use whenever one is created or changed, or when one feels slow, costly or sloppy."
---
# Tune a skill

Standing rule from the owner: every new or changed skill, command or agent goes through this loop before it is called done. The goal is the same or better output for less time, fewer actions and fewer tokens. Quality wins a tie.

## 1. Baseline, before touching anything
1. `./bin/agent-cli tune <name>` prints the fixed cost (text plus the files it makes the model read) and any reference that no longer exists. These are estimates.
2. Pick one real, repeatable task for it and write that task down in one line. Copy the repo to a scratch folder (outside the repo) for each run.
3. Run the task with the current version in a fresh subagent. Note tokens, actions and seconds from its usage line, and keep its output. Two runs show the noise. A trivial subagent run gives the fixed overhead: subtract it.

A brand-new skill has no old version: use the same task done with no skill as the baseline.

## 2. Change, biggest saving first
- **Many reads become one command.** If each run opens the same files or runs the same lookups, print just those facts from one command in `bin/lib/` or the repo's own CLI. Read them live from source, so they can't go stale. In the skill, say to take the output as read.
- **Checks become scripts.** Counting, linting, cross-referencing and format rules cost nothing when code does them. Print only failures.
- **Batch.** Say which files to write and which checks to run in the same turn.
- **Cut text** that doesn't change what the model does: background, repeats of CLAUDE.md, generic advice, long examples. Keep every rule that prevents a real mistake, and every step that waits for the owner.
- **Split** what only some runs need into a file with a line saying when to open it.
- **Fix wrong facts** you find on the way: moved files, old numbers, dead commands.

## 3. Rerun and judge
Run the same task the same way. Then have a fresh subagent compare old and new outputs side by side, unlabelled, for accuracy, completeness and usefulness, against the sources. Check anything it calls an error yourself.

- Worse output: fix the cause or undo the change, even if it was faster. Cheap runs often lose what the old reading supplied, such as a template's sections or this week's dates.
- Better or equal: keep it, and go again on the largest cost left.
- Stop when a round saves under 10% or what is left is the real work.

## 4. Record and report
1. `./bin/agent-cli tune --check` must pass, and so must the CLI tests (`node --test bin/*.test.js`).
2. Add a row to `results.md` beside this file: date, skill, task, before and after for tokens, actions and seconds, the judge's verdict, what changed.
3. Tell the owner what changed and why, the before and after numbers, and the final skill. Say which numbers are measured and which are estimates, and report the real gain even when it is small.
