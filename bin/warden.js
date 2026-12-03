#!/usr/bin/env node
'use strict';
// warden: the one CLI the Warden session and its agents use. All memory goes
// through here (src/store.js), so every write is locked, logged and visible
// on the dashboard the moment it happens.

const fs = require('fs');
const path = require('path');
const store = require('../src/store');
const tasks = require('../src/tasks');
const { loadPolicy, policyFile } = require('../src/policy');
const server = require('../src/server');
const { runHook } = require('../src/hook');

const ROOT = path.join(__dirname, '..');

const USAGE = `warden <command>

Tasks
  new --repo <path> --slug <slug> --tier S|M|L --task "<text>"   create branch, worktree and task files
  brief <slug>                         context pack every agent reads first
  event <slug> "<msg>" [--role r] [--stage s] [--kind k]   log progress (and move stage)
  decide <slug> "<decision>" [--why "<reason>"]           record a call made without asking
  ask <slug> "<question>"              queue a one-way-door question for the human
  answer <slug> <qid> "<answer>"       record the human's answer
  questions                            open questions across every task
  gate <slug>                          run setup + checks in the worktree; exit 1 on failure
  finish <slug> [--summary "<text>"] [--force]   mark done (needs a passing gate at HEAD)
  pr <slug> [--ready]                  push the branch and open a PR (draft unless --ready); needs done + gate at HEAD
  set <slug> key=value ...             set runId, stage, summary
  status [--json]                      every task, stage, gate, last activity
  remove <slug>                        remove the worktree (branch is kept)

Memory and policy
  learn <repo> "<lesson>"              teach a repo-specific rule to every future agent
  policy <repo>                        print the effective policy and its override file

Dashboard
  dashboard [--lan]                    start the live dashboard if needed and print its URL
  serve [--lan] [--port n]             run the dashboard server in the foreground

Setup
  doctor                               check this install end to end, with a fix for each problem
  hook                                 PostToolUse hook entry (reads JSON on stdin)
  where                                print this install's root (for workflow paths)`;

function parse(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = true;
      else { flags[key] = next; i++; }
    } else positional.push(a);
  }
  return { positional, flags };
}

function need(value, what) {
  if (value === undefined || value === true || value === '') throw new Error(`missing ${what}\n\n${USAGE}`);
  return value;
}

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

const SETTABLE = new Set(['runId', 'stage', 'summary', 'tier']);

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { positional: pos, flags } = parse(rest);
  const print = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));

  switch (cmd) {
    case 'new':
      return print(tasks.createTask({
        repo: need(flags.repo, '--repo'), slug: need(flags.slug, '--slug'),
        tier: need(flags.tier, '--tier'), task: need(flags.task, '--task'),
      }));
    case 'brief':
      return print(tasks.brief(need(pos[0], 'slug')));
    case 'event':
      tasks.logEvent(need(pos[0], 'slug'), {
        message: need(pos[1], 'message'), role: flags.role, stage: flags.stage, kind: flags.kind || 'note',
      });
      return print('logged');
    case 'decide':
      tasks.decide(need(pos[0], 'slug'), need(pos[1], 'decision'), flags.why === true ? '' : flags.why);
      return print('recorded');
    case 'ask':
      return print(tasks.ask(need(pos[0], 'slug'), need(pos[1], 'question')));
    case 'answer':
      tasks.answer(need(pos[0], 'slug'), need(pos[1], 'question id'), need(pos[2], 'answer'));
      return print('recorded');
    case 'questions':
      return print(tasks.openQuestions());
    case 'gate': {
      const { record, text } = tasks.gate(need(pos[0], 'slug'));
      print(text);
      process.exitCode = record.passed ? 0 : 1;
      return;
    }
    case 'finish':
      tasks.finish(need(pos[0], 'slug'), flags.summary === true ? null : flags.summary, { force: !!flags.force });
      return print('done');
    case 'pr':
      return print(tasks.openPr(need(pos[0], 'slug'), { draft: !flags.ready }));
    case 'doctor': {
      const doctor = require('../src/doctor');
      const info = store.readJson(store.paths().server, null);
      const results = doctor.checks({ healthy: !!info && await server.healthy(info.port) });
      print(doctor.format(results));
      process.exitCode = results.every((r) => r.ok) ? 0 : 1;
      return;
    }
    case 'set': {
      const slug = need(pos[0], 'slug');
      const fields = {};
      for (const pair of pos.slice(1)) {
        const eq = pair.indexOf('=');
        const key = pair.slice(0, eq);
        if (eq < 1 || !SETTABLE.has(key)) throw new Error(`can only set: ${[...SETTABLE].join(', ')}`);
        fields[key] = pair.slice(eq + 1);
      }
      tasks.setFields(slug, fields);
      if (fields.stage) store.appendEvent({ slug, kind: 'stage', stage: fields.stage, message: `stage → ${fields.stage}` });
      return print('updated');
    }
    case 'status': {
      const rows = tasks.status();
      if (flags.json) return print(rows);
      if (!rows.length) return print('no tasks');
      return print(rows.map((r) => `${r.slug}  [${r.tier}] ${r.stage}${r.stale ? ' (quiet 15m+)' : ''}  gate:${r.gate}  q:${r.openQuestions}  ${r.repo}\n    ${r.task}\n    last: ${r.last || '-'}`).join('\n'));
    }
    case 'remove':
      tasks.remove(need(pos[0], 'slug'));
      return print('removed (branch kept)');
    case 'learn':
      return print(`saved to ${tasks.learn(need(pos[0], 'repo'), need(pos[1], 'lesson'))}`);
    case 'policy': {
      const repo = path.resolve(need(pos[0], 'repo'));
      return print({ overrideFile: policyFile(repo), policy: loadPolicy(repo) });
    }
    case 'dashboard': {
      const info = await server.ensureServer({ lan: !!flags.lan, entry: __filename });
      return print(info.url);
    }
    case 'serve': {
      const { info } = await server.serve({ lan: !!flags.lan, port: flags.port ? Number(flags.port) : undefined });
      console.log(`warden dashboard: ${info.url}`);
      return; // keeps running
    }
    case 'hook':
      return runHook(readStdin());
    case 'where':
      return print(ROOT);
    default:
      print(USAGE);
      process.exitCode = cmd ? 1 : 0;
  }
}

main().catch((err) => {
  console.error(`warden: ${err.message}`);
  process.exitCode = 1;
});
