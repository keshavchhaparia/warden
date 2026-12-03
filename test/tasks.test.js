'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const tasks = require('../src/tasks');
const store = require('../src/store');
const { detectChecks } = require('../src/policy');
const { tempHome, tempRepo, tmpdir } = require('./helpers');

function newTask(p, repo, extra = {}) {
  return tasks.createTask({ repo: repo.dir, slug: 'demo', tier: 'S', task: 'add a thing', ...extra }, p);
}

function commitFile(worktree, name, body) {
  const { execFileSync } = require('child_process');
  fs.writeFileSync(path.join(worktree, name), body);
  execFileSync('git', ['add', name], { cwd: worktree });
  execFileSync('git', ['-c', 'user.email=t@e.com', '-c', 'user.name=t', 'commit', '-q', '-m', name], { cwd: worktree });
}

test('new creates a branch, a worktree and task files, and logs it', () => {
  const p = tempHome();
  const repo = tempRepo();
  const t = newTask(p, repo);
  assert.strictEqual(t.branch, 'warden/demo');
  assert.ok(fs.existsSync(path.join(t.worktree, 'package.json')));
  assert.ok(fs.existsSync(path.join(t.taskDir, 'decisions.md')));
  assert.strictEqual(store.readEvents(p)[0].kind, 'created');
  assert.throws(() => newTask(p, repo), /already exists/);
});

test('new rejects bad slugs and tiers', () => {
  const p = tempHome();
  const repo = tempRepo();
  assert.throws(() => newTask(p, repo, { slug: 'Bad Slug' }), /slug/);
  assert.throws(() => newTask(p, repo, { tier: 'XL' }), /tier/);
});

test('finish refuses without a gate, after a failed gate, and after a later commit', () => {
  const p = tempHome();
  const repo = tempRepo({ testScript: 'node -e "process.exit(require(\'fs\').existsSync(\'BROKEN\') ? 1 : 0)"' });
  const t = newTask(p, repo);

  assert.throws(() => tasks.finish('demo', 'x', {}, p), /never run/);

  commitFile(t.worktree, 'BROKEN', 'x');
  assert.strictEqual(tasks.gate('demo', p).record.passed, false);
  assert.throws(() => tasks.finish('demo', 'x', {}, p), /last gate failed/);

  fs.rmSync(path.join(t.worktree, 'BROKEN'));
  require('child_process').execFileSync('git', ['-c', 'user.email=t@e.com', '-c', 'user.name=t', 'commit', '-qam', 'fix'], { cwd: t.worktree });
  assert.strictEqual(tasks.gate('demo', p).record.passed, true);

  commitFile(t.worktree, 'later.txt', 'more');
  assert.throws(() => tasks.finish('demo', 'x', {}, p), /after the last passing gate/);

  assert.strictEqual(tasks.gate('demo', p).record.passed, true);
  tasks.finish('demo', 'shipped', {}, p);
  const done = store.readState(p).tasks.demo;
  assert.strictEqual(done.stage, 'done');
  assert.strictEqual(done.forced, false);
});

test('gate fails on uncommitted changes even when checks pass', () => {
  const p = tempHome();
  const t = newTask(p, tempRepo());
  fs.writeFileSync(path.join(t.worktree, 'scratch.txt'), 'uncommitted');
  const { record, text } = tasks.gate('demo', p);
  assert.strictEqual(record.passed, false);
  assert.match(text, /uncommitted changes/);
});

test('gate fails when the repo has no checks at all', () => {
  const p = tempHome();
  const repo = tempRepo();
  fs.writeFileSync(path.join(repo.dir, 'package.json'), JSON.stringify({ name: 'x', scripts: {} }));
  repo.git('commit', '-qam', 'no scripts');
  newTask(p, repo);
  const { record, text } = tasks.gate('demo', p);
  assert.strictEqual(record.passed, false);
  assert.match(text, /no checks configured/);
});

test('ask moves the task to awaiting-decision; answer shows up in the brief', () => {
  const p = tempHome();
  newTask(p, tempRepo());
  const q = tasks.ask('demo', 'Add a column to calls?', p);
  assert.strictEqual(store.readState(p).tasks.demo.stage, 'awaiting-decision');
  assert.strictEqual(tasks.openQuestions(p).length, 1);
  tasks.answer('demo', q.id, 'yes, nullable', p);
  assert.strictEqual(tasks.openQuestions(p).length, 0);
  assert.match(tasks.brief('demo', p), /yes, nullable/);
});

test('learnings are per repo and appear in every later brief for that repo', () => {
  const p = tempHome();
  const repo = tempRepo();
  tasks.learn(repo.dir, 'Never mock the rate limiter in tests', p);
  newTask(p, repo);
  assert.match(tasks.brief('demo', p), /Never mock the rate limiter/);

  const other = tempRepo();
  tasks.createTask({ repo: other.dir, slug: 'other', tier: 'S', task: 't' }, p);
  assert.doesNotMatch(tasks.brief('other', p), /rate limiter/);
});

