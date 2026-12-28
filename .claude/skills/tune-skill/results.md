# Tuning results

One row per tuned skill. Tokens, actions and seconds are measured subagent runs on the same task, minus the fixed overhead; `est.` marks an estimate from `agent-cli tune`.

| Date | Skill | Task | Tokens | Actions | Seconds | Quality, blind | What changed |
|---|---|---|---|---|---|---|---|
| 2026-12-28 | lab-page-reviewer | Review one Lab page | 44.4k to 40.6k | 7 to 6 | 106 to 84 | New better: found a unit-switch bug both old runs missed; not blind | `lab read` and `lab check` replace the file reads and format checks |
