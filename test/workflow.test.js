'use strict';
// Runs workflows/feature.js with fake agent()/parallel() so the control flow
// (tier rosters, one-way-door exits, repair and review loops) is tested
// without spending a single model call.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'workflows', 'feature.js'), 'utf8')
  .replace(/^export const meta =/m, 'const meta =');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const script = new AsyncFunction('args', 'agent', 'parallel', 'phase', 'log', SOURCE);

const OK_PLAN = { summary: 'plan', criteriaCount: 4, oneWayDoors: [] };
const OK_BUILD = { summary: 'built', gatePassed: true, head: 'abc', blocked: null };
const NO_FINDINGS = { findings: [] };
const REPORT = { digest: 'all good', reportPath: '/r.md', prPath: '/p.md' };

// `responses` maps a label prefix to a value, or to a list consumed in order.
async function run(args, responses = {}, { typesLoaded = true } = {}) {
  const calls = [];
  const agent = async (prompt, opts) => {
    if (opts.agentType && !typesLoaded) throw new Error(`agent type '${opts.agentType}' not found`);
    const type = opts.agentType || (prompt.match(/agents\/(warden-[a-z]+)\.md/) || [])[1];
    calls.push({ label: opts.label, type, inline: !opts.agentType, model: opts.model, prompt });
    const key = Object.keys(responses).find((k) => opts.label.startsWith(k));
    if (key) {
      const r = responses[key];
      return Array.isArray(r) ? r.shift() : r;
    }
    switch (type) {
      case 'warden-planner': return OK_PLAN;
      case 'warden-critic': return { concerns: [] };
      case 'warden-builder': case 'warden-tester': return OK_BUILD;
      case 'warden-reviewer': case 'warden-security': return NO_FINDINGS;
      case 'warden-reporter': return REPORT;
      default: throw new Error(`unexpected agent ${opts.agentType}`);
    }
  };
  const parallel = async (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)));
  const result = await script(args, agent, parallel, () => {}, () => {});
  return { result, labels: calls.map((c) => c.label), calls };
}

test('tier S: plan, build, one quality review, report; no critics, tester or security', async () => {
  const { result, labels } = await run({ slug: 'x', tier: 'S' });
  assert.strictEqual(result.status, 'done');
  assert.deepStrictEqual(labels, ['Mara · plan', 'Deacon · build', 'Victor · quality', 'Quill · report']);
});

test('tier M adds Ivy on the plan, Quinn, and Cipher on opus', async () => {
  const { labels, calls } = await run({ slug: 'x', tier: 'M' });
  assert.deepStrictEqual(labels, ['Mara · plan', 'Ivy · adversarial', 'Deacon · build', 'Quinn · test',
    'Victor · quality', 'Cipher · security', 'Quill · report']);
  assert.strictEqual(calls.find((c) => c.label.startsWith('Cipher')).model, 'opus');
});

test('tier L runs the full council and three reviewers', async () => {
  const { labels } = await run({ slug: 'x', tier: 'L' });
  for (const l of ['Rex · scaling', 'Ivy · adversarial', 'Silo · deployment', 'Ivy · adversarial', 'Cipher · security', 'Victor · quality']) {
    assert.ok(labels.includes(l), `missing ${l}`);
  }
});

test('a one-way door in the plan stops before any code is written', async () => {
  const plan = { ...OK_PLAN, oneWayDoors: [{ question: 'Add a column to calls?', why: 'store duration' }] };
  const { result, labels } = await run({ slug: 'x', tier: 'S' }, { 'Mara · plan': plan });
  assert.strictEqual(result.status, 'needs_decision');
  assert.deepStrictEqual(result.questions, ['Add a column to calls? (store duration)']);
  assert.ok(!labels.some((l) => l.startsWith('Deacon')));
});

test('tier L asks for plan approval only when policy says so', async () => {
  const asked = await run({ slug: 'x', tier: 'L', confirmTierL: true });
  assert.strictEqual(asked.result.status, 'needs_decision');
  const notAsked = await run({ slug: 'x', tier: 'L', confirmTierL: false });
  assert.strictEqual(notAsked.result.status, 'done');
});

