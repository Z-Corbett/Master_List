/* eslint-disable */
'use strict';
/*
 * tune: static cost and health of every skill, command, agent and rule in a repo.
 * Shared, unchanged, by every repo's bin/agent-cli. Node built-ins only.
 *
 *   always   tokens loaded in every session (skill/agent descriptions, CLAUDE.md)
 *   body     tokens loaded when the skill runs
 *   reads    tokens of the files its text tells the model to read first
 *   run      body + reads: the fixed cost of one use, before any real work
 *
 * Tokens are estimated as characters / 4. They are not a measured run: for that,
 * see the tune-skill skill, which times real runs on the same task.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const tok = (s) => Math.round(s.length / 4);
const SKIP = /(^|\/)(README|LICENSE|NOTICE|.*_LICENSE)(\.md)?$/i;
const EXT = 'md|js|jsx|mjs|cjs|ts|tsx|json|jsonl|py|sql|yml|yaml|html|css|sh|gd|toml|txt';
const PATH_RE = new RegExp('(?:`|\\]\\()(\\/?\\.?[A-Za-z0-9_@()\\[\\]$*{}<>.-]+(?:\\/[A-Za-z0-9_@()\\[\\]$*{}<>.-]+)*\\.(?:' + EXT + '))(?:[#:][^`)]*)?(?:`|\\))', 'g');
const READ_RE = /\b(read|re-read|load|consult|skim|follow|see|check|open|scan|study|use the template)\b/i;
// "read only if" style lines are on-demand, not part of the fixed cost.
const LAZY_RE = /\b(only (if|when)|if (it|you|the|a|needed|unsure|asked)|when (you|the|a|needed|unsure|asked)|on demand|don't read|do not read|never read|optional|for (details|more))\b/i;

// Budgets, in estimated tokens. Over budget is a prompt to trim or split, not a law:
// a file can state its own with an HTML comment, <!-- tune: body=2500 reads=0 why -->.
const BUDGET = { desc: 90, body: 1200, reads: 2500, claude: 1800 };

function reader(root, ref) {
  if (!ref) {
    return {
      list: () => {
        const r = cp.spawnSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
        return (r.stdout || '').split('\n').filter((f) => f && fs.existsSync(path.join(root, f)));
      },
      read: (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'); } catch { return null; } },
    };
  }
  const run = (a) => cp.spawnSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const probe = run(['rev-parse', '--verify', '-q', ref + '^{commit}']);
  if (probe.status !== 0) throw new Error('unknown git ref: ' + ref);
  return {
    list: () => run(['ls-tree', '-r', '--name-only', ref]).stdout.split('\n').filter(Boolean),
    read: (f) => { const r = run(['show', ref + ':' + f]); return r.status === 0 ? r.stdout.replace(/\r\n/g, '\n') : null; },
  };
}

function kindOf(f) {
  if (/^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(f)) return 'skill';
  if (/^\.claude\/commands\/.+\.md$/.test(f)) return 'command';
  if (/^\.claude\/agents\/.+\.md$/.test(f)) return 'agent';
  if (/^\.claude\/rules\/.+\.md$/.test(f)) return 'rule';
  if (/^bin\/skills\/.+\.md$/.test(f)) return 'note';
  return null;
}

function split(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { head: '', desc: '', body: text };
  const d = ('\n' + m[1]).match(/\ndescription:\s*([\s\S]*?)(?=\n[A-Za-z_-]+:|$)/);
  return { head: m[1], desc: d ? d[1].replace(/^["'|>-]+\s*/, '').replace(/\s+/g, ' ').trim() : '', body: text.slice(m[0].length) };
}

