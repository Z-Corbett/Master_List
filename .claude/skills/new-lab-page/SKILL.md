---
name: new-lab-page
description: Scaffold, build and ship a new numbered Lab page (page, spec, meta, thumbnail, build data). Use when asked to add, build or create a Lab page or a batch of them.
argument-hint: "[NNN-slug] [one-line brief]"
---

# New Lab page: $ARGUMENTS

1. `./bin/agent-cli lab next <idea words>`: the number, the categories and the closest existing pages. If one of them already does this idea, say so before building. Read one with `lab read NNN` only if you want its approach.
2. `./bin/agent-cli lab new NNN-slug --title="Name — short tagline" --category="..." --brief="<the brief as given>"`, plus `--seed` if anything is random. It claims the number and writes all three files, with every remaining gap marked `TODO(lab)`. For a batch, claim every number before you build the first page.
3. Build the page, then the spec, then the meta. CLAUDE.md has the contract, the spec rules and the flake causes.

## What makes it good
- **Its own look.** Palette, type and layout come from the subject. The scaffold's CSS is a reset, not a design.
- **True content.** Real formulas, sources and units. Say on the page what is simplified or approximate.
- **Accessible.** Native labelled controls, `aria-live` for results, visible focus, reduced motion respected.
- **Testable by design.** Keep the logic pure and expose it on the `window.__name` hook. For an animation or game, let the hook detach the loop and step it (`manual(true)`, `frames(n)`), so the spec never waits on real time.
- **An independent oracle.** The spec works out the right answer its own way: hand-worked numbers, brute force, or a small simulator. Page 172's spec parses the written knitting instruction and knits it stitch by stitch, over 416 cases. Calling the page's own function and trusting it proves nothing. Cover edge cases and impossible inputs, and drive the real controls too.
- **An honest meta.** `qa.playwright` is a critique, not praise. Good: "The spec expected the yardage note to say 'rough', and the page's model note didn't. The page text was fixed." `qa.risks` names what is still uncovered or simplified.

`lab eval NNN "<js>"` runs the page's logic without a browser while you build.

## Finish
1. `lab check NNN` until there are no FAIL lines (stale build data is fixed in step 4). Read each `look` line and decide.
2. `lab verify NNN` passes on desktop and mobile.
3. If the layout has tight rows, force Verdana and then "Courier New" in a scratch run (`page.addStyleTag`) and look for overflow and bad wraps. Don't commit the scratch.
4. With `npm run serve` up, `npm run thumbs -- NNN`, and look at the image: it should be a representative frame. Then `npm run build:data`, which should change only your page(s) and the totals.
