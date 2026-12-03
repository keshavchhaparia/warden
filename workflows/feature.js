export const meta = {
  name: 'warden-feature',
  description: 'Warden: plan, build, test, review and report one feature in its own worktree, sized by risk tier',
  whenToUse: 'Launched by the Warden skill once per feature, after `warden new` has created the task.',
  phases: [
    { title: 'Plan', detail: 'planner writes plan.md + acceptance.json; critics review it for M and L' },
    { title: 'Build', detail: 'builder implements, commits and repairs until the gate passes' },
    { title: 'Test', detail: 'independent tester covers every acceptance criterion (M and L)' },
    { title: 'Review', detail: 'fresh-context reviewers by tier, with a bounded fix loop' },
    { title: 'Report', detail: 'reporter writes report.md and pr.md from evidence' },
  ],
}

// args: { slug, tier: 'S'|'M'|'L', root: <warden where>, startAt?: 'plan'|'build',
//         confirmTierL?: bool, maxRepairRounds?: n, maxReviewRounds?: n }
// The workflow never talks to the human. A one-way door ends the run with
// status 'needs_decision'; the Warden asks, records the answer with
// `warden answer`, and relaunches with startAt: 'build'.

const SLUG = args.slug
const TIER = args.tier
const REPAIR = args.maxRepairRounds || 3
const REVIEW_ROUNDS = args.maxReviewRounds || 2

const PLAN = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    criteriaCount: { type: 'integer' },
    oneWayDoors: { type: 'array', items: { type: 'object', properties: {
      question: { type: 'string' }, why: { type: 'string' } }, required: ['question', 'why'] } },
  },
  required: ['summary', 'criteriaCount', 'oneWayDoors'],
}
const CRITIQUE = {
  type: 'object',
  properties: { concerns: { type: 'array', items: { type: 'object', properties: {
    severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
    concern: { type: 'string' }, suggestion: { type: 'string' } },
    required: ['severity', 'concern', 'suggestion'] } } },
  required: ['concerns'],
}
const BUILD = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    gatePassed: { type: 'boolean' },
    head: { type: 'string' },
    blocked: { type: ['string', 'null'], description: 'A one-way door the work needs that the plan did not list, as a question for the human; otherwise null' },
  },
  required: ['summary', 'gatePassed', 'head', 'blocked'],
}
const REVIEW = {
  type: 'object',
  properties: { findings: { type: 'array', items: { type: 'object', properties: {
    severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
    file: { type: 'string' }, line: { type: 'integer' },
    issue: { type: 'string' }, fix: { type: 'string' } },
    required: ['severity', 'file', 'issue', 'fix'] } } },
  required: ['findings'],
}
const REPORT = {
  type: 'object',
  properties: { digest: { type: 'string' }, reportPath: { type: 'string' }, prPath: { type: 'string' } },
  required: ['digest', 'reportPath', 'prPath'],
}

// Every prompt starts the same way; the role's own file carries the rest.
function brief(name, stage, ask) {
  return `Warden task "${SLUG}" (tier ${TIER}). Your name for logging is ${name}.
Start with \`warden brief ${SLUG}\`, then log \`warden event ${SLUG} "started" --role ${name} --stage ${stage}\`.
Log \`warden event ${SLUG} "<one-line result>" --role ${name}\` when you finish.

${ask}`
}

// Custom agent types load when a Claude Code session starts, so a session that
// installed Warden mid-way cannot see them yet. Fall back to the same role
// file read inline. The run still works, but the agent file's `tools:` limits
// only apply once a new session has loaded the agent types.
let inlineRoles = false
async function run(type, prompt, opts) {
  if (!inlineRoles) {
    try {
      return await agent(prompt, { ...opts, agentType: type })
    } catch (err) {
      if (!args.root || !/not found/.test(String(err && err.message))) throw err
      if (!inlineRoles) log('Warden agent types are not loaded in this session: using role files inline (tool limits apply from the next session)')
      inlineRoles = true
    }
  }
  return agent(`Before anything else, read your role file ${args.root}/agents/${type}.md and act as that role.\n\n${prompt}`, opts)
}

const mustFix = (f) => f.severity === 'blocker' || f.severity === 'major'
const failed = (reason, extra) => ({ status: 'failed', reason, ...extra })