function refsIn(text) {
  const out = [];
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    for (const m of line.matchAll(PATH_RE)) {
      out.push({ ref: m[1].replace(/^\/|^\.\//, ''), must: READ_RE.test(line) && !LAZY_RE.test(line), line });
    }
  }
  return out;
}

// Scripts and npm scripts the text tells the model to run, fenced blocks included.
function cmdsIn(text) {
  const out = [];
  for (const m of text.matchAll(/\b(?:node|python3?|py|bash|sh)\s+(?:--?[\w=-]+\s+)*((?:[\w.-]+\/)+[\w.-]+\.(?:c?m?js|ts|py|sh))\b/g)) out.push({ file: m[1].replace(/^\.\//, '') });
  for (const m of text.matchAll(/\bnpm run ([\w:.-]+[\w])/g)) out.push({ npm: m[1] });
  return out;
}

function audit(root, ref) {
  const src = reader(root, ref);
  const files = src.list();
  const have = new Set(files);
  const byBase = new Map();
  for (const f of files) { const b = path.posix.basename(f); byBase.set(b, (byBase.get(b) || []).concat(f)); }
  const npm = new Set();
  for (const f of files) if (/(^|\/)package\.json$/.test(f)) { try { Object.keys(JSON.parse(src.read(f)).scripts || {}).forEach((k) => npm.add(k)); } catch { /* not ours to judge */ } }
  const seen = new Map();
  const items = [];
  for (const f of files) {
    const kind = kindOf(f);
    if (!kind || SKIP.test(f)) continue;
    const text = src.read(f);
    if (text === null) continue;
    const { desc, body } = split(text);
    const firstLine = (body.trim().split('\n')[0] || '').replace(/^#+\s*/, '');
    const shown = desc || (kind === 'command' ? firstLine : '');
    const own = body.match(/<!--\s*tune:([^>]*)-->/);
    const lim = { ...BUDGET };
    if (own) for (const m of own[1].matchAll(/(\w+)=(\d+)/g)) lim[m[1]] = Number(m[2]);
    const dir = path.posix.dirname(f);
    const reads = new Map();
    const missing = new Set();
    for (const { ref: r, must } of refsIn(body)) {
      if (/[[\]$*{}<>]|NNN|YYYY/.test(r)) continue;
      const near = path.posix.normalize(dir + '/' + r);
      const hit = have.has(r) ? r : have.has(near) ? near : null;
      if (hit) { if (must && hit !== f) reads.set(hit, tok(src.read(hit) || '')); }
      else if (r.includes('/') && !byBase.has(path.posix.basename(r))) missing.add(r);
    }
    for (const c of cmdsIn(body)) {
      if (c.npm && npm.size && !npm.has(c.npm)) missing.add('npm run ' + c.npm);
      if (c.file && !byBase.has(path.posix.basename(c.file))) missing.add(c.file);
    }
    for (const raw of new Set(body.split('\n').map((l) => l.trim()))) {
      if (raw.length < 60) continue;
      seen.set(raw, (seen.get(raw) || []).concat(f));
    }
    const it = { file: f, kind, always: kind === 'rule' || kind === 'note' ? 0 : tok(shown), body: tok(body), reads: [...reads.values()].reduce((a, b) => a + b, 0), read_files: [...reads.keys()], missing: [...missing], over: [] };
    it.run = it.body + it.reads;
    if (it.always > lim.desc) it.over.push(`description ${it.always}>${lim.desc}`);
    if (it.body > lim.body) it.over.push(`body ${it.body}>${lim.body}`);
    if (it.reads > lim.reads) it.over.push(`reads ${it.reads}>${lim.reads}`);
    items.push(it);
  }
  const claude = tok(src.read('CLAUDE.md') || '');
  const repeats = [...seen.entries()].filter(([, v]) => v.length > 2).map(([line, v]) => ({ line: line.slice(0, 90), files: v.length })).sort((a, b) => b.files - a.files);
  const sum = (k, t) => items.filter((i) => t.includes(i.kind)).reduce((a, i) => a + i[k], 0);
  const usable = ['skill', 'command', 'agent'];
  return {
    ref: ref || 'working tree', items, repeats,
    totals: { count: items.filter((i) => usable.includes(i.kind)).length, claude, always: claude + sum('always', usable), body: sum('body', usable), reads: sum('reads', usable), run: sum('run', usable), missing: items.reduce((a, i) => a + i.missing.length, 0) },
  };
}

const HELP = `tune [name] [--vs <git-ref>] [--check] [--json]
  Cost and health of every skill, command, agent and rule here. Tokens are chars/4.
  name         only files whose path contains it, with the files they make you read
  --vs REF     before/after table against a git ref (try origin/main)
  --check      exit 1 if anything is over budget or points at a file that is gone
  Budgets: description ${BUDGET.desc}, body ${BUDGET.body}, reads ${BUDGET.reads}, CLAUDE.md ${BUDGET.claude}. A file can set its own:
  <!-- tune: body=2000 reason -->`;

function run(root, args) {
  if (args.includes('--help') || args.includes('-h')) return { text: HELP, code: 0 };
  const vi = args.indexOf('--vs');
  const vs = vi >= 0 ? args[vi + 1] : null;
  if (vi >= 0 && !vs) return { text: '--vs needs a git ref', code: 2 };
  const name = args.filter((a, i) => !a.startsWith('--') && (vi < 0 || i !== vi + 1))[0];
  const now = audit(root);
  const pick = (a) => a.items.filter((i) => !name || i.file.includes(name));
  const col = (s, n) => String(s).padStart(n);
  const out = [];
  let code = 0;
  let data = now;
  if (vs) {
    const was = audit(root, vs);
    const old = new Map(was.items.map((i) => [i.file, i]));
    const cur = new Map(now.items.map((i) => [i.file, i]));
    const pct = (a, b) => (a ? `${Math.round((100 * (b - a)) / a)}%` : b ? 'new' : '0%');
    out.push('fixed cost of one use, estimated tokens (body + files it makes you read)', `${col('before', 8)}${col('after', 8)}${col('change', 8)}  file`);
    const names = [...new Set([...old.keys(), ...cur.keys()])].filter((f) => !name || f.includes(name)).sort();
    for (const f of names) {
      const a = old.get(f), b = cur.get(f);
      if (a && b && a.run === b.run && a.always === b.always) continue;
      out.push(`${col(a ? a.run : '-', 8)}${col(b ? b.run : '-', 8)}${col(b ? (a ? pct(a.run, b.run) : 'new') : 'gone', 8)}  ${f}`);
    }
    for (const k of ['always', 'run', 'missing']) out.push(`${k}: ${was.totals[k]} -> ${now.totals[k]} (${pct(was.totals[k], now.totals[k])})`);
    data = { before: was, after: now };
  } else {
    out.push(`${col('always', 7)}${col('body', 7)}${col('reads', 7)}${col('run', 7)}  file`);
    for (const i of pick(now).sort((a, b) => b.run - a.run)) {
      out.push(`${col(i.always, 7)}${col(i.body, 7)}${col(i.reads, 7)}${col(i.run, 7)}  ${i.file}${i.over.length ? '  OVER ' + i.over.join(', ') : ''}${i.missing.length ? '  GONE ' + i.missing.join(' ') : ''}`);
      if (name && i.read_files.length) out.push(`${' '.repeat(30)}reads ${i.read_files.join(' ')}`);
    }
    const t = now.totals;
    out.push(`skills+commands+agents=${t.count} always=${t.always} (CLAUDE.md ${t.claude}) run_total=${t.run} missing_refs=${t.missing} repeated_lines=${now.repeats.length}`);
    if (!name) for (const r of now.repeats.slice(0, 5)) out.push(`  in ${r.files} files: ${r.line}`);
  }
  if (args.includes('--check')) {
    const bad = pick(now).filter((i) => i.over.length || i.missing.length);
    if (now.totals.claude > BUDGET.claude) out.push(`note: CLAUDE.md is ${now.totals.claude} tokens, over ${BUDGET.claude}`);
    out.push(bad.length ? `check: ${bad.length} file(s) need work` : 'check: ok');
    if (bad.length) code = 1;
  }
  return { text: args.includes('--json') ? JSON.stringify(data) : out.join('\n'), code };
}

module.exports = { audit, run, HELP };
if (require.main === module) {
  let r;
  try { r = run(path.resolve(__dirname, '..', '..'), process.argv.slice(2)); } catch (e) { r = { text: 'error: ' + e.message, code: 2 }; }
  process.stdout.write(r.text + '\n');
  process.exitCode = r.code;
}
