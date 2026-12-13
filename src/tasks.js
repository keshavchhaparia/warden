'use strict';
// Task lifecycle: create, brief, log, ask, gate, finish. Each function is one
// CLI command's logic, kept free of argument parsing so tests can call it.

const fs = require('fs');
const path = require('path');
const store = require('./store');
const { loadPolicy } = require('./policy');
const { runGate, formatGate, headOf, git } = require('./gate');

const STAGES = ['plan', 'awaiting-decision', 'build', 'test', 'review', 'report', 'done'];
const ENDED = ['done', 'stopped', 'failed'];
const TIERS = ['S', 'M', 'L'];

function taskDir(slug, p) {
  return path.join(p.tasks, slug);
}

function createTask({ repo, slug, task, tier }, p = store.paths()) {
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug)) throw new Error('slug must be 2-49 chars of a-z, 0-9 and "-"');
  if (!TIERS.includes(tier)) throw new Error(`tier must be one of ${TIERS.join(', ')}`);
  if (!task) throw new Error('task description is required');
  const repoRoot = git(path.resolve(repo), ['rev-parse', '--show-toplevel']);
  if (store.readState(p).tasks[slug]) throw new Error(`task "${slug}" already exists`);

  const baseBranch = git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = `warden/${slug}`;
  const worktree = path.join(p.worktrees, slug);
  fs.mkdirSync(p.worktrees, { recursive: true });
  git(repoRoot, ['worktree', 'add', '-b', branch, worktree, 'HEAD']);

  const dir = taskDir(slug, p);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'decisions.md'), `# Decisions: ${slug}\n\nTwo-way-door calls made without asking, with the reason.\n\n`);

  const record = {
    slug, task, tier, repo: repoRoot, repoKey: store.repoKey(repoRoot),
    branch, baseBranch, worktree, taskDir: dir,
    stage: 'plan', questions: [], gate: null, summary: null, runId: null,
    createdAt: store.now(), updatedAt: store.now(),
  };
  store.updateState((s) => { s.tasks[slug] = record; }, p);
  store.appendEvent({ slug, kind: 'created', message: `${tier} · ${task}` }, p);
  return record;
}

function setFields(slug, fields, p = store.paths()) {
  return store.updateState((s) => {
    const t = s.tasks[slug];
    if (!t) throw new Error(`no task "${slug}"`);
    Object.assign(t, fields, { updatedAt: store.now() });
    return t;
  }, p);
}

// One call to log progress. `stage`, when given, also moves the task forward,
// so agents report "I started reviewing" and the board moves in one step.
function logEvent(slug, { kind = 'note', message = '', role, stage }, p = store.paths()) {
  store.getTask(slug, p);
  if (stage) {
    if (!STAGES.includes(stage) && !ENDED.includes(stage)) throw new Error(`unknown stage "${stage}"`);
    setFields(slug, { stage }, p);
  } else {
    setFields(slug, {}, p);
  }
  store.appendEvent({ slug, kind, role, stage, message }, p);
}

function decide(slug, decision, why, p = store.paths()) {
  const t = store.getTask(slug, p);
  fs.appendFileSync(path.join(t.taskDir, 'decisions.md'), `- **${decision}**${why ? ` Because ${why}` : ''} _(${store.now()})_\n`);
  store.appendEvent({ slug, kind: 'decision', message: decision }, p);
}

function ask(slug, question, p = store.paths()) {
  const q = store.updateState((s) => {
    const t = s.tasks[slug];
    if (!t) throw new Error(`no task "${slug}"`);
    const entry = { id: `q${t.questions.length + 1}`, question, status: 'open', answer: null, askedAt: store.now() };
    t.questions.push(entry);
    t.stage = 'awaiting-decision';
    t.updatedAt = store.now();
    return entry;
  }, p);
  store.appendEvent({ slug, kind: 'question', message: question }, p);
  return q;
}

function answer(slug, id, text, p = store.paths()) {
  store.updateState((s) => {
    const t = s.tasks[slug];
    const q = t && t.questions.find((x) => x.id === id);
    if (!q) throw new Error(`no question ${id} on "${slug}"`);
    Object.assign(q, { status: 'answered', answer: text, answeredAt: store.now() });
    t.updatedAt = store.now();
  }, p);
  store.appendEvent({ slug, kind: 'answer', message: `${id}: ${text}` }, p);
}