// ---------- Plan ----------
if (args.startAt !== 'build') {
  phase('Plan')
  let plan = await run('warden-planner', brief('Mara', 'plan', 'Write plan.md and acceptance.json for this task.'), { schema: PLAN, label: 'Mara · plan' })
  if (!plan) return failed('planner did not finish')

  const lenses = TIER === 'L' ? [['Rex', 'scaling'], ['Ivy', 'adversarial'], ['Silo', 'deployment']]
    : TIER === 'M' ? [['Ivy', 'adversarial']] : []
  if (lenses.length) {
    const critiques = (await parallel(lenses.map(([name, lens]) => () =>
      run('warden-critic', brief(name, 'plan', `Review the plan through the ${lens} lens.`), { schema: CRITIQUE, label: `${name} · ${lens}` })
        .then((c) => c && c.concerns.map((x) => ({ ...x, from: name })))))).filter(Boolean).flat()
    const serious = critiques.filter(mustFix)
    log(`${critiques.length} plan concerns, ${serious.length} blocker/major`)
    if (serious.length) {
      plan = (await run('warden-planner', brief('Mara', 'plan', `Revise plan.md and acceptance.json to address these concerns:\n${JSON.stringify(serious, null, 2)}`), { schema: PLAN, label: 'Mara · revise' })) || plan
    }
  }

  const questions = plan.oneWayDoors.map((d) => `${d.question} (${d.why})`)
  if (TIER === 'L' && args.confirmTierL) {
    questions.push(`Tier L plan is ready (${plan.criteriaCount} acceptance criteria). Approve building it as planned?`)
  }
  if (questions.length) return { status: 'needs_decision', questions, plan: plan.summary }
}

// ---------- Build ----------
phase('Build')
const build = await run('warden-builder', brief('Deacon', 'build',
  `Implement the plan. You may run the gate up to ${REPAIR + 1} times (${REPAIR} repair rounds).`), { schema: BUILD, label: 'Deacon · build' })
if (!build) return failed('builder did not finish')
if (build.blocked) return { status: 'needs_decision', questions: [build.blocked], plan: build.summary }
if (!build.gatePassed) return failed('gate still failing after repair rounds', { summary: build.summary })

// ---------- Test ----------
if (TIER !== 'S') {
  phase('Test')
  const tests = await run('warden-tester', brief('Quinn', 'test', 'Cover every acceptance criterion with a test or check, then run the gate.'), { schema: BUILD, label: 'Quinn · test' })
  if (!tests) return failed('tester did not finish')
  if (!tests.gatePassed) {
    // A failing test from Quinn is usually a real bug: give the builder one go at it.
    const fix = await run('warden-builder', brief('Deacon', 'test', `The independent tester reports the gate failing:\n${tests.summary}\nFix the code (not the tests), commit, and rerun the gate.`), { schema: BUILD, label: 'Deacon · fix tests' })
    if (!fix || !fix.gatePassed) return failed('gate failing after independent tests', { summary: tests.summary })
  }
}

// ---------- Review ----------
phase('Review')
const reviewers = [{ name: 'Victor', type: 'warden-reviewer', lens: 'quality' }]
if (TIER !== 'S') reviewers.push({ name: 'Cipher', type: 'warden-security', lens: 'security', model: 'opus' })
if (TIER === 'L') reviewers.push({ name: 'Ivy', type: 'warden-reviewer', lens: 'adversarial' })

let findings = []
for (let round = 0; ; round++) {
  findings = (await parallel(reviewers.map((r) => () =>
    run(r.type, brief(r.name, 'review', `Review the diff through the ${r.lens} lens.`), { schema: REVIEW, label: `${r.name} · ${r.lens}`, ...(r.model ? { model: r.model } : {}) })
      .then((res) => res && res.findings.map((f) => ({ ...f, reviewer: r.name })))))).filter(Boolean).flat()
  const toFix = findings.filter(mustFix)
  log(`review round ${round + 1}: ${findings.length} findings, ${toFix.length} blocker/major`)
  if (!toFix.length || round >= REVIEW_ROUNDS) break
  const fix = await run('warden-builder', brief('Deacon', 'review', `Fix these review findings, commit, and rerun the gate:\n${JSON.stringify(toFix, null, 2)}`), { schema: BUILD, label: `Deacon · fix round ${round + 1}` })
  if (!fix || !fix.gatePassed) return failed('gate failing after review fixes', { findings: toFix })
}
const unresolved = findings.filter(mustFix)
if (unresolved.length) log(`${unresolved.length} blocker/major findings left after ${REVIEW_ROUNDS} fix rounds`)

// ---------- Report ----------
phase('Report')
const report = await run('warden-reporter', brief('Quill', 'report',
  `Write report.md and pr.md. Final review findings (unresolved blocker/major ones must lead):\n${JSON.stringify(findings, null, 2)}`), { schema: REPORT, label: 'Quill · report' })

return {
  status: unresolved.length ? 'done_with_findings' : 'done',
  digest: report ? report.digest : build.summary,
  reportPath: report && report.reportPath,
  prPath: report && report.prPath,
  unresolved,
  findingsTotal: findings.length,
}
