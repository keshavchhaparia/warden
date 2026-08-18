# Warden

**You talk to the Warden. The Warden relays everything.**

A design-council + build-team subagent pipeline for Claude Code, plus the
zero-dependency CLI that renders its live status dashboard. The Warden is
the single point of contact — always exactly one, for the whole session,
no matter how many tasks are running. Everyone else is a role, not a fixed
individual: **Mara** (architect), **Rex** (scaling), **Ivy** (adversarial/
blast-radius), **Silo** (deployment), **Deacon**/**Wren** (implementers),
**Quinn** (tests), **Victor**/**Nora**/**Cipher** (quality/security review),
**Quill** (final report) can all be instantiated as many times as there are
active tasks — Task A's Mara and Task B's Mara are fully separate processes
with no shared memory, same isolation that already exists between Deacon
and Wren within one task.

**The Warden never runs a task's specialists directly — it delegates the
whole thing to a Deputy.** One Deputy per active task: a fully autonomous
sub-orchestrator that runs that task's council through Quill's final
report entirely on its own, in its own tmux session, surfacing upward only
via two markers — `QUESTION-FOR-WARDEN:` (a real human decision) and
`TASK-DONE:` (finished). This is what keeps the Warden's own context
proportional to the *number* of tasks running, not the volume of specialist
chatter inside any one of them — the thing that actually lets it run
several tasks at once without losing the thread on any of them.

```
                         YOU
                          |
                       WARDEN  ← always exactly one
              ┌───────────┼───────────┐
          Deputy A     Deputy B     Deputy C   ← one per active task
              |            |            |
        (that task's own full roster, fully isolated)
```

**Visibility is unconditional, not something you have to ask for.** The
Warden publishes the dashboard before the very first window of a task even
opens, not after you notice nothing's been shown yet. One URL covers every
task running in the conversation — if you already have the link from an
earlier task, a new one just shows up on the same board rather than getting
its own link.

This repo exists for the same reason [vellum-review](https://github.com/keshavchhaparia/vellum)
does: keep an agent-facing tool's actual logic in one versioned place instead
of letting it drift into an inline improvisation every time the skill runs.

## Setup

```sh
git clone https://github.com/keshavchhaparia/warden.git
cd warden
./setup.sh
```

That's the whole install. It symlinks `SKILL.md` and every `agents/*.md`
into your Claude Code config (`~/.claude` by default, or `$CLAUDE_CONFIG_DIR`
if you've set that), links `warden-dashboard` onto `PATH` via `npm link` if
`npm` is available, and checks for `tmux`/`claude` on `PATH` (both required —
see "Requirements" below). **Idempotent** — re-run it any time after
`git pull` to pick up changes; it refuses to overwrite anything at those
paths that isn't already one of its own symlinks, so it won't clobber an
unrelated file that happens to share a name. Start a new Claude Code
session afterward to pick up the skill.

**Requirements**: `tmux`, and the `claude` CLI on `PATH` (every specialist
and Deputy is a real, separate `claude` process in its own tmux window —
this isn't optional infrastructure, it's the whole mechanism). `npm` is
optional — without it, the skill still works, just calling
`node <repo>/bin/warden-dashboard.js`, `bash <repo>/bin/watch-windows.sh`,
and `node <repo>/bin/session-tokens.js` directly instead of the linked
`warden-dashboard`/`warden-watch`/`warden-tokens` shorthands (`SKILL.md`
already documents all three fallbacks).

## What's here

- **`SKILL.md`** — the canonical skill definition. `~/.claude/skills/warden/SKILL.md`
  is a symlink to this file — edit it here, not there.
- **`agents/`** — the full roster of persona subagent definitions this skill
  uses: **deputy** (runs one entire task autonomously, spawned by the
  Warden); council (architect, scaling-architect, adversarial-architect,
  deployment-architect); build team (backend-implementer,
  frontend-implementer, test-writer, backend-quality, frontend-quality,
  security-reviewer); **scribe** (Quill, the final-report specialist);
  orchestration (overseer). `~/.claude/agents/<name>.md` is a symlink to
  each file here for the ones this repo owns.
- **`bin/warden-dashboard.js`** — zero-dependency CLI:
  `warden-dashboard <status.json> <out.html>` renders the live status
  dashboard the skill publishes via Claude's `Artifact` tool whenever a
  task's state actually changes. See `src/render.js` for the `status.json`
  shape.
- **`bin/watch-windows.sh`** (linked as `warden-watch`) — the event-driven
  window watcher: given a stall threshold and one or more `session:window`
  tmux targets, it checks locally (no LLM cost) until a target's rendered
  output settles on a new marker or has gone stale, and only then prints a
  line — meant to be armed with the `Monitor` tool so an LLM call only
  happens when there's actually something to interpret. Replaced a fixed
  20-30s sleep-and-poll loop that, measured live, cost more tokens than the
  task's six build specialists combined — see `ISSUES.md` #13.
- **`bin/session-tokens.js`** (linked as `warden-tokens`) — real,
  cumulative per-window token accounting from the actual session
  transcript Claude Code writes to disk, not the transient `↓ N tokens`
  status-line badge (which vanishes once a window goes idle). Identifies
  the right transcript file even when several specialists share one
  worktree directory by matching each persona's unique self-identification
  line — see `ISSUES.md` #12.
- **`ISSUES.md`** — concrete bugs found by actually running this pipeline
  end to end (not theoretical) — read before changing the marker/polling
  mechanics, several of these are non-obvious.

## Using the CLI standalone

```sh
node bin/warden-dashboard.js path/to/status.json path/to/dashboard.html
# or, if linked onto PATH:
npm link
warden-dashboard path/to/status.json path/to/dashboard.html
```

No dependencies — just Node's `fs`/`path`. Re-run it any time `status.json`
changes; it's a pure render, no state of its own.

## Why local-only (for now)

This is a personal tool tuned to one Claude Code setup (agent file layout,
tmux conventions, the `Artifact` publish flow) — it hasn't been generalized
or hardened for other people's environments the way `vellum-review` has.
Keeping it as a local repo (not published) until the mechanism itself has
had more real runs is deliberate, not an oversight — see `ISSUES.md` for how
rough the first run actually was. Named and structured with eventually
open-sourcing it in mind, though — see `ISSUES.md`'s naming note.

## Validated so far

Two real end-to-end runs against a throwaway scratch app, not simulated:

1. **Full pipeline once**: 4-person council (all real questions, real
   multi-round back-and-forth with the human) → written contract → two
   implementers in separate worktrees → clean `git merge --no-ff` of both →
   real smoke test against the merged code. Found and fixed the issues in
   `ISSUES.md` along the way.
2. **Two independent tasks, genuinely concurrent, same repo**: two separate
   branches/worktrees created back-to-back with zero collision, two `claude`
   processes launched and doing real work (reading, editing, testing,
   committing) at the same wall-clock time in two different tmux sessions,
   each with its declared `--tools` restriction actually in effect. Verified
   after: each worktree's final diff touched only its own file, neither
   worktree's copy of the other's file changed, both branches existed
   independently on the shared repo throughout.

3. **Full pipeline through Review, a second task, three concurrent tasks**:
   a second contract (`POST /echo` + a form) taken all the way through
   council → merge (including a real conflict, resolved against the
   contract per issue #9) → Quinn's tests (25/25) → Victor/Nora/Cipher in
   parallel. Cipher's `--model opus` fix confirmed working *inside a real
   run*, not just isolated (`Opus 5` in the banner) — and it earned its
   keep: **Cipher found a real major-severity bug** (413/415 responses
   falling through Express's default handler, leaking a full stack trace
   and absolute filesystem paths, unauthenticated) that the other six
   agents — including both quality reviewers, whose own passing tests only
   asserted status codes — all missed. That's the entire design rationale
   for a different-model reviewer, actually paying off, not just a
   plausible-sounding idea. A third, fully independent task (`GET /ping`)
   ran genuinely concurrently with the above the whole time, on the same
   repo, with no interference — the dashboard also gained a `{tasks:[...]}`
   mode so one URL shows every active task on this board, not one per task.

## Status-page delivery model

The dashboard is a **snapshot, re-published on every real event**, not a
live-push page — this workspace's Artifact runtime only grants `downloads`
and `mcp` capabilities, no generic live-poll/shared-state one, so a page that
updates itself by fetching fresh data isn't available here. The page
self-reloads client-side on a timer (`src/render.js`) and picks up whatever
was most recently published. A genuinely live version (a local daemon
serving the page directly, `vellum-review`-style, possibly with the
council's questions answered in-browser instead of through the chat) is a
plausible v2 if this proves out — not built yet.

## State persists across restarts, not just across polls

The task list and the dashboard's own URL both live at `<wardenState>` —
`$CLAUDE_CONFIG_DIR/warden/overview.json`, defaulting to
`~/.claude/warden/overview.json` — a fixed, per-user location, deliberately
not inside any session's scratchpad. This is what lets a brand-new Warden
conversation, with zero memory of a previous one, rediscover tasks that are
still running (real, independent `tmux`/`claude` processes don't stop just
because the conversation that spawned them did), tell those apart from
tasks that died mid-run, and keep publishing to the *same* dashboard URL
rather than quietly starting a second one. See `SKILL.md` Step 1 and
`ISSUES.md` #15 for the mechanism and what's been validated live so far.