test('decide appends to decisions.md and logs an event', () => {
  const p = tempHome();
  const t = newTask(p, tempRepo());
  tasks.decide('demo', 'Use a Map for the cache', 'lookups by id only', p);
  assert.match(fs.readFileSync(path.join(t.taskDir, 'decisions.md'), 'utf8'), /Use a Map for the cache\*\* Because lookups by id only/);
  assert.strictEqual(store.readEvents(p).at(-1).kind, 'decision');
});

test('remove deletes the worktree but keeps the branch', () => {
  const p = tempHome();
  const repo = tempRepo();
  const t = newTask(p, repo);
  tasks.remove('demo', p);
  assert.ok(!fs.existsSync(t.worktree));
  assert.match(repo.git('branch', '--list', 'warden/demo').toString(), /warden\/demo/);
});

test('detectChecks finds typecheck, lint and test in that order and skips the npm placeholder', () => {
  const dir = tmpdir('warden-detect-');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: {
    test: 'jest', lint: 'eslint .', typecheck: 'tsc --noEmit', build: 'tsc' } }));
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  assert.deepStrictEqual(detectChecks(dir).map((c) => c.run), ['npm run typecheck', 'npm run lint', 'npm run test']);

  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.deepStrictEqual(detectChecks(dir), []);
});

test('detectSetup installs only when there are dependencies, and never writes a lockfile', () => {
  const { detectSetup } = require('../src/policy');
  const dir = tmpdir('warden-setup-');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node t.js' } }));
  assert.deepStrictEqual(detectSetup(dir), []);

  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ devDependencies: { jest: '^30' } }));
  assert.strictEqual(detectSetup(dir)[0].run, 'npm install --no-package-lock');

  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  assert.strictEqual(detectSetup(dir)[0].run, 'npm ci');
});

test('status flags an active task with no events for 15 minutes as stale', () => {
  const old = new Date(Date.now() - 20 * 60_000).toISOString();
  assert.strictEqual(tasks.isStale({ stage: 'build', updatedAt: old }, old), true);
  assert.strictEqual(tasks.isStale({ stage: 'awaiting-decision', updatedAt: old }, old), false);
  assert.strictEqual(tasks.isStale({ stage: 'done', updatedAt: old }, old), false);
});

// A bare repo as `origin` and a stub `gh` on PATH, so a PR can be "opened"
// without touching GitHub. The stub records its arguments and prints a URL.
function withFakeRemote(repo) {
  const { execFileSync } = require('child_process');
  const bare = tmpdir('warden-origin-');
  execFileSync('git', ['init', '-q', '--bare', bare]);
  repo.git('remote', 'add', 'origin', bare);
  const bin = tmpdir('warden-bin-');
  const log = path.join(bin, 'gh-args.json');
  fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\nconsole.log('https://github.com/acme/demo/pull/7');\n`, { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  return { bare, ghArgs: () => JSON.parse(fs.readFileSync(log, 'utf8')), restore: () => { process.env.PATH = oldPath; } };
}

test('pr refuses unless the task is done with a passing gate at HEAD', () => {
  const p = tempHome();
  const t = newTask(p, tempRepo());
  fs.writeFileSync(path.join(t.taskDir, 'pr.md'), '# Add a thing\n\nBody');
  assert.throws(() => tasks.openPr('demo', {}, p), /stage is plan/);
  tasks.gate('demo', p);
  tasks.finish('demo', 'ok', {}, p);
  commitFile(t.worktree, 'late.txt', 'after finish');
  assert.throws(() => tasks.openPr('demo', {}, p), /commits landed after the last passing gate/);
});

test('pr pushes the branch, opens a draft with pr.md, records the URL, and is idempotent', () => {
  const p = tempHome();
  const repo = tempRepo();
  const remote = withFakeRemote(repo);
  try {
    const t = newTask(p, repo);
    commitFile(t.worktree, 'feature.txt', 'done');
    fs.writeFileSync(path.join(t.taskDir, 'pr.md'), '# Add PATCH /todos/:id\n\nWhat and why.');
    tasks.gate('demo', p);
    tasks.finish('demo', 'ok', {}, p);

    const url = tasks.openPr('demo', {}, p);
    assert.strictEqual(url, 'https://github.com/acme/demo/pull/7');
    const args = remote.ghArgs();
    assert.deepStrictEqual(args.slice(0, 6), ['pr', 'create', '--base', 'main', '--head', 'warden/demo']);
    assert.strictEqual(args[args.indexOf('--title') + 1], 'Add PATCH /todos/:id');
    assert.ok(args.includes('--draft'));
    const pushed = require('child_process').execFileSync('git', ['branch', '--list', 'warden/demo'], { cwd: remote.bare, encoding: 'utf8' });
    assert.match(pushed, /warden\/demo/);
    assert.strictEqual(store.readState(p).tasks.demo.prUrl, url);
    assert.strictEqual(store.readEvents(p).at(-1).kind, 'pr');

    repo.git('remote', 'remove', 'origin'); // any second push would now fail
    assert.strictEqual(tasks.openPr('demo', {}, p), url, 'second call returns the recorded PR');
  } finally {
    remote.restore();
  }
});
