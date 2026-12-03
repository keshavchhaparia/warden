'use strict';
// The gate decides "done". It runs the repo's setup and check commands inside
// the task's worktree and records each exit code itself, against the commit
// it checked. An agent can say it is finished; only a passing gate at the
// current HEAD lets `warden finish` agree.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TAIL_LINES = 40;

function tail(text, n = TAIL_LINES) {
  const lines = String(text || '').trimEnd().split('\n');
  return lines.slice(-n).join('\n');
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

function headOf(worktree) {
  return git(worktree, ['rev-parse', 'HEAD']);
}

// Uncommitted changes mean the gate would check something HEAD does not
// contain, so a dirty tree is reported rather than silently passed.
function isDirty(worktree) {
  return git(worktree, ['status', '--porcelain']).length > 0;
}

function runCommand(cmd, cwd, timeoutSec) {
  const started = Date.now();
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', timeout: timeoutSec * 1000, maxBuffer: 64 * 1024 * 1024 });
  const timedOut = r.error && r.error.code === 'ETIMEDOUT';
  return {
    exitCode: timedOut ? 124 : (r.status ?? 1),
    ms: Date.now() - started,
    tail: tail(`${r.stdout || ''}${r.stderr || ''}${timedOut ? `\n[timed out after ${timeoutSec}s]` : ''}`),
  };
}

function runGate(worktree, policy) {
  const results = [];
  for (const step of policy.setup || []) {
    if (step.unless && fs.existsSync(path.join(worktree, step.unless))) continue;
    const r = runCommand(step.run, worktree, policy.checkTimeoutSec);
    results.push({ name: step.name, cmd: step.run, kind: 'setup', ...r });
    if (r.exitCode !== 0) break; // nothing after a failed install is meaningful
  }
  const setupFailed = results.some((r) => r.exitCode !== 0);
  if (!setupFailed) {
    for (const check of policy.checks || []) {
      const r = runCommand(check.run, worktree, policy.checkTimeoutSec);
      results.push({ name: check.name, cmd: check.run, kind: 'check', ...r });
    }
  }
  const dirty = isDirty(worktree);
  const noChecks = (policy.checks || []).length === 0;
  return {
    head: headOf(worktree),
    dirty,
    noChecks,
    passed: !dirty && !noChecks && results.every((r) => r.exitCode === 0),
    results,
  };
}

// Written for the agent reading it: what failed, the command to rerun, and
// the end of the output, so it can fix without another round trip.
function formatGate(gate) {
  const out = [];
  for (const r of gate.results) {
    out.push(`${r.exitCode === 0 ? 'PASS' : 'FAIL'}  ${r.name}  (${r.cmd}, ${Math.round(r.ms / 1000)}s)`);
    if (r.exitCode !== 0) out.push(r.tail.split('\n').map((l) => `    ${l}`).join('\n'));
  }
  if (gate.noChecks) out.push('FAIL  no checks configured: add "checks" to this repo\'s policy (warden policy <repo>).');
  if (gate.dirty) out.push('FAIL  uncommitted changes: commit your work, then rerun the gate.');
  out.push(gate.passed ? `GATE PASSED at ${gate.head.slice(0, 10)}` : 'GATE FAILED');
  return out.join('\n');
}

module.exports = { runGate, formatGate, headOf, isDirty, git };
