'use strict';
// PostToolUse hook: turns agents' real tool calls into dashboard activity
// without asking them to report anything. Claude Code runs this after every
// matching tool call in every session, so it must be fast, silent and never
// fail: any error is swallowed and the hook exits 0.

const path = require('path');
const store = require('./store');

const ENDED = new Set(['done', 'stopped', 'failed', 'removed']);
const MAX_MESSAGE = 120;

function shorten(text) {
  const one = String(text).replace(/\s+/g, ' ').trim();
  return one.length > MAX_MESSAGE ? `${one.slice(0, MAX_MESSAGE - 1)}…` : one;
}

function inside(child, parent) {
  if (!child) return false;
  const rel = path.relative(parent, path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Which active task, if any, a tool call belongs to: the file it touched,
// the directory it ran in, or a worktree path named in a shell command.
function matchTask(input, tasks) {
  const ti = input.tool_input || {};
  const file = ti.file_path || ti.notebook_path;
  for (const t of tasks) {
    if (ENDED.has(t.stage)) continue;
    if (inside(file, t.worktree) || inside(input.cwd, t.worktree)) return t;
    if (typeof ti.command === 'string' && ti.command.includes(t.worktree)) return t;
  }
  return null;
}

function describe(input, task) {
  const ti = input.tool_input || {};
  const file = ti.file_path || ti.notebook_path;
  if (file) return `${input.tool_name} ${path.relative(task.worktree, path.resolve(file))}`;
  if (typeof ti.command === 'string') {
    const cmd = ti.command.split(task.worktree).join('.');
    return `$ ${cmd}`;
  }
  return input.tool_name;
}

// Warden's own CLI calls already log a richer event; repeating them as raw
// shell activity would only add noise.
function isWardenCall(input) {
  const cmd = (input.tool_input || {}).command;
  return typeof cmd === 'string' && /(^|[\s;&|/])warden(\.js)?\s/.test(cmd);
}

function handle(input, p = store.paths()) {
  if (isWardenCall(input)) return null;
  const tasks = Object.values(store.readState(p).tasks);
  const task = matchTask(input, tasks);
  if (!task) return null;
  const event = { slug: task.slug, kind: 'activity', message: shorten(describe(input, task)) };
  store.appendEvent(event, p);
  return event;
}

function runHook(stdinText) {
  try {
    handle(JSON.parse(stdinText));
  } catch { /* never break the session that triggered the hook */ }
}

module.exports = { handle, runHook, matchTask };