function openQuestions(p = store.paths()) {
  const out = [];
  for (const t of Object.values(store.readState(p).tasks)) {
    for (const q of t.questions) if (q.status === 'open') out.push({ slug: t.slug, ...q });
  }
  return out;
}

function gate(slug, p = store.paths()) {
  const t = store.getTask(slug, p);
  const result = runGate(t.worktree, loadPolicy(t.repo, p));
  const record = { ...result, at: store.now() };
  fs.writeFileSync(path.join(t.taskDir, 'gate.json'), JSON.stringify(record, null, 2));
  const summary = { passed: result.passed, head: result.head, at: record.at,
    checks: result.results.map((r) => ({ name: r.name, exitCode: r.exitCode })) };
  setFields(slug, { gate: summary }, p);
  store.appendEvent({ slug, kind: 'gate', message: result.passed ? 'gate passed' : 'gate failed',
    passed: result.passed }, p);
  return { record, text: formatGate(result) };
}

// Proven = the gate passed at exactly the commit the branch is on now. A later
// commit, or no gate run at all, means "not proven". Returns the reason, or null.
function unprovenReason(t) {
  if (!t.gate) return 'the gate has never run';
  if (!t.gate.passed) return 'the last gate failed';
  if (t.gate.head !== headOf(t.worktree)) return 'commits landed after the last passing gate';
  return null;
}

function finish(slug, summary, { force = false } = {}, p = store.paths()) {
  const t = store.getTask(slug, p);
  const why = unprovenReason(t);
  const proven = !why;
  if (!proven && !force) throw new Error(`not finishing "${slug}": ${why}. Run: warden gate ${slug}`);
  setFields(slug, { stage: 'done', summary: summary || t.summary, finishedAt: store.now(), forced: !proven }, p);
  store.appendEvent({ slug, kind: 'done', message: proven ? 'finished, gate passed at HEAD' : 'finished WITHOUT a passing gate (forced)' }, p);
}

