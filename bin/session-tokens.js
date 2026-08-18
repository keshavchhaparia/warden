#!/usr/bin/env node
// Real, accurate token accounting for one specialist window — the fix for
// ISSUES.md #12 (the live `↓ N tokens` badge is transient: it's part of
// Claude Code's "actively thinking" status line and disappears entirely
// once a window goes idle, so it can't answer "how many tokens has this
// window used so far" for anything that isn't mid-turn right now).
//
// The real source of truth is the session transcript Claude Code already
// writes to disk at ~/.claude/projects/<cwd-with-slashes-as-hyphens>/<uuid>.jsonl
// — every assistant turn's real API `usage` object, durable and summable.
//
// The problem that made this unsolved in #12: several specialists often
// share one worktree directory (e.g. every council window, or Quinn/
// Victor/Nora/Cipher all in the integration worktree during Test/Review),
// so several .jsonl files land in the same encoded project directory with
// no filename-level way to say which belongs to which window.
//
// The fix: every persona file's body opens with a unique, literal
// self-identification line — "You are **Mara**, ...", "You are **Quinn**,
// ...", etc. — and that exact text is part of the prompt pasted into that
// window's very first turn. Grepping each candidate .jsonl for that
// persona's fingerprint string unambiguously identifies its session file,
// even when several sessions share a directory. Verified live against a
// real 6-file shared directory (council + build specialists in one
// integration worktree): every file matched its correct, distinct persona
// with zero ambiguity.
//
// A second real finding, not obvious from the schema alone: Claude Code
// writes one JSONL line per *content block* in an assistant turn (a
// thinking block, a text block, a tool_use block, ...), and every one of
// those lines carries the *same* usage snapshot for that whole API call —
// summing every assistant-type line naively triple-or-quadruple-counts.
// Fixed by deduplicating on `message.id` before summing — verified against
// a real transcript where 20 unique API calls appeared as 40 JSONL lines.
//
// Usage: node session-tokens.js <workdir> <fingerprint>
//   <workdir>     the exact directory the target window was launched with
//                 (`tmux new-window -c <workdir>` / `-c <workdir>` on
//                 session create) — must match exactly, trailing slash and
//                 all, since that's what Claude Code encodes verbatim.
//   <fingerprint> a substring unique to the window you want — normally
//                 `You are **<Name>**` for a specialist, taken straight
//                 from that persona's own file.
//
// Prints one JSON line to stdout:
//   {"matched": "<uuid>.jsonl", "turns": N, "input_tokens": N,
//    "cache_creation_input_tokens": N, "cache_read_input_tokens": N,
//    "output_tokens": N, "total": N}
// or {"matched": null, "candidates": N} if nothing in the directory
// matched the fingerprint (wrong workdir, wrong fingerprint, or the
// session hasn't written anything yet).

const fs = require('fs');
const path = require('path');
const os = require('os');

function encodeProjectDir(workdir) {
  // Claude Code's own encoding: every '/' becomes '-'. Verified against
  // real ~/.claude/projects/ directory names, not assumed from the schema.
  return workdir.replace(/\//g, '-');
}

function sumUsage(jsonlPath) {
  const lines = fs.readFileSync(jsonlPath, 'utf8').split('\n').filter(Boolean);
  const seen = new Map(); // message.id -> usage, so multi-block turns count once
  for (const line of lines) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type !== 'assistant') continue;
    const msg = entry.message;
    if (!msg || !msg.usage || !msg.id) continue;
    if (!seen.has(msg.id)) seen.set(msg.id, msg.usage);
  }
  const total = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 };
  for (const usage of seen.values()) {
    for (const key of Object.keys(total)) total[key] += usage[key] || 0;
  }
  return { turns: seen.size, ...total, total: Object.values(total).reduce((a, b) => a + b, 0) };
}

function fileMatchesFingerprint(jsonlPath, fingerprint) {
  // Files can be a few hundred KB; a full read is cheap and correct —
  // don't assume the fingerprint is only in the first N bytes.
  const content = fs.readFileSync(jsonlPath, 'utf8');
  return content.includes(fingerprint);
}

function main() {
  const [, , workdir, fingerprint] = process.argv;
  if (!workdir || !fingerprint) {
    console.error('usage: session-tokens.js <workdir> <fingerprint>');
    process.exit(2);
  }

  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const projectDir = path.join(configDir, 'projects', encodeProjectDir(workdir));

  if (!fs.existsSync(projectDir)) {
    console.log(JSON.stringify({ matched: null, candidates: 0, reason: 'no project directory for this workdir' }));
    return;
  }

  const jsonlFiles = fs.readdirSync(projectDir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => path.join(projectDir, f));

  const matches = jsonlFiles.filter((f) => {
    try { return fileMatchesFingerprint(f, fingerprint); } catch { return false; }
  });

  if (matches.length === 0) {
    console.log(JSON.stringify({ matched: null, candidates: jsonlFiles.length }));
    return;
  }

  // Defensive: if more than one file matches (shouldn't happen in the
  // normal one-persona-per-task-stage design), prefer the most recently
  // modified one and say so, rather than silently picking arbitrarily.
  matches.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const chosen = matches[0];
  const result = sumUsage(chosen);
  console.log(JSON.stringify({
    matched: path.basename(chosen),
    ambiguous: matches.length > 1 ? matches.length : undefined,
    ...result,
  }));
}

main();
