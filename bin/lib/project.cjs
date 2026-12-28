'use strict';
// Commands that belong to this repo: `lab next | new | read | check | eval | verify`.
// Loaded by ../agent-cli. Node built-ins only; everything is read live from the files.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const vm = require('vm');

module.exports = ({ cmd, read, pad, cut, CliError, ROOT }) => {
  const at = (...p) => path.join(ROOT, ...p);
  const has = (f) => fs.existsSync(at(f));
  const lineOf = (text, i) => text.slice(0, i).split('\n').length;
  // Blank a span but keep its newlines, so offsets and line numbers still match the file.
  const blank = (s) => s.replace(/[^\n]/g, ' ');

  const USAGE = `lab next [idea words]          next free number, categories in use, closest existing pages
  lab new NNN-slug --title="..." --category="..." --brief="..." [--seed]
                                 create the page, spec and meta; never overwrites
  lab read NNN [--from=LINE]     brief, claims, then the page without its CSS, with line numbers
  lab check NNN [NNN ...] | all [--brief]
                                 contract, test counting, flake patterns, layout risks, build-data staleness
  lab eval NNN "<js>" [--file=probe.js]
                                 run the page's script on a stand-in DOM and print the last value
  lab verify NNN [--repeat=5] [--project=mobile]
                                 smoke, then the spec repeated, one worker; prints pass counts`;

  // ------------------------------------------------------------ the pages
  function metas() {
    return fs.readdirSync(at('lab/_meta')).filter((f) => /^\d+\.json$/.test(f)).sort().map((f) => {
      try { return { f: `lab/_meta/${f}`, id: f.slice(0, -5), m: JSON.parse(read(`lab/_meta/${f}`)) }; } catch (e) { return { f: `lab/_meta/${f}`, id: f.slice(0, -5), m: null, error: e.message }; }
    });
  }
  // A number is taken as soon as any one of its files exists: another agent may still be writing the rest.
  const taken = () => new Set(['lab', 'lab/_meta', 'tests/lab'].flatMap((d) => fs.readdirSync(at(d))).map((f) => (f.match(/^(\d{3})[-.]/) || [])[1]).filter(Boolean));
  const nextId = () => String(Math.max(...[...taken()].map(Number)) + 1).padStart(3, '0');
  function pick(id) {
    if (!id) throw new CliError('which page? give its number, e.g. lab check 172');
    const n = (String(id).match(/^\d{1,3}/) || [])[0];
    const nnn = n && n.padStart(3, '0');
    const page = nnn && fs.readdirSync(at('lab')).find((f) => f.startsWith(nnn + '-') && f.endsWith('.html'));
    if (!page) throw new CliError(`no page ${id}; the newest is ${Number(nextId()) - 1}`);
    const slug = page.slice(0, -5);
    return { id: nnn, slug, page: `lab/${page}`, spec: `tests/lab/${slug}.spec.ts`, meta: `lab/_meta/${nnn}.json` };
  }
  const categories = (list, not) => Object.entries(list.reduce((a, x) => { if (x.m && x.id !== not) a[x.m.category] = (a[x.m.category] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]);

  // ------------------------------------------------------------ next
  function next(words) {
    const list = metas();
    const cats = categories(list);
    const stem = (w) => w.replace(/(ing|ers?|es|s)$/, '');
    const toks = (s) => (String(s).toLowerCase().match(/[a-z0-9]{3,}/g) || []).map(stem);
    const docs = list.filter((x) => x.m).map((x) => ({ x, strong: new Set(toks([x.m.slug, x.m.title, [].concat(x.m.tags || []).filter((t) => t !== 'page-clock').join(' ')].join(' '))), weak: new Set(toks(`${x.m.description} ${x.m.prompt}`)) }));
    const want = [...new Set(toks(words.join(' ')))].filter((w) => !/^(the|and|for|with|that|page|lab|mak|make|build|add|new|from|calculator|gam|game|app|tool|interactive|your|you)$/.test(w));
    const idf = (w) => Math.log(1 + docs.length / (1 + docs.filter((d) => d.strong.has(w) || d.weak.has(w)).length));
    const near = want.length ? docs.map((d) => ({ x: d.x, s: want.reduce((a, w) => a + idf(w) * (d.strong.has(w) ? 4 : w.length > 3 && [...d.strong].some((t) => t.startsWith(w)) ? 2 : d.weak.has(w) ? 0.5 : 0), 0) })).filter((d) => d.s >= 2.5).sort((a, b) => b.s - a.s).slice(0, 5).map((d) => d.x) : [];
    const row = ({ m }) => `  ${pad(m.slug, 30)}${pad(m.category, 15)}${cut(m.title, 70)}`;
    const recent = list.filter((x) => x.m).slice(-4);
    return { data: { next: nextId(), categories: cats, near: near.map((x) => x.m.slug) }, text: [
      `next=${nextId()} pages=${list.length}`, 'categories: ' + cats.map(([k, n]) => `${k} ${n}`).join(' | '),
      'newest:', ...recent.map(row), ...(want.length ? [near.length ? 'closest to your idea (don\'t repeat them; read one with: lab read NNN):' : 'nothing close to your idea', ...near.map(row)] : [])].join('\n') };
  }

  // ------------------------------------------------------------ new
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function scaffold(slug, f) {
    if (!/^\d{3}-[a-z0-9]+(-[a-z0-9]+)*$/.test(slug || '')) throw new CliError('usage: lab new NNN-kebab-name --title="..." --category="..." --brief="..."');
    const id = slug.slice(0, 3);
    if (taken().has(id)) throw new CliError(`${id} is taken; the next free number is ${nextId()}`);
    const cats = categories(metas()).map(([k]) => k);
    if (!cats.includes(f.category)) throw new CliError(`--category must be one of: ${cats.join(', ')}`);
    for (const k of ['title', 'brief']) if (typeof f[k] !== 'string') throw new CliError(`--${k}="..." is needed`);
    const name = f.title.split(' — ')[0], hook = '__' + slug.split('-')[1];
    const meta = { id, slug, file: `lab/${slug}.html`, title: f.title, category: f.category, tags: ['TODO(lab)'], description: 'TODO(lab): what a visitor can do here, in plain words.', prompt: f.brief,
      qa: { methodology: ['TODO(lab): what the spec proves, and the independent oracle it uses.'], risks: ['TODO(lab): what is still not covered, or simplified.'], playwright: 'TODO(lab): an honest critique: what made this testable, and what the spec caught or missed.', coverage: ['TODO(lab)'] }, a11y: 'TODO(lab)' };
    const seed = f.seed ? `
  // Same seed, same page: thumbnails load ?seed=7.
  const SEED = (parseInt(new URLSearchParams(location.search).get('seed'), 10) >>> 0) || 1;
  const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const rand = mulberry32(SEED);
` : '';
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(f.title)}</title>
<meta name="description" content="TODO(lab): one or two sentences for search results.">
<style>
  /* TODO(lab): this page's own palette, type and layout. No two Lab pages look alike. */
  :root { --bg: #fff; --ink: #1c1c1c; --accent: #1f5fae; }
  [hidden] { display: none !important; }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body { color: var(--ink); background: var(--bg); font: 15px/1.55 "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif; overflow-x: hidden; }
  :focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
  button, input, select { font: inherit; color: inherit; }
  a.back { position: fixed; top: 10px; left: 10px; z-index: 40; background: var(--bg); color: var(--accent); border: 2px solid; border-radius: 8px; padding: 7px 12px; font: 700 13px/1 system-ui, sans-serif; text-decoration: none; }
  main { max-width: 1120px; margin: 0 auto; padding: 60px 16px 40px; }
  h1 { overflow-wrap: anywhere; }
  @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
</style>
</head>
<body>
<a class="back" href="../index.html#lab" data-testid="back-link">← Zac's Lab</a>
<main>
  <h1>${esc(name)}</h1>
  <p>TODO(lab): what this is.</p>
  <div aria-live="polite" data-testid="out"></div>
  <footer>Built by Zac Corbett · TODO(lab): one true detail about how it works</footer>
</main>
<script>
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
${seed}
  // ---- pure logic: no DOM, so the spec can check it against its own oracle ----

  // ---- render and wire up ----

  window.${hook} = {};
})();
</script>
</body>
</html>
`;
    const spec = `import { test, expect } from '@playwright/test';

const URL = '/lab/${slug}.html${f.seed ? '?seed=7' : ''}';

// ---- the oracle: worked out here, never by calling the page's own code ----

test.describe('${id} ${name.replace(/'/g, "\\'")}', () => {
  test('TODO(lab): what the first check proves', async ({ page }) => {
    await page.goto(URL);
    await expect(page.getByTestId('out')).toHaveText('TODO(lab)');
  });
});
`;
    const out = [[`lab/_meta/${id}.json`, JSON.stringify(meta, null, 2) + '\n'], [`lab/${slug}.html`, html], [`tests/lab/${slug}.spec.ts`, spec]];
    // The meta goes first and 'wx' refuses an existing file, so two agents can't both claim a number.
    for (const [file, text] of out) {
      try { fs.writeFileSync(at(file), text, { flag: 'wx' }); } catch (e) { throw new CliError(e.code === 'EEXIST' ? `${file} already exists; the next free number is ${nextId()}` : e.message); }
    }
    return { data: out.map((o) => o[0]), text: [...out.map((o) => 'wrote ' + o[0]), `hook: window.${hook}`, `replace every TODO(lab), then: lab check ${id}`].join('\n') };
  }

  // ------------------------------------------------------------ parts of a page
  function parts(file) {
    const html = read(file);
    let css = blank(html), js = blank(html), body = html;
    const put = (s, i, t) => s.slice(0, i) + t + s.slice(i + t.length);
    body = body.replace(/<!--[\s\S]*?-->/g, blank);
    for (const m of body.matchAll(/<(style|script)\b[^>]*>([\s\S]*?)<\/\1\s*>/g)) {
      const from = m.index + m[0].indexOf('>') + 1;
      if (m[1] === 'style') css = put(css, from, m[2]); else if (!/type=["'](application|text\/(?!java))/.test(m[0].slice(0, 80))) js = put(js, from, m[2]);
      body = put(body, from, blank(m[2]));
    }
    return { html, css: css.replace(/\/\*[\s\S]*?\*\//g, blank), js, code: js.replace(/^[ \t]*\/\/.*$/gm, blank), body };
  }
  const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].slice(1).map((m) => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '']));

  function readPage(id, f) {
    const p = pick(id);
    const m = has(p.meta) ? JSON.parse(read(p.meta)) : {};
    const { html, css } = parts(p.page);
    const cssLines = css.split('\n');
    const lines = html.split('\n');
    const from = Number(f.from) || 1;
    const out = from > 1 ? [] : [`${p.page} (${lines.length} lines, CSS left out)  ${p.spec}${has(p.spec) ? '' : ' MISSING'}`, `title: ${m.title}  [${m.category}]`, `brief: ${m.prompt}`, 'claims:', ...[].concat((m.qa || {}).methodology || []).map((x) => '- ' + x), ...[].concat((m.qa || {}).risks || []).map((x) => '- admits: ' + x), ''];
    let size = out.join('\n').length, n = from - 1;
    // Shell output is cut at 30,000 characters, so stop before that and say how to go on.
    for (; n < lines.length; n++) {
      if (cssLines[n].trim() || !lines[n].trim() || /^\s*(<\/?(html|head|body|style|script)>|<!doctype|<meta charset)/i.test(lines[n])) continue;
      const row = `${n + 1} ${lines[n]}`;
      if (size + row.length > 27500) break;
      out.push(row); size += row.length + 1;
    }
    if (n < lines.length) out.push(`(more: lab read ${p.id} --from=${n + 1})`);
    return { data: { ...p, lines: lines.length }, text: out.join('\n') };
  }

  // ------------------------------------------------------------ check
  const FIELDS = ['id', 'slug', 'file', 'title', 'category', 'tags', 'description', 'prompt', 'a11y'];
  function check(id, list) {
    const p = pick(id);
    const fail = [], look = [];
    const F = (where, why) => fail.push(`${where} ${why}`);
    const L = (where, why) => look.push(`${where} ${why}`);
    const { html, css, js, code, body } = parts(p.page);
    const P = (i) => `${p.page}:${lineOf(html, i)}`;
    const tag = (re) => { const m = body.match(re); return m ? attrs(m[0]) : null; };

    // the page
    if (!/^en/.test((tag(/<html\b[^>]*>/i) || {}).lang || '')) F(p.page, '<html> needs lang="en"');
    const title = (body.match(/<title>([\s\S]*?)<\/title>/i) || [])[1];
    if (!/\S/.test(title || '')) F(p.page, 'has no <title>');
    const metaTags = [...body.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)].map((m) => attrs(m[0]));
    if (!/\S{10,}/.test((metaTags.find((a) => a.name === 'description') || {}).content || '')) F(p.page, 'meta description is missing, or has no word of 10+ letters (the smoke test matches /\\S{10,}/)');
    if (!metaTags.some((a) => a.name === 'viewport')) F(p.page, 'has no viewport meta');
    const back = [...body.matchAll(/<a\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)].map((m) => attrs(m[0])).filter((a) => a['data-testid'] === 'back-link');
    if (back.length !== 1 || back[0].href !== '../index.html#lab') F(p.page, `needs exactly one <a href="../index.html#lab" data-testid="back-link">; found ${back.length}`);
    for (const m of body.matchAll(/<(script|img|iframe|link|audio|video|source|embed|object|use|image)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
      const a = attrs(m[0]);
      const url = [a.src, a.poster, a.data, a.srcset, m[1].toLowerCase() === 'a' ? '' : a.href].find((u) => /^\s*(https?:)?\/\//.test(u || ''));
      if (url && !(m[1].toLowerCase() === 'link' && /canonical/.test(a.rel || ''))) F(P(m.index), `loads an external file: ${cut(url, 70)}`);
    }
    for (const m of css.matchAll(/(?:url\(\s*["']?|@import\s+["']?)(?:https?:)?\/\/[^"')\s]+/g)) F(P(m.index), `CSS loads an external file: ${cut(m[0], 70)}`);
    for (const m of code.matchAll(/\b(?:fetch|import|importScripts|WebSocket|EventSource|sendBeacon)\(\s*["'`](?:https?:|wss?:)?\/\/[^"'`]+/g)) F(P(m.index), `script calls an external address: ${cut(m[0], 70)}`);
    const seen = {};
    for (const m of body.matchAll(/<[a-z][\w-]*\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) { const i = attrs(m[0]).id; if (i && seen[i]) F(P(m.index), `id "${i}" is used twice (first on line ${seen[i]})`); else if (i) seen[i] = lineOf(html, m.index); }
    if (!/window\.__\w+\s*=/.test(code)) L(p.page, 'exposes no window.__name hook, so the spec can only check the logic through the UI');

    // metadata
    const own = list.find((x) => x.id === p.id);
    const m = own && own.m;
    if (!m) F(p.meta, own ? `is not valid JSON: ${own.error}` : 'is missing');
    else {
      const gone = FIELDS.filter((k) => !(Array.isArray(m[k]) ? m[k].length : m[k])).concat(['methodology', 'risks', 'playwright', 'coverage'].filter((k) => !((m.qa || {})[k] || []).length).map((k) => 'qa.' + k));
      if (gone.length) F(p.meta, `is missing: ${gone.join(', ')}`);
      if (m.id !== p.id || m.slug !== p.slug || m.file !== p.page) F(p.meta, `id, slug and file must be "${p.id}", "${p.slug}", "${p.page}"`);
      const cats = categories(list, p.id).map(([k]) => k);
      if (!cats.includes(m.category)) F(p.meta, `category "${m.category}" is new; use one of: ${cats.join(', ')}`);
    }
    if (!has(`lab/thumbs/${p.id}.jpg`)) L(`lab/thumbs/${p.id}.jpg`, `is missing; with npm run serve up: npm run thumbs -- ${p.id}`);

    // the spec: scripts/build-data.mjs counts tests with a regex, and CI compares that with Playwright's own count
    let tests = 0, skips = 0;
    if (!has(p.spec)) F(p.spec, 'is missing');
    else {
      const src = read(p.spec);
      const lines = src.split('\n');
      const S = (i) => `${p.spec}:${i + 1}`;
      const titles = {};
      if (!src.includes(`/${p.page}`)) F(p.spec, `never opens /${p.page}`);
      let depth = [];
      lines.forEach((l, i) => {
        if (!l.trim() || /^\s*(\/\/|\*|\/\*)/.test(l)) return;
        const ind = l.match(/^\s*/)[0].length;
        depth = depth.filter((d) => d.ind < ind);
        const loop = /\bfor\s*\(|\.(forEach|map)\(/;
        const t = l.match(/^\s*test\(\s*(['"`])((?:\\.|(?!\1).)*)/);
        if (t) {
          tests++;
          if (depth.some((d) => loop.test(d.l)) || (t[1] === '`' && t[2].includes('${'))) F(S(i), 'test made in a loop: build-data counts it once, so the homepage count will be wrong');
          if (titles[t[2]]) F(S(i), `same test title as line ${titles[t[2]]}; Playwright refuses duplicates`);
          titles[t[2]] = i + 1;
        } else if (/^\s*(?:for\s*\(.*\)|.*\.(?:forEach|map)\(.*)\s*\{?\s*test\(\s*['"`]/.test(l) || /^\s*(it|test)\(\s*[\w(]/.test(l)) F(S(i), 'test( is not a literal line starting test(\'..., so build-data will not count it');
        if (/^\s*(test|test\.describe)\.(only|fixme|fail|skip|slow)\b/.test(l) || /[;{]\s*test\.skip\(/.test(l)) {
          if (/test\.skip\(\s*isMobile\b/.test(l)) skips++; else if (!/\.slow\b/.test(l)) F(S(i), `only test.skip(isMobile, ...) is counted; found: ${cut(l.trim(), 60)}`);
        }
        if (/waitForTimeout\(/.test(l)) L(S(i), 'waitForTimeout used to wait: wait for what the user would see');
        if (/expect(?:\.soft)?\(\s*\(?await [^;]*\.(textContent|innerText|inputValue|isVisible|isHidden|isEnabled|isChecked|getAttribute|count)\(\)/.test(l)) L(S(i), 'one-shot read inside expect(): it races the page unless a web-first assertion came just before');
        depth.push({ ind, l });
      });
      if (!tests) F(p.spec, 'has no line that starts with test(\'...');
      const clock = /page\.clock|manual\(|frames\(/.test(src);
      if (!clock && /\bset(Timeout|Interval)\(/.test(code)) { const i = code.search(/\bset(Timeout|Interval)\(/); L(P(i), 'page runs on real timers and the spec never uses page.clock'); }
    }

    // flake patterns that caused real CI failures here
    for (const x of code.matchAll(/addEventListener\(\s*['"]close['"]|\.onclose\s*=/g)) L(P(x.index), 'dialog close handler: it runs as a later task, so state must change on the form\'s submit');
    if (/Math\.random\(/.test(code) && !/get\(\s*['"]seed['"]\s*\)|[?&]seed=/.test(js)) L(P(code.indexOf('Math.random(')), 'Math.random with no ?seed=: fine for sound, not for anything drawn or tested');
    if (/\.hidden\s*=|\.close\(\)|classList\.(add|toggle)\(\s*['"](hidden|is-hidden)/.test(code) && !/\.focus\(/.test(code)) L(P(code.search(/\.hidden\s*=|\.close\(\)|classList/)), 'hides things but never moves focus');
    if (/localStorage\.setItem/.test(code) && /setTimeout\([^)]*(save|persist|store|write)/i.test(code) && !/pagehide|visibilitychange/.test(code)) L(P(code.indexOf('localStorage.setItem')), 'delayed save is not flushed on pagehide/visibilitychange');

    // layout that Linux fonts could break
    const narrow = [];
    for (const r of css.trimEnd().matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = r[1].trim().replace(/\s+/g, ' ');
      const i = r.index + r[1].search(/\S/);
      const px = [...r[2].matchAll(/(?:^|[;\s])(min-|max-)?(width|height)\s*:\s*(\d+(?:\.\d+)?)px/g)];
      if (/(^|[\s,>.#])(button|btn|input|select|a|chip|tab|key|swatch|dot|pad)\b/i.test(sel) && !/::|svg|[\s>](span|i|em|b)$/.test(sel)) for (const [, mm, k, v] of px) if (mm !== 'max-' && +v < 24 && +v > 4) narrow.push(`${lineOf(html, i)} ${cut(sel, 40)} ${mm || ''}${k} ${v}px`);
      if (/(^|[\s,.])(sr|sr-only|vh|visually-hidden)\b|::(before|after)/.test(sel)) continue;
      if (/white-space\s*:\s*nowrap/.test(r[2]) && !/text-overflow|overflow(-x)?\s*:\s*(auto|scroll)/.test(r[2])) narrow.push(`${lineOf(html, i)} ${cut(sel, 40)} nowrap`);
    }
    if (narrow.length) L(p.page, `check with wide fonts: ${narrow.slice(0, 8).join('; ')}${narrow.length > 8 ? `; +${narrow.length - 8} more` : ''}`);

    for (const f of [p.page, p.meta, p.spec]) if (has(f)) { const n = read(f).split('TODO(lab)').length - 1; if (n) F(f, `${n} TODO(lab) left from the scaffold`); }
    return { ...p, tests, skips, fail, look };
  }

  // Runs the real scripts/build-data.mjs with its file writes caught, so nothing on disk changes.
  function staleness() {
    const src = read('scripts/build-data.mjs');
    const im = src.match(/import\s*\{([^}]*)\bwriteFile\b([^}]*)\}\s*from\s*['"]node:fs\/promises['"];?/);
    if (!im) throw new CliError('scripts/build-data.mjs no longer imports writeFile the way `lab check` expects; update staleness() in bin/lib/project.cjs');
    const code = src.replace(im[0], `import {${(im[1] + im[2]).replace(/,\s*,/, ',')}} from 'node:fs/promises'; const OUT = {}; const writeFile = async (f, t) => { OUT[f] = t; };`).replace(/^console\.log\(.*$/gm, '') + '\nprocess.stdout.write(JSON.stringify(OUT));\n';
    const r = cp.spawnSync(process.execPath, ['--input-type=module', '-'], { cwd: ROOT, input: code, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.status !== 0) return { fail: ['build:data throws: ' + cut((r.stderr.match(/^Error: (.*)$/m) || [0, r.stderr.trim().split('\n').pop()])[1], 200)] };
    const out = JSON.parse(r.stdout);
    const load = (t) => { const w = {}; new Function('window', t)(w); return w; };
    const now = load(out['data/projects.js']);
    const stale = Object.keys(out).filter((f) => !has(f) || read(f) !== out[f].replace(/\r\n/g, '\n'));
    if (!stale.length) return { fail: [], suite: now.SUITE };
    const old = has('data/projects.js') ? load(read('data/projects.js')) : { PROJECTS: [] };
    const was = Object.fromEntries((old.PROJECTS || []).map((p) => [p.id, JSON.stringify(p)]));
    const diff = now.PROJECTS.filter((p) => was[p.id] !== JSON.stringify(p)).map((p) => p.id);
    return { fail: [`${stale.join(' and ')} stale (changed: ${cut(diff.join(', ') || 'totals only', 80)}); run: npm run build:data`], suite: now.SUITE };
  }

  function checkAll(ids, f) {
    const list = metas();
    if (!ids.length) throw new CliError('which page? lab check NNN, or lab check all');
    const every = ids[0] === 'all';
    const rows = (every ? list.map((x) => x.id) : ids).map((id) => check(id, list));
    const build = staleness();
    if (build.fail.length || rows.some((r) => r.fail.length)) process.exitCode = 1;
    const text = rows.filter((r) => !every || r.fail.length).flatMap((r) => [`${r.slug}: ${r.fail.length ? r.fail.length + ' FAIL' : 'contract PASS'}  tests=${r.tests} (x2 projects${r.skips ? `, ${r.skips} skipped` : ''})`, ...r.fail.map((x) => '  FAIL ' + x), ...(f.brief || every ? [] : r.look.map((x) => '  look ' + x))]);
    if (every) text.unshift(`${rows.length} pages, ${rows.filter((r) => r.fail.length).length} with failures`);
    text.push(build.fail.length ? 'FAIL ' + build.fail.join('; ') : `build-data: up to date (suite ${build.suite.total} tests)`);
    return { data: { pages: rows, build }, text: text.join('\n') };
  }

  // ------------------------------------------------------------ verify
  function verify(ids, f) {
    const pw = 'node_modules/@playwright/test/cli.js';
    // The name on disk, not the one typed: from a lowercase "Github" path Playwright loads twice and finds 0 tests.
    const dir = fs.realpathSync.native(ROOT);
    const pages = ids.length ? ids.map(pick) : [pick()];
    if (dir.split(/[\\/]/).includes('Github')) throw new CliError('this folder resolves to a lowercase "Github" path, where Playwright finds 0 tests; run from C:/Users/Z/Documents/GitHub/Master_List');
    if (!has(pw)) throw new CliError('Playwright is not installed here (no node_modules/@playwright/test), so nothing was run; install it with: npm ci');
    const repeat = f.repeat === undefined ? 5 : Number(f.repeat);
    if (!(repeat >= 1)) throw new CliError('--repeat must be 1 or more');
    const more = f.project ? [`--project=${f.project}`] : [];
    const out = [], data = [];
    for (const p of pages) {
      for (const [name, args] of [['smoke', ['tests/site/lab-smoke.spec.ts', '-g', `Lab ${p.id} `]], [`spec x${repeat}`, [p.spec, `--repeat-each=${repeat}`]]]) {
        const r = cp.spawnSync(process.execPath, [path.join(dir, pw), 'test', ...args, '--workers=1', '--reporter=list', ...more], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
        const log = `${r.stdout || ''}\n${r.stderr || ''}`.replace(/\x1b\[[0-9;]*m/g, '');
        const n = (k) => Number((log.match(new RegExp(`^\\s*(\\d+) ${k}\\b`, 'm')) || [0, 0])[1]);
        const c = { passed: n('passed'), failed: n('failed'), flaky: n('flaky'), skipped: n('skipped') };
        const ok = r.status === 0 && c.passed > 0;
        data.push({ id: p.id, name, ok, ...c });
        out.push(`${p.id} ${name}: ${ok ? 'PASS' : 'FAIL'} ${c.passed} passed, ${c.failed} failed, ${c.flaky} flaky, ${c.skipped} skipped`);
        if (!ok) {
          const file = path.join(require('os').tmpdir(), `lab-verify-${p.id}-${name.split(' ')[0]}.log`);
          fs.writeFileSync(file, log);
          process.exitCode = 1;
          const lines = log.split('\n');
          const bad = lines.filter((l) => /^\s*\d+\) |^\s*(Error|Expected|Received|Locator)\b|›.*\.spec\.ts:\d+/.test(l) && !/^\s*(ok|✓|-)\s/.test(l));
          out.push(...[...new Set(bad.length ? bad : lines.filter((l) => l.trim()))].slice(0, 16).map((l) => '  ' + cut(l.trim(), 200)), `  log=${file}`);
        }
      }
    }
    return { data, text: out.join('\n') };
  }

  cmd('lab', 'Lab pages: next number, scaffold, read, check, eval, verify', USAGE, ([sub, ...rest], f) => {
    if (sub === 'next') return next(rest);
    if (sub === 'new') return scaffold(rest[0], f);
    if (sub === 'read') return readPage(rest[0], f);
    if (sub === 'check') return checkAll(rest, f);
    if (sub === 'verify') return verify(rest, f);
    if (sub === 'eval') return evalPage(rest, f);
    throw new CliError(`usage:\n  ${USAGE}`);
  });

  // ------------------------------------------------------------ eval: the page's script on a stand-in DOM
  // No layout, no canvas pixels, no sound. Good for the maths and what the page writes; not a browser.
  const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
  const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, '\u00a0').replace(/&middot;/g, '·').replace(/&times;/g, '×').replace(/&(m|n)dash;/g, (_, k) => (k === 'm' ? '—' : '–')).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
  // Answers any property with something callable that answers the same way: canvas contexts, audio nodes.
  const anything = (over = {}) => { const f = function () { return p; }; const p = new Proxy(f, { get: (t, k) => (k in over ? over[k] : k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator || k === 'then' ? undefined : (over[k] = anything())), set: (t, k, v) => { over[k] = v; return true; }, apply: () => p, construct: () => anything() }); return p; };

  function makeDom() {
    const kebab = (k) => k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
    let doc;
    class Ev { constructor(type, o = {}) { Object.assign(this, { bubbles: false, detail: null, pointerId: 1, button: 0, clientX: 0, clientY: 0, key: '', ...o, type, defaultPrevented: false }); } preventDefault() { this.defaultPrevented = true; } stopPropagation() { this.stop = true; } stopImmediatePropagation() { this.stop = true; } getModifierState() { return false; } }
    class Target {
      constructor() { this.L = {}; }
      addEventListener(t, f, o) { if (f) (this.L[t] ??= []).push({ f, once: o && o.once }); }
      removeEventListener(t, f) { this.L[t] = (this.L[t] || []).filter((x) => x.f !== f); }
      dispatchEvent(e) {
        if (!('target' in e) || !e.target) e.target = this;
        for (let n = this; n; n = e.bubbles && !e.stop ? n.parentNode || (n === doc ? doc.defaultView : null) : null) {
          e.currentTarget = n;
          const on = n['on' + e.type]; if (typeof on === 'function' && on.call(n, e) === false) e.defaultPrevented = true;
          for (const x of [...((n.L || {})[e.type] || [])]) { if (x.once) n.removeEventListener(e.type, x.f); typeof x.f === 'function' ? x.f.call(n, e) : x.f.handleEvent(e); }
        }
        return !e.defaultPrevented;
      }
    }
    class Text { constructor(t) { this.data = t; this.nodeType = 3; } get textContent() { return this.data; } set textContent(v) { this.data = String(v); } remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((x) => x !== this); this.parentNode = null; } cloneNode() { return new Text(this.data); } }
    class El extends Target {
      constructor(tag) {
        super(); this.localName = tag.toLowerCase(); this.tagName = this.nodeName = tag.toUpperCase(); this.nodeType = 1; this.a = {}; this.childNodes = []; this.parentNode = null; this.isConnected = true;
        Object.assign(this, { scrollTop: 0, scrollLeft: 0, scrollWidth: 300, scrollHeight: 150, clientWidth: 300, clientHeight: 150, offsetWidth: 300, offsetHeight: 150, offsetLeft: 0, offsetTop: 0 });
        const css = {}; this.style = new Proxy(css, { get: (t, k) => (k === 'setProperty' ? (n, v) => { t[n] = String(v); } : k === 'removeProperty' ? (n) => { delete t[n]; } : k === 'getPropertyValue' ? (n) => t[n] || '' : t[k] ?? ''), set: (t, k, v) => { t[k] = String(v); return true; } });
        const el = this;
        this.dataset = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? el.a['data-' + kebab(k)] : undefined), set: (_, k, v) => { el.a['data-' + kebab(k)] = String(v); return true; }, has: (_, k) => 'data-' + kebab(k) in el.a, deleteProperty: (_, k) => delete el.a['data-' + kebab(k)], ownKeys: () => Object.keys(el.a).filter((k) => k.startsWith('data-')).map((k) => k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
        const cls = () => (el.a.class || '').split(/\s+/).filter(Boolean);
        this.classList = { add: (...c) => { el.a.class = [...new Set([...cls(), ...c])].join(' '); }, remove: (...c) => { el.a.class = cls().filter((x) => !c.includes(x)).join(' '); }, contains: (c) => cls().includes(c), toggle(c, on = !cls().includes(c)) { this[on ? 'add' : 'remove'](c); return !!on; }, replace(x, y) { this.remove(x); this.add(y); }, forEach: (f) => cls().forEach(f), get length() { return cls().length; }, [Symbol.iterator]: () => cls()[Symbol.iterator]() };
      }
      getAttribute(k) { return this.a[k.toLowerCase()] ?? null; } setAttribute(k, v) { this.a[k.toLowerCase()] = String(v); } setAttributeNS(_, k, v) { this.setAttribute(k, v); } getAttributeNS(_, k) { return this.getAttribute(k); } hasAttribute(k) { return k.toLowerCase() in this.a; } removeAttribute(k) { delete this.a[k.toLowerCase()]; } toggleAttribute(k, on = !(k in this.a)) { if (on) this.a[k] = ''; else delete this.a[k]; return on; } getAttributeNames() { return Object.keys(this.a); }
      get attributes() { return Object.entries(this.a).map(([name, value]) => ({ name, value })); }
      get className() { return this.a.class || ''; } set className(v) { this.a.class = String(v); }
      get children() { return this.childNodes.filter((n) => n.nodeType === 1); } get childElementCount() { return this.children.length; } get firstElementChild() { return this.children[0] || null; } get lastElementChild() { return this.children.at(-1) || null; } get firstChild() { return this.childNodes[0] || null; } get lastChild() { return this.childNodes.at(-1) || null; } get parentElement() { return this.parentNode; }
      sib(d) { const s = this.parentNode ? this.parentNode.children : []; return s[s.indexOf(this) + d] || null; } get nextElementSibling() { return this.sib(1); } get previousElementSibling() { return this.sib(-1); }
      node(x) { return x && typeof x === 'object' && x.nodeType ? x : new Text(String(x)); }
      insertAt(i, xs) { for (const x0 of xs) { const x = this.node(x0); const kids = x.localName === '#fragment' ? [...x.childNodes] : [x]; for (const k of kids) { if (k.parentNode) { const j = k.parentNode.childNodes.indexOf(k); if (k.parentNode === this && j < i) i--; k.parentNode.childNodes.splice(j, 1); } k.parentNode = this; this.childNodes.splice(i++, 0, k); } } }
      append(...x) { this.insertAt(this.childNodes.length, x); } prepend(...x) { this.insertAt(0, x); } appendChild(x) { this.append(x); return x; } insertBefore(x, r) { this.insertAt(r ? this.childNodes.indexOf(r) : this.childNodes.length, [x]); return x; } removeChild(x) { x.remove(); return x; } replaceChildren(...x) { this.childNodes = []; this.append(...x); } before(...x) { this.parentNode.insertAt(this.parentNode.childNodes.indexOf(this), x); } after(...x) { this.parentNode.insertAt(this.parentNode.childNodes.indexOf(this) + 1, x); } replaceWith(...x) { this.before(...x); this.remove(); } replaceChild(n, o) { o.before ? o.before(n) : this.insertBefore(n, o); o.remove(); return o; }
      remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((x) => x !== this); this.parentNode = null; }
      cloneNode(deep) { const c = new El(this.localName); Object.assign(c.a, this.a); if (deep) this.childNodes.forEach((n) => c.appendChild(n.cloneNode(true))); return c; }
      get textContent() { return this.childNodes.map((n) => n.textContent).join(''); } set textContent(v) { this.childNodes = v === '' || v == null ? [] : [new Text(String(v))]; this.childNodes.forEach((n) => { n.parentNode = this; }); } get innerText() { return this.textContent; } set innerText(v) { this.textContent = v; }
      get innerHTML() { return this.childNodes.map((n) => (n.nodeType === 3 ? esc(n.data) : n.outerHTML)).join(''); } set innerHTML(v) { this.childNodes = []; parse(String(v), this); }
      get outerHTML() { return `<${this.localName}${Object.entries(this.a).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}>${VOID.test(this.localName) ? '' : this.innerHTML + `</${this.localName}>`}`; }
      insertAdjacentHTML(w, h) { const t = new El('#fragment'); parse(String(h), t); ({ beforeend: () => this.append(t), afterbegin: () => this.prepend(t), beforebegin: () => this.before(t), afterend: () => this.after(t) })[w](); } insertAdjacentElement(w, e) { ({ beforeend: () => this.append(e), afterbegin: () => this.prepend(e), beforebegin: () => this.before(e), afterend: () => this.after(e) })[w](); return e; }
      all() { return this.children.flatMap((c) => [c, ...c.all()]); }
      matches(s) { return match(this, s); } closest(s) { for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (match(n, s)) return n; return null; } querySelectorAll(s) { return this.all().filter((e) => match(e, s)); } querySelector(s) { return this.all().find((e) => match(e, s)) || null; } getElementsByTagName(t) { return this.querySelectorAll(t); } getElementsByClassName(c) { return this.querySelectorAll('.' + c); } contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
      get options() { return this.querySelectorAll('option'); } get selectedIndex() { return this.options.findIndex((o) => o.value === this.value); } set selectedIndex(i) { this.value = this.options[i] ? this.options[i].value : ''; } get selectedOptions() { return this.options.filter((o) => o.value === this.value); }
      get value() { if (this.v !== undefined && !(this.localName === 'select' && !this.options.some((o) => o.value === this.v))) return this.v; if (this.localName === 'select') { const o = this.options.find((x) => 'selected' in x.a) || this.options[0]; return o ? o.value : ''; } if (this.localName === 'textarea') return this.textContent; if (this.localName === 'option') return this.a.value ?? this.textContent; return this.a.value ?? (/checkbox|radio/.test(this.a.type || '') ? 'on' : this.a.type === 'range' ? String(((+(this.a.min || 0)) + (+(this.a.max || 100))) / 2) : ''); }
      set value(x) { this.v = String(x); if (this.a.type === 'number' && !isFinite(parseFloat(this.v))) this.v = ''; if (this.localName === 'option') this.a.value = this.v; } get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); } set valueAsNumber(n) { this.value = n; }
      get checked() { return this.c ?? 'checked' in this.a; } set checked(b) { this.c = !!b; if (b && this.a.type === 'radio' && doc) doc.querySelectorAll('input').forEach((x) => { if (x !== this && x.a.type === 'radio' && x.a.name === this.a.name) x.c = false; }); } get selected() { return this.parentNode ? this.parentNode.value === this.value : 'selected' in this.a; } set selected(b) { if (b && this.parentNode) this.parentNode.value = this.value; }
      get elements() { const l = this.querySelectorAll('input,select,textarea,button'); l.forEach((e) => { if (e.a.name && !(e.a.name in l)) l[e.a.name] = e; }); return l; } get form() { return this.closest('form'); } get labels() { return doc.querySelectorAll('label').filter((l) => l.a.for === this.a.id); } get content() { return this; }
      focus() { doc.activeElement = this; this.dispatchEvent(new Ev('focus')); } blur() { doc.activeElement = doc.body; } click() { if (this.disabled) return; if (this.a.type === 'checkbox') this.checked = !this.checked; else if (this.a.type === 'radio') this.checked = true; const ok = this.dispatchEvent(new Ev('click', { bubbles: true })); if (/checkbox|radio/.test(this.a.type || '')) { this.dispatchEvent(new Ev('input', { bubbles: true })); this.dispatchEvent(new Ev('change', { bubbles: true })); } else if (ok && this.form && (this.a.type === 'submit' || (this.localName === 'button' && !this.a.type))) this.form.requestSubmit(this); } requestSubmit(b) { const ok = this.dispatchEvent(new Ev('submit', { bubbles: true, submitter: b })); if (ok && this.a.method === 'dialog') { const d = this.closest('dialog'); if (d) d.close(b && b.value); } } submit() {} reset() { this.elements.forEach((e) => { e.v = e.c = undefined; }); this.dispatchEvent(new Ev('reset')); } select() {} setSelectionRange() {} checkValidity() { return true; } reportValidity() { return true; } setCustomValidity() {} get validity() { return { valid: true }; }
      showModal() { this.a.open = ''; } show() { this.a.open = ''; } close(v) { if (v !== undefined) this.returnValue = v; delete this.a.open; this.dispatchEvent(new Ev('close')); }
      getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 150, width: 300, height: 150 }; } getClientRects() { return [this.getBoundingClientRect()]; } scrollIntoView() {} scrollTo() {} scrollBy() {} setPointerCapture() {} releasePointerCapture() {} hasPointerCapture() { return false; } animate() { return { finished: Promise.resolve(), cancel() {}, pause() {}, play() {} }; } getAnimations() { return []; } attachShadow() { return new El('#shadow'); }
      getContext() { return (this.ctx ??= anything({ canvas: this, measureText: (t) => ({ width: String(t).length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }), getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), isPointInPath: () => false, isPointInStroke: () => false })); } toDataURL() { return 'data:,'; } toBlob(f) { f({ size: 0 }); }
      getTotalLength() { return 100; } getComputedTextLength() { return this.textContent.length * 8; } getSubStringLength(i, n) { return n * 8; } getPointAtLength(d) { return { x: d, y: 0 }; } getBBox() { return this.getBoundingClientRect(); } getScreenCTM() { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse() { return this; } }; } createSVGPoint() { return { x: 0, y: 0, matrixTransform() { return this; } }; } play() { return Promise.resolve(); } pause() {} load() {}
    }
    for (const k of ['id', 'name', 'type', 'href', 'src', 'title', 'placeholder', 'min', 'max', 'step', 'htmlFor', 'alt', 'lang', 'role', 'download']) Object.defineProperty(El.prototype, k, { get() { return this.a[k === 'htmlFor' ? 'for' : k] ?? ''; }, set(v) { this.a[k === 'htmlFor' ? 'for' : k] = String(v); }, configurable: true });
    for (const k of ['hidden', 'disabled', 'open', 'readOnly', 'required', 'inert']) Object.defineProperty(El.prototype, k, { get() { return k.toLowerCase() in this.a; }, set(v) { this.toggleAttribute(k.toLowerCase(), !!v); }, configurable: true });
    for (const k of ['width', 'height']) Object.defineProperty(El.prototype, k, { get() { return Number(this.a[k]) || (k === 'width' ? 300 : 150); }, set(v) { this.a[k] = String(Math.floor(v)); }, configurable: true });
    for (const k of ['ariaLabel', 'ariaPressed', 'ariaExpanded', 'ariaHidden', 'tabIndex']) Object.defineProperty(El.prototype, k, { get() { return this.a[k === 'tabIndex' ? 'tabindex' : kebab(k)] ?? null; }, set(v) { this.a[k === 'tabIndex' ? 'tabindex' : kebab(k)] = String(v); }, configurable: true });

    function parse(html, root) {
      const stack = [root];
      for (const m of html.matchAll(/<!--[\s\S]*?-->|<!doctype[^>]*>|<(script|style|textarea|title)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/\1\s*>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</gi)) {
        const top = stack.at(-1);
        const make = (t, at) => { const e = new El(t); for (const [k, v] of Object.entries(attrs(`<x ${at}`))) e.a[k] = unesc(v); (e.a.style || '').split(';').forEach((d) => { const i = d.indexOf(':'); if (i > 0) e.style[d.slice(0, i).trim()] = d.slice(i + 1).trim(); }); return e; };
        if (m[1]) { const e = make(m[1], m[2]); if (m[3]) e.textContent = /script|style/i.test(m[1]) ? m[3] : unesc(m[3]); top.appendChild(e); }
        else if (m[5]) {
          const t = m[5].toLowerCase();
          if (m[4]) { const i = stack.findLastIndex((e, j) => j > 0 && e.localName === t); if (i > 0) stack.length = i; }
          else { if (/^(li|option|tr|td|th|p|dt|dd)$/.test(t) && top.localName === t && stack.length > 1) stack.pop(); const e = make(m[5], m[6]); stack.at(-1).appendChild(e); if (!VOID.test(t) && !/\/\s*$/.test(m[6])) stack.push(e); }
        } else if (!m[0].startsWith('<!')) top.append(unesc(m[0]));
      }
    }
    const cache = {};
    function compile(s) {
      return cache[s] ??= s.split(/,(?![^([]*[)\]])/).map((one) => {
        const seq = []; let rest = one.trim(), comb = '';
        while (rest) {
          const m = rest.match(/^(?:[\w-]+|\*)?(?:#[\w-]+|\.[\w-]+|\[[^\]]+\]|::?[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?)*/)[0];
          if (!m) throw new Error('selector not supported by lab eval: ' + s);
          seq.push({ comb, tag: (m.match(/^[\w-]+/) || [''])[0].toLowerCase(), tests: [...m.replace(/^[\w-]+|^\*/, '').matchAll(/#([\w-]+)|\.([\w-]+)|\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*["']?([^"'\]]*)["']?\s*)?\]|::?([\w-]+)(?:\(((?:[^()]|\([^()]*\))*)\))?/g)] });
          rest = rest.slice(m.length); const c = rest.match(/^\s*([>+~])?\s*/); comb = c[1] || ' '; rest = rest.slice(c[0].length);
        }
        return seq;
      });
    }
    const PSEUDO = { not: (e, x) => !match(e, x), is: (e, x) => match(e, x), where: (e, x) => match(e, x), checked: (e) => e.checked || e.selected === true && e.localName === 'option', disabled: (e) => e.disabled, enabled: (e) => !e.disabled, 'first-child': (e) => !e.previousElementSibling, 'last-child': (e) => !e.nextElementSibling, 'nth-child': (e, x) => { const n = e.parentNode.children.indexOf(e) + 1; return x === 'odd' ? n % 2 === 1 : x === 'even' ? n % 2 === 0 : n === +x; }, focus: (e) => doc.activeElement === e, scope: () => true, empty: (e) => !e.childNodes.length };
    const simple = (e, c) => (!c.tag || e.localName === c.tag) && c.tests.every(([, id, cl, at, op, v, ps, arg]) => (id ? e.a.id === id : cl ? e.classList.contains(cl) : ps ? (PSEUDO[ps] || (() => false))(e, arg) : at && (() => { const x = e.a[at.toLowerCase()]; if (x === undefined) return false; return !op || (op === '=' ? x === v : op === '^=' ? x.startsWith(v) : op === '$=' ? x.endsWith(v) : op === '*=' ? x.includes(v) : x.split(/\s+|-/).includes(v)); })()));
    function match(e, s) {
      const go = (n, seq, i) => { if (!n || n.nodeType !== 1 || !simple(n, seq[i])) return false; if (!i) return true; const c = seq[i].comb; if (c === '>') return go(n.parentNode, seq, i - 1); if (c === '+') return go(n.previousElementSibling, seq, i - 1); if (c === '~') { for (let x = n.previousElementSibling; x; x = x.previousElementSibling) if (go(x, seq, i - 1)) return true; return false; } for (let x = n.parentNode; x; x = x.parentNode) if (go(x, seq, i - 1)) return true; return false; };
      return compile(String(s)).some((seq) => go(e, seq, seq.length - 1));
    }
    return { El, Ev, Target, Text, parse, setDoc: (d) => { doc = d; } };
  }

  function evalPage([id, ...code], f) {
    const p = pick(id);
    if (f.file && !fs.existsSync(path.resolve(String(f.file)))) throw new CliError(`no such file: ${f.file}`);
    const probe = f.file ? fs.readFileSync(path.resolve(f.file), 'utf8') : code.join(' ');
    if (!probe) throw new CliError('usage: lab eval NNN "<js>"   helpers: set(testid, value) click(testid) text(testid) press(key) tick(ms), and the spec\'s own top-level functions');
    const { El, Ev, Target, Text, parse, setDoc } = makeDom();
    process.on('unhandledRejection', (e) => process.stderr.write(`page promise rejected: ${e && e.message}\n`));
    const doc = new El('#document'); setDoc(doc);
    parse(read(p.page), doc);
    const q = (s) => doc.querySelector(s);
    Object.assign(doc, { nodeType: 9, documentElement: q('html'), body: q('body'), head: q('head'), activeElement: q('body'), readyState: 'complete', visibilityState: 'visible', cookie: '', fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]) }, createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), createTextNode: (t) => new Text(String(t)), createRange: () => anything({ getBoundingClientRect: () => doc.body.getBoundingClientRect(), getClientRects: () => [doc.body.getBoundingClientRect()] }), createDocumentFragment: () => new El('#fragment'), getElementById: (i) => doc.all().find((e) => e.a.id === i) || null, elementFromPoint: () => null, hasFocus: () => true, execCommand: () => true });
    let now = 0, n = 0, queue = [];
    const timer = (every) => (fn, ms = 0, ...a) => { queue.push({ id: ++n, at: now + Math.max(+ms || 0, every ? 1 : 0), fn, a, every: every ? Math.max(+ms || 0, 1) : 0 }); return n; };
    const clear = (i) => { queue = queue.filter((t) => t.id !== i); };
    const tick = (ms) => { const end = now + ms; for (;;) { const t = queue.filter((x) => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t) break; now = Math.max(now, t.at); if (t.every) t.at += t.every; else clear(t.id); if (typeof t.fn === 'function') t.fn(...t.a); } now = end; };
    const store = () => { const s = {}; return { getItem: (k) => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: (k) => { delete s[k]; }, clear: () => { for (const k in s) delete s[k]; }, key: (i) => Object.keys(s)[i] ?? null, get length() { return Object.keys(s).length; } }; };
    const win = new Target(), log = [];
    const url = new URL(`http://localhost:4173/${p.page}${f.query ? '?' + String(f.query).replace(/^\?/, '') : '?seed=7'}`);
    const Obs = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
    const by = (t) => { const e = doc.all().find((x) => x.a['data-testid'] === t) || (/[.#[\s]/.test(t) ? q(t) : null); if (!e) throw new Error(`no element with data-testid "${t}"`); return e; };
    const g = { document: doc, location: { href: url.href, search: url.search, hash: '', pathname: url.pathname, origin: url.origin, host: url.host, protocol: 'http:', reload() {}, assign() {}, replace() {} }, history: { replaceState() {}, pushState() {}, state: null, back() {} }, navigator: { userAgent: 'agent-cli', language: 'en-US', languages: ['en-US'], onLine: true, maxTouchPoints: 0, clipboard: { writeText: () => Promise.resolve(), readText: () => Promise.resolve('') }, vibrate() {}, getGamepads: () => [] },
      localStorage: store(), sessionStorage: store(), setTimeout: timer(false), setInterval: timer(true), clearTimeout: clear, clearInterval: clear, requestAnimationFrame: (fn) => timer(false)(() => fn(now), 16), cancelAnimationFrame: clear, requestIdleCallback: (fn) => timer(false)(fn, 1), queueMicrotask,
      performance: { now: () => now, mark() {}, measure() {}, getEntriesByType: () => [], timeOrigin: 0 }, matchMedia: (m) => ({ matches: false, media: m, addEventListener() {}, removeEventListener() {}, addListener() {} }), getComputedStyle: (e) => new Proxy(e.style, { get: (s, k) => (k === 'getPropertyValue' ? (x) => s[x] || '' : s[k] || '') }), getSelection: () => ({ removeAllRanges() {}, addRange() {}, toString: () => '' }),
      Event: Ev, CustomEvent: Ev, KeyboardEvent: Ev, PointerEvent: Ev, MouseEvent: Ev, InputEvent: Ev, EventTarget: Target, HTMLElement: El, Element: El, Node: El, SVGElement: El, HTMLInputElement: El, HTMLButtonElement: El, HTMLSelectElement: El, HTMLTextAreaElement: El, HTMLCanvasElement: El, HTMLDialogElement: El, ResizeObserver: Obs, IntersectionObserver: Obs, MutationObserver: Obs, PerformanceObserver: Obs, AudioContext: anything(), webkitAudioContext: anything(), OfflineAudioContext: anything(), Audio: anything(), Worker: anything(), XMLSerializer: class { serializeToString(e) { return e.outerHTML || ''; } }, Option: function (t, v, d, sel) { const o = new El('option'); o.textContent = t ?? ''; if (v !== undefined) o.value = v; if (sel) o.a.selected = ''; return o; }, Image: function () { return new El('img'); }, Path2D: anything(), DOMPoint: function (x, y) { this.x = x; this.y = y; }, DOMParser: class { parseFromString(h) { const d = new El('#document'); parse(h, d); d.body = d.querySelector('body') || d; d.head = d.querySelector('head'); d.documentElement = d.querySelector('html') || d; return d; } }, CSS: { escape: (s) => String(s), supports: () => true }, ImageData: function (w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }, FileReader: anything(),
      URL, URLSearchParams, TextEncoder, TextDecoder, Blob, crypto: globalThis.crypto, structuredClone, AbortController, atob, btoa, fetch: () => Promise.reject(new Error('no network in lab eval')), devicePixelRatio: 1, innerWidth: 1280, innerHeight: 800, scrollX: 0, scrollY: 0, scrollTo() {}, scrollBy() {}, alert() {}, confirm: () => true, prompt: () => null, open() {}, print() {}, screen: { width: 1280, height: 800, orientation: {} },
      console: { log: (...a) => log.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')), warn() {}, info() {}, debug() {}, error: (...a) => log.push('console.error: ' + a.join(' ')), table() {}, group() {}, groupEnd() {} },
      addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win), dispatchEvent: win.dispatchEvent.bind(win) };
    doc.defaultView = win;
    const ctx = vm.createContext(g); g.window = g.self = g.globalThis = g.top = g.parent = ctx;
    const run = (src, name) => vm.runInContext(src, ctx, { filename: name, timeout: 20000 });
    const { body, js, html } = parts(p.page);
    for (const m of body.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/g)) {
      const from = m.index + m[0].indexOf('>') + 1, src = js.slice(from, from + m[1].length);
      if (!src.trim()) continue;
      try { run('\n'.repeat(lineOf(html, from) - 1) + src, p.page); } catch (e) { throw new CliError(`the page's script stops on the stand-in DOM: ${e.message} (${((e.stack || '').match(/lab\/[^\s)]+:\d+/) || ['?'])[0]}); check it in a real browser instead`); }
    }
    for (const t of ['DOMContentLoaded', 'load']) { doc.dispatchEvent(new Ev(t)); win.dispatchEvent(new Ev(t)); }
    // The spec's own helpers (its oracle), so a probe can compare the page with them.
    const strip2 = require('module').stripTypeScriptTypes;
    if (strip2 && has(p.spec)) {
      const top = read(p.spec).split(/^test(?:\.describe)?\(/m)[0].replace(/^import .*$/gm, '');
      const warn = process.emitWarning; process.emitWarning = () => {};
      try { run('{' + strip2(top).replace(/^(?:async )?function (\w+)/gm, 'globalThis.$1 ??= $1; $&') + '\n}', p.spec); } catch { /* the spec's top needs Playwright */ } finally { process.emitWarning = warn; }
    }
    const fire = (e, ...ts) => ts.forEach((t) => e.dispatchEvent(new Ev(t, { bubbles: true })));
    Object.assign(g, { tick, set: (t, v) => { const e = by(t); if (typeof v === 'boolean') { if (e.checked !== v) e.click(); } else { e.value = v; fire(e, 'input', 'change'); } }, click: (t) => by(t).click(), text: (t) => by(t).textContent.replace(/\s+/g, ' ').trim(), press: (key, t) => { const e = t ? by(t) : doc.activeElement; for (const k of ['keydown', 'keyup']) e.dispatchEvent(new Ev(k, { bubbles: true, key, code: key })); } });
    let v; try { v = run(probe, f.file || 'probe'); } catch (e) { throw new CliError(`probe: ${e.message}`); }
    const show = (x) => { const seen = new Set(); return typeof x === 'string' ? x : x === undefined ? 'undefined' : JSON.stringify(x, (k, y) => { if (typeof y === 'function') return '[function]'; if (typeof y === 'number' && !Number.isFinite(y)) return String(y); if (y && typeof y === 'object') { if (y instanceof El) return `<${y.localName}>`; if (seen.has(y)) return '[seen]'; seen.add(y); } return y; }); };
    return { data: { value: v, log }, text: cut([...log, show(v)].join('\n'), 8000) };
  }
};