function run(cmd, args, cwd) {
  const r = require('child_process').spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (r.error) throw new Error(`${cmd} not available: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args[0]} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

function prTitle(t, body) {
  const heading = body.split('\n').find((l) => /^#\s+\S/.test(l));
  const text = heading ? heading.replace(/^#\s+/, '') : t.task.split(/(?<=\.)\s/)[0];
  return text.length > 72 ? `${text.slice(0, 71)}…` : text;
}

// Push the branch and open the PR, only for a finished task whose gate passed
// at HEAD. The PR body is pr.md from the task folder. Running it twice
// returns the existing PR instead of opening a second one.
function openPr(slug, { draft = true } = {}, p = store.paths()) {
  const t = store.getTask(slug, p);
  if (t.prUrl) return t.prUrl;
  if (t.stage !== 'done') throw new Error(`not opening a PR for "${slug}": stage is ${t.stage}, run warden finish first`);
  const why = unprovenReason(t);
  if (why) throw new Error(`not opening a PR for "${slug}": ${why}`);
  const bodyFile = path.join(t.taskDir, 'pr.md');
  if (!fs.existsSync(bodyFile)) throw new Error(`no PR description at ${bodyFile}`);

  run('git', ['push', '-u', 'origin', t.branch], t.worktree);
  const args = ['pr', 'create', '--base', t.baseBranch, '--head', t.branch,
    '--title', prTitle(t, fs.readFileSync(bodyFile, 'utf8')), '--body-file', bodyFile];
  if (draft) args.push('--draft');
  const url = run('gh', args, t.worktree).split('\n').pop().trim();
  setFields(slug, { prUrl: url }, p);
  store.appendEvent({ slug, kind: 'pr', message: `${draft ? 'draft ' : ''}PR opened: ${url}`, url }, p);
  return url;
}

function learningsFile(repoRoot, p) {
  return path.join(p.repos, store.repoKey(repoRoot), 'learnings.md');
}

function learn(repo, lesson, p = store.paths()) {
  const repoRoot = git(path.resolve(repo), ['rev-parse', '--show-toplevel']);
  const file = learningsFile(repoRoot, p);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `- ${lesson} _(${store.now().slice(0, 10)})_\n`);
  return file;
}

function readIfExists(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}

// The context pack every agent reads first: who it works for, where, what
// "done" means, which calls are not its to make, and what this repo has
// already taught us.
function brief(slug, p = store.paths()) {
  const t = store.getTask(slug, p);
  const policy = loadPolicy(t.repo, p);
  const answered = t.questions.filter((q) => q.status === 'answered');
  const learnings = readIfExists(learningsFile(t.repo, p));
  const has = (f) => fs.existsSync(path.join(t.taskDir, f));
  return [
    `# Warden brief: ${slug}`,
    '',
    `Task: ${t.task}`,
    `Tier: ${t.tier}  Stage: ${t.stage}`,
    `Worktree (work ONLY here, use absolute paths): ${t.worktree}`,
    `Branch: ${t.branch} (from ${t.baseBranch})`,
    `Task files: ${t.taskDir}`,
    `  plan.md ${has('plan.md') ? '(exists)' : '(not written yet)'}, acceptance.json ${has('acceptance.json') ? '(exists)' : '(not written yet)'}, decisions.md, gate.json`,
    '',
    '## How to work',
    `- Log when you start and when you finish: warden event ${slug} "<what>" --role <your name> --stage <stage>`,
    '- Nobody is watching to answer questions. Decide, record the decision, keep going.',
    '- Stay inside the worktree. Never edit the main checkout or another task\'s files.',
    '- Put long command output in a file under the task files folder and read the part you need.',
    '- Your final answer is data for the orchestrator, not a message to a person. Keep it short.',
    '',
    '## Checks that decide "done" (run them with `warden gate ' + slug + '`)',
    ...(policy.checks.length ? policy.checks.map((c) => `- ${c.name}: \`${c.run}\``) : ['- none configured: the gate will fail until a "checks" list is added to this repo\'s policy']),
    '',
    '## One-way doors: never decide these yourself',
    'If the work needs any of these, stop and report it in your result; do not do it.',
    ...policy.oneWayDoors.map((d) => `- ${d}`),
    '',
    '## Everything else is yours to decide',
    `Make the call, then record it: warden decide ${slug} "<decision>" --why "<reason>"`,
    '',
    ...(answered.length ? ['## Answers from the human', ...answered.map((q) => `- ${q.question}\n  -> ${q.answer}`), ''] : []),
    ...(learnings ? ['## Learned in this repo before (follow these)', learnings, ''] : []),
  ].join('\n');
}

function isStale(task, lastEventAt, minutes = 15) {
  if (ENDED.includes(task.stage) || task.stage === 'awaiting-decision') return false;
  const last = Date.parse(lastEventAt || task.updatedAt);
  return Date.now() - last > minutes * 60_000;
}

function status(p = store.paths()) {
  const state = store.readState(p);
  const events = store.readEvents(p, 2000);
  const lastBySlug = {};
  for (const e of events) if (e.slug) lastBySlug[e.slug] = e;
  return Object.values(state.tasks).map((t) => ({
    slug: t.slug, tier: t.tier, stage: t.stage, repo: path.basename(t.repo), task: t.task,
    openQuestions: t.questions.filter((q) => q.status === 'open').length,
    gate: t.gate ? (t.gate.passed ? 'passed' : 'failed') : 'not run',
    last: lastBySlug[t.slug] ? `${lastBySlug[t.slug].at} ${lastBySlug[t.slug].message}` : null,
    stale: isStale(t, lastBySlug[t.slug] && lastBySlug[t.slug].at),
    runId: t.runId, prUrl: t.prUrl || null,
  }));
}

// Removes the worktree but keeps the branch: stopping or cleaning up never
// deletes committed work.
function remove(slug, p = store.paths()) {
  const t = store.getTask(slug, p);
  if (fs.existsSync(t.worktree)) git(t.repo, ['worktree', 'remove', '--force', t.worktree]);
  store.updateState((s) => { delete s.tasks[slug]; }, p);
  store.appendEvent({ slug, kind: 'removed', message: `worktree removed, branch ${t.branch} kept` }, p);
}

module.exports = {
  STAGES, ENDED, TIERS, createTask, setFields, logEvent, decide, ask, answer, openQuestions,
  gate, finish, openPr, learn, brief, status, remove, isStale,
};
