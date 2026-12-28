'use strict';
// Offline tests for the agent CLI: node --test bin/agent-cli.test.js
// Each test works on a small copy of the repo in a temp folder, so nothing here is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..');
const PAGE = '172-knitting-calculator';

function copy(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (f) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.cpSync(path.join(REPO, f), path.join(dir, f), { recursive: true }); };
  ['bin', 'scripts', 'data/work.json', 'tests/site', `lab/${PAGE}.html`, 'lab/_meta/172.json', `tests/lab/${PAGE}.spec.ts`, 'lab/137-fair-isle.html', 'lab/_meta/137.json', 'tests/lab/137-fair-isle.spec.ts', 'lab/171-glaze-mixer.html', 'lab/_meta/171.json', 'tests/lab/171-glaze-mixer.spec.ts'].forEach(put);
  const run = (...a) => { const r = spawnSync(process.execPath, [path.join(dir, 'bin/agent-cli'), ...a], { cwd: dir, encoding: 'utf8' }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  assert.equal(spawnSync(process.execPath, ['scripts/build-data.mjs'], { cwd: dir }).status, 0);
  const edit = (f, a, b) => { const p = path.join(dir, f), s = fs.readFileSync(p, 'utf8'); assert.ok(s.includes(a), `${f} has ${a}`); fs.writeFileSync(p, s.replace(a, () => b)); };
  return { dir, run, edit, read: (f) => fs.readFileSync(path.join(dir, f), 'utf8') };
}

test('every page in the repo passes the contract check', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'agent-cli'), 'lab', 'check', 'all'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^\d+ pages, 0 with failures/);
});

test('check catches contract, counting and stale-data mistakes, and changes no files', (t) => {
  const { run, edit, read } = copy(t);
  assert.equal(run('lab', 'check', '172').code, 0);
  edit(`lab/${PAGE}.html`, 'data-testid="back-link"', 'data-testid="back"');
  edit(`lab/${PAGE}.html`, '<div class="knit"', '<script src="https://cdn.example/x.js"></script><div class="knit"');
  edit(`tests/lab/${PAGE}.spec.ts`, "test.describe('172 Knitting Calculator', () => {", "test.describe('172 Knitting Calculator', () => {\n  for (const w of [1, 2]) {\n    test(`w ${w}`, async () => {});\n  }\n  test('b', async ({ isMobile }) => {\n    test.skip(!isMobile, 'x');\n  });");
  edit('lab/_meta/172.json', '"Tools"', '"Gadgets"');
  const before = read('data/projects.js');
  const r = run('lab', 'check', '172');
  assert.equal(r.code, 1);
  for (const want of [/back-link.*found 0/, /172-knitting-calculator\.html:\d+ loads an external file: https:\/\/cdn\.example/, /made in a loop/, /only test\.skip\(isMobile/, /category "Gadgets" is new/, /stale \(changed: 172\); run: npm run build:data/]) assert.match(r.out, want);
  assert.equal(read('data/projects.js'), before);
});

test('CRLF files give the same verdict', (t) => {
  const { dir, run } = copy(t);
  for (const f of [`lab/${PAGE}.html`, `tests/lab/${PAGE}.spec.ts`, 'data/projects.js', 'sitemap.xml', 'scripts/build-data.mjs']) { const p = path.join(dir, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/\r?\n/g, '\r\n')); }
  const r = run('lab', 'check', '172');
  assert.equal(r.code, 0, r.out + r.err);
});

