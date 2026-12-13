'use strict';
// `warden doctor`: one command that says whether this install can actually
// run a feature end to end, and what to do about anything that can't.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const store = require('./store');

const ROOT = path.join(__dirname, '..');

function realpathOrNull(p) {
  try { return fs.realpathSync(p); } catch { return null; }
}

function which(cmd) {
  const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function linkedHere(linkPath, target) {
  return realpathOrNull(linkPath) === realpathOrNull(target);
}

// Each check returns { name, ok, detail, fix }. Order is the order a broken
// install is most usefully repaired in.
function checks({ p = store.paths(), claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), healthy }) {
  const out = [];
  const add = (name, ok, detail, fix) => out.push({ name, ok, detail, fix: ok ? null : fix });

  const major = Number(process.versions.node.split('.')[0]);
  add('node >= 18', major >= 18, process.version, 'install Node 18 or newer');

  const onPath = which('warden');
  add('warden on PATH', !!onPath && linkedHere(onPath, path.join(ROOT, 'bin', 'warden.js')),
    onPath || 'not found', `run ${ROOT}/setup.sh`);

  add('skill linked', linkedHere(path.join(claudeDir, 'skills', 'warden', 'SKILL.md'), path.join(ROOT, 'SKILL.md')),
    path.join(claudeDir, 'skills', 'warden', 'SKILL.md'), `run ${ROOT}/setup.sh`);

  const agents = fs.readdirSync(path.join(ROOT, 'agents')).filter((f) => f.endsWith('.md'));
  const missing = agents.filter((f) => !linkedHere(path.join(claudeDir, 'agents', f), path.join(ROOT, 'agents', f)));
  add('agents linked', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${agents.length} agents`,
    `run ${ROOT}/setup.sh, then start a new Claude Code session`);

  const settings = store.readJson(path.join(claudeDir, 'settings.json'), {});
  const hooked = ((settings.hooks || {}).PostToolUse || []).some((m) =>
    (m.hooks || []).some((h) => (h.command || '').includes(path.join(ROOT, 'bin', 'warden.js'))));
  add('activity hook installed', hooked, hooked ? 'PostToolUse' : 'not in settings.json', `run ${ROOT}/setup.sh`);

  const server = store.readJson(p.server, null);
  add('dashboard running', !!server && healthy, server ? server.url : 'never started', 'run: warden dashboard --lan');

  add('git', !!which('git'), which('git') || 'not found', 'install git');
  const gh = which('gh');
  const authed = gh && spawnSync('gh', ['auth', 'status'], { encoding: 'utf8' }).status === 0;
  add('gh signed in (for PRs)', !!authed, gh ? (authed ? 'signed in' : 'not signed in') : 'not found',
    gh ? 'run: gh auth login' : 'install the GitHub CLI (brew install gh)');
  return out;
}

function format(results) {
  const lines = results.map((r) => `${r.ok ? 'ok  ' : 'FAIL'}  ${r.name}: ${r.detail}${r.fix ? `\n        fix: ${r.fix}` : ''}`);
  const bad = results.filter((r) => !r.ok).length;
  lines.push(bad ? `${bad} problem(s) found` : 'all good: Warden can run a feature end to end');
  return lines.join('\n');
}

module.exports = { checks, format };
