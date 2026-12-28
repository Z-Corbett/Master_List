# Master_List: portfolio + The Lab

Static site, no build step, deployed to GitHub Pages. `index.html` is the portfolio. `lab/NNN-slug.html` holds 170+ self-contained Lab pages. Client-site snapshots sit in the domain-named folders (`nss1.org/`, `cmcrealty.com/`, ...).

## Use agent-cli first
`./bin/agent-cli` (PowerShell: `bin\agent-cli.cmd`) answers in one call what would take many reads. Run it alone for the list. For Lab pages:

- `lab next <idea>`: next free number, categories, closest existing pages
- `lab new NNN-slug --title= --category= --brief= [--seed]`: page, spec and meta that already meet the contract
- `lab read NNN`: brief, claims and page without its CSS, with line numbers
- `lab check NNN`: contract, test counting, flake patterns, stale build data. Changes nothing. `lab check all` takes 2 s
- `lab eval NNN "<js>"`: run the page's own code without a browser, next to the spec's oracle
- `lab verify NNN [--repeat=5]`: smoke and repeated spec, one worker, pass counts

## Running Playwright
IMPORTANT: use the capital-H path, `C:/Users/Z/Documents/GitHub/Master_List`. From lowercase `Github`, Playwright loads twice and finds 0 tests ("did not expect test.describe()"). `lab verify` handles this; for a direct `npx playwright test ...`, start with `cd "C:/Users/Z/Documents/GitHub/Master_List" && ...`.

- This machine runs out of memory on big runs. Always pass `--workers=1`, run only the specs you touched, and use 5 or fewer parallel agents. Leave the full suite (3,600+ tests) to CI, which shards it 4 ways.
- `npm run serve`: http://localhost:4173 (Playwright starts it itself). `npm run thumbs -- NNN` needs it running, and writes `lab/thumbs/NNN.jpg`.
- `npm run build:data` regenerates `data/projects.js` and `sitemap.xml` from `data/work.json` and `lab/_meta/*.json`. Never hand-edit those two.

## Lab page contract
- One HTML file with inline CSS and JS, and no external requests (no fonts, CDNs, analytics or remote images). Plain links to sources are fine.
- No horizontal scroll at Pixel 7 width (412 px), even with letter-spacing widened by .05em. Tap targets are at least 24 px.
- `data-testid` hooks, and a `window.__name` object that exposes the pure logic, so the spec can check it against an independent oracle.
- Honour `?seed=` for anything random (thumbs use `?seed=7`).
- Other agents may be adding pages at the same time. Claim your numbers first and don't touch pages you didn't create.

## Spec rules (CI enforces these)
- `build-data.mjs` counts tests by regex, and CI compares that with Playwright's count. Write every test as its own line starting `test('...`, never in a loop. The only skip that is counted is `test.skip(isMobile, ...)`.
- `failOnFlakyTests` is on in CI, so a pass on retry still blocks the deploy. A flake is a bug, usually in the page. Never hide one with retries, longer timeouts, `waitForTimeout` or `test.skip`.

## Known flake causes (all happened here)
1. State changed in a `<dialog>`'s `close` event, which fires as a later task. Do the work in the form's `submit` handler.
2. Focus left on a button that was just hidden, so keys go to the wrong place. Move focus explicitly when an overlay or button hides.
3. Debounced autosave said "Saved" before the write landed. Show pending until it lands, and flush on `pagehide`/`visibilitychange`.
4. Linux fonts are wider than Windows fonts, so tight rows wrap or overflow only in CI. Fix the layout (`flex: none`, `min-width`, wrapping). Check with `font-family: Verdana`, then `"Courier New"`, forced.
5. Test-side races: `expect(await x.textContent())`, real timers, animations. Use `await expect(locator)...` and `page.clock`, and wait for what the user would see.

## Before you say "done"
`lab check NNN` and `lab verify NNN` both pass, on desktop and mobile. `npm run build:data`, then `git status` shows only the changes you expect (CI fails if either file is stale). Show the pass counts, not just a claim.

## Git
- Pushing to `master` deploys the live site. Never push without the user's explicit OK. Never force-push.
- Commit only when asked. Keep a batch to one commit that lists its pages.

**New or changed skill, command or agent:** run the `tune-skill` skill before calling it done: baseline, improve, rerun, blind quality check, log the numbers.