test('new claims the next number, meets the contract, and refuses a taken one', (t) => {
  const { run, dir } = copy(t);
  assert.match(run('lab', 'next', 'knitting gauge').out, /next=173[\s\S]*closest[\s\S]*172-knitting/);
  const args = ['--title=Tide "Clock" — when to go', '--category=Tools', '--brief=Build a tide clock.', '--seed'];
  assert.equal(run('lab', 'new', '173-tide-clock', ...args).code, 0);
  const r = run('lab', 'check', '173');
  const fails = r.out.split('\n').filter((l) => /^ {2}FAIL/.test(l));
  assert.equal(fails.length, 3, r.out);
  assert.ok(fails.every((l) => /TODO\(lab\) left/.test(l)), r.out);
  for (const f of ['lab/173-tide-clock.html', 'lab/_meta/173.json', 'tests/lab/173-tide-clock.spec.ts']) { const p = path.join(dir, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/TODO\(lab\)/g, 'something')); }
  assert.doesNotMatch(run('lab', 'check', '173').out, /^ {2}FAIL/m);
  assert.match(run('lab', 'eval', '173', 'typeof __tide').out, /object/);
  const again = run('lab', 'new', '173-other', ...args);
  assert.equal(again.code, 2);
  assert.match(again.err, /173 is taken; the next free number is 174/);
  assert.match(run('lab', 'new', '174-x', '--title=X', '--brief=X', '--category=Nope').err, /--category must be one of/);
});

test('eval runs the page\'s own code next to the spec\'s oracle', (t) => {
  const { run } = copy(t);
  assert.equal(run('lab', 'eval', '172', "set('co-mult', 4); set('co-plus', 0); set('co-width', 18.8); text('co-n')").out.trim(), '96');
  assert.equal(run('lab', 'eval', '172', "__knit.distribute(80, 8, 'inc', 'flat').text").out.trim(), '[k9, M1] 8 times, k8');
  if (require('node:module').stripTypeScriptTypes) assert.equal(run('lab', 'eval', '172', 'nearestRepeat(94, 4, 0)').out.trim(), '96');
  assert.match(run('lab', 'eval', '172', "text('nope')").err, /^error: probe: no element with data-testid "nope"/);
});

test('read leaves the CSS out and keeps the real line numbers', (t) => {
  const { run, read } = copy(t);
  const out = run('lab', 'read', '172').out;
  assert.ok(out.length < 30000);
  assert.doesNotMatch(out, /--oat: #/);
  const [, n, text] = out.match(/^(\d+) ( {2}function castOn.*)$/m);
  assert.equal(read(`lab/${PAGE}.html`).split('\n')[n - 1], text);
  assert.match(run('lab', 'read', '999').err, /no page 999; the newest is 172/);
});

test('verify says plainly that Playwright is missing, and reports counts when it is there', (t) => {
  const { run, dir } = copy(t);
  const none = run('lab', 'verify', '172');
  assert.equal(none.code, 2);
  assert.match(none.err, /Playwright is not installed here.*npm ci/);
  // A stand-in that prints what Playwright's list reporter prints.
  const cli = path.join(dir, 'node_modules/@playwright/test/cli.js');
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(cli, "const a=process.argv.slice(2);if(!a.includes('--workers=1'))process.exit(9);const spec=a.some(x=>x.startsWith('--repeat-each'));console.log(spec?'  1) [mobile] › tests/lab/172.spec.ts:9:3 › gauge\\n    Error: nope\\n  1 failed\\n  99 passed (9s)':'  6 passed (3s)');process.exit(spec?1:0)");
  const r = run('lab', 'verify', '172');
  assert.equal(r.code, 1);
  assert.match(r.out, /172 smoke: PASS 6 passed, 0 failed/);
  assert.match(r.out, /172 spec x5: FAIL 99 passed, 1 failed, 0 flaky[\s\S]*Error: nope[\s\S]*log=/);
});

test('skill and agent descriptions are safe YAML: an unquoted ": " or " #" breaks loading', () => {
  const list = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '.claude'], { cwd: REPO, encoding: 'utf8' }).stdout.split('\n').filter((f) => /(SKILL|agents\/[^/]+)\.md$/.test(f));
  assert.ok(list.length);
  for (const f of list) {
    const d = fs.readFileSync(path.join(REPO, f), 'utf8').replace(/\r\n/g, '\n').match(/^---\n[\s\S]*?^description: (.+)$/m);
    assert.ok(d, `${f} has a one-line description`);
    if (!/^["'>|]/.test(d[1])) assert.doesNotMatch(d[1], /: | #|:$/, f);
  }
});
