---
keywords: lab, lab page, new page, scaffold, thumb, thumbnail, meta, spec, category
commands:
  - lab next <idea words>
  - lab check NNN
  - lab verify NNN
---
Building a page: use the `new-lab-page` skill. Changing one: `lab read NNN`, edit, `lab check NNN`, `lab verify NNN`, then `npm run build:data` if the meta or the number of tests changed.
The page, spec and meta share one slug. `lab/_meta/NNN.json` feeds the homepage; `data/projects.js` and `sitemap.xml` are generated.
