---
keywords: flaky, flake, ci, retry, playwright, test fails, failing, race, timeout, font
commands:
  - lab check NNN
  - lab verify NNN --repeat=20
---
Use the `fix-flaky-test` skill. The known causes are in CLAUDE.md. `checks` fails when `data/projects.js` or `sitemap.xml` is stale, or when the homepage test count differs from Playwright's: `lab check all` finds both.