test('startAt build skips planning (used after the human answers)', async () => {
  const { labels } = await run({ slug: 'x', tier: 'S', startAt: 'build' });
  assert.strictEqual(labels[0], 'Deacon · build');
});

test('serious plan concerns trigger exactly one revision', async () => {
  const { labels } = await run({ slug: 'x', tier: 'M' }, {
    'Ivy · adversarial': { concerns: [{ severity: 'major', concern: 'no rollback', suggestion: 'add one' }] },
  });
  assert.strictEqual(labels.filter((l) => l === 'Mara · revise').length, 1);
});

test('builder blocked on an unlisted one-way door surfaces it as a question', async () => {
  const { result } = await run({ slug: 'x', tier: 'S' }, {
    'Deacon · build': { ...OK_BUILD, blocked: 'This needs a new env var in production. OK?' },
  });
  assert.strictEqual(result.status, 'needs_decision');
  assert.deepStrictEqual(result.questions, ['This needs a new env var in production. OK?']);
});

test('a gate that never passes fails the run instead of reporting done', async () => {
  const { result, labels } = await run({ slug: 'x', tier: 'S' }, { 'Deacon · build': { ...OK_BUILD, gatePassed: false } });
  assert.strictEqual(result.status, 'failed');
  assert.ok(!labels.includes('Quill · report'));
});

test('blocker findings go back to the builder, then reviewers check again', async () => {
  const bad = { findings: [{ severity: 'blocker', file: 'a.js', issue: 'leaks stack', fix: 'handle error' }] };
  const { result, labels } = await run({ slug: 'x', tier: 'S' }, { 'Victor · quality': [bad, NO_FINDINGS] });
  assert.strictEqual(result.status, 'done');
  assert.deepStrictEqual(labels.slice(2), ['Victor · quality', 'Deacon · fix round 1', 'Victor · quality', 'Quill · report']);
});

test('findings still open after the review rounds are reported, not hidden', async () => {
  const bad = { findings: [{ severity: 'major', file: 'a.js', issue: 'race', fix: 'lock' }] };
  const { result, labels } = await run({ slug: 'x', tier: 'S', maxReviewRounds: 1 }, { 'Victor · quality': [bad, bad] });
  assert.strictEqual(result.status, 'done_with_findings');
  assert.strictEqual(result.unresolved.length, 1);
  assert.strictEqual(labels.filter((l) => l.startsWith('Deacon · fix')).length, 1);
});

test('a failing independent test gets one builder fix before the run fails', async () => {
  const failing = { ...OK_BUILD, gatePassed: false, summary: 'A3 fails: empty list returns 500' };
  const fixed = await run({ slug: 'x', tier: 'M' }, { 'Quinn · test': failing });
  assert.strictEqual(fixed.result.status, 'done');
  assert.ok(fixed.labels.includes('Deacon · fix tests'));

  const stillBroken = await run({ slug: 'x', tier: 'M' }, { 'Quinn · test': failing, 'Deacon · fix tests': failing });
  assert.strictEqual(stillBroken.result.status, 'failed');
});

test('every prompt tells the agent to read its brief and log progress', async () => {
  const { calls } = await run({ slug: 'feat-1', tier: 'M' });
  for (const c of calls) {
    assert.match(c.prompt, /warden brief feat-1/);
    assert.match(c.prompt, /warden event feat-1 "started"/);
  }
});

test('without loaded agent types, every role reads its role file inline and the run still completes', async () => {
  const { result, calls } = await run({ slug: 'x', tier: 'M', root: '/opt/warden' }, {}, { typesLoaded: false });
  assert.strictEqual(result.status, 'done');
  assert.ok(calls.every((c) => c.inline && c.prompt.includes(`/opt/warden/agents/${c.type}.md`)));
  assert.strictEqual(calls.find((c) => c.label.startsWith('Cipher')).model, 'opus');
});

test('a missing agent type without a root fails loudly instead of guessing', async () => {
  await assert.rejects(run({ slug: 'x', tier: 'S' }, {}, { typesLoaded: false }), /not found/);
});
