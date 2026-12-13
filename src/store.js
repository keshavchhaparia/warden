'use strict';
// The Warden's memory. Everything that must survive a session ending lives
// here, on disk, under one home directory:
//
//   <home>/state.json        every task, its stage, questions, gate result
//   <home>/events.jsonl      append-only activity log (what the dashboard streams)
//   <home>/tasks/<slug>/     plan.md, acceptance.json, decisions.md, report.md, gate.json
//   <home>/repos/<key>/      per-repo policy.json and learnings.md
//   <home>/worktrees/<slug>  each task's git worktree
//
// Many agents call the CLI at once, so state.json is only ever changed under
// a lock and written atomically (temp file + rename). events.jsonl relies on
// O_APPEND, which keeps small single-line appends whole.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

function wardenHome() {
  if (process.env.WARDEN_HOME) return process.env.WARDEN_HOME;
  const claude = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(claude, 'warden');
}

function paths(home = wardenHome()) {
  return {
    home,
    state: path.join(home, 'state.json'),
    events: path.join(home, 'events.jsonl'),
    lock: path.join(home, 'state.lock'),
    server: path.join(home, 'server.json'),
    tasks: path.join(home, 'tasks'),
    repos: path.join(home, 'repos'),
    worktrees: path.join(home, 'worktrees'),
  };
}

const LOCK_STALE_MS = 10_000;
const LOCK_TIMEOUT_MS = 15_000;

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// A directory is the lock: mkdir is atomic. A lock older than LOCK_STALE_MS
// belongs to a process that died mid-write, so it is taken over.
function withLock(p, fn) {
  fs.mkdirSync(p.home, { recursive: true });
  const start = Date.now();
  for (;;) {
    try {
      fs.mkdirSync(p.lock);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try {
        if (Date.now() - fs.statSync(p.lock).mtimeMs > LOCK_STALE_MS) fs.rmSync(p.lock, { recursive: true, force: true });
      } catch { /* lock vanished between calls: just retry */ }
      if (Date.now() - start > LOCK_TIMEOUT_MS) throw new Error(`could not lock ${p.lock}`);
      sleepSync(20);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(p.lock, { recursive: true, force: true });
  }
}

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

function readState(p = paths()) {
  return readJson(p.state, { tasks: {} });
}

// Read-modify-write under the lock. `fn` mutates the state object in place.
function updateState(fn, p = paths()) {
  return withLock(p, () => {
    const state = readState(p);
    const result = fn(state);
    writeAtomic(p.state, JSON.stringify(state, null, 2));
    return result;
  });
}

function now() {
  return new Date().toISOString();
}

function appendEvent(event, p = paths()) {
  fs.mkdirSync(p.home, { recursive: true });
  const line = JSON.stringify({ at: now(), ...event });
  fs.appendFileSync(p.events, line + '\n');
}

function readEvents(p = paths(), limit = 200) {
  let text;
  try {
    text = fs.readFileSync(p.events, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const lines = text.split('\n').filter(Boolean);
  return lines.slice(-limit).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
}

function getTask(slug, p = paths()) {
  const task = readState(p).tasks[slug];
  if (!task) throw new Error(`no task "${slug}" (see: warden status)`);
  return task;
}

// Stable per-repo key: readable name plus a short hash of the absolute path,
// so two checkouts that share a folder name never share learnings.
function repoKey(repoRoot) {
  const hash = crypto.createHash('sha1').update(path.resolve(repoRoot)).digest('hex').slice(0, 8);
  return `${path.basename(repoRoot)}-${hash}`;
}

module.exports = {
  wardenHome, paths, withLock, writeAtomic, readJson,
  readState, updateState, appendEvent, readEvents, getTask, repoKey, now,
};
