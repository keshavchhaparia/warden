# warroom

A design-council + build-team subagent pipeline for Claude Code, plus the
zero-dependency CLI that renders its live status dashboard. Backs the
`swarm` skill: **Mara** (architect) chairs a council with **Rex** (scaling),
**Ivy** (adversarial/blast-radius), and **Silo** (deployment), who
investigate independently, get their open questions consolidated and put to
the human in a real multi-round back-and-forth, and only then hand a written
contract to a build team (**Deacon**/**Wren**/**Quinn**/**Victor**/**Nora**/
**Cipher**) that implements it — each concurrent writer isolated in its own
git worktree, merged into one final branch at the end. Every stage runs as
real `claude` CLI processes in tmux, one per window, so you can attach and
watch any of them directly.

This repo exists for the same reason [vellum-review](https://github.com/keshavchhaparia/vellum)
does: keep an agent-facing tool's actual logic in one versioned place instead
of letting it drift into an inline improvisation every time the skill runs.

## What's here

- **`SKILL.md`** — the canonical skill definition. `~/.claude/skills/swarm/SKILL.md`
  is a symlink to this file — edit it here, not there.
- **`agents/`** — the full roster of persona subagent definitions this skill
  uses (council: architect, scaling-architect, adversarial-architect,
  deployment-architect; build team: backend-implementer, frontend-implementer,
  test-writer, backend-quality, frontend-quality, security-reviewer;
  orchestration: overseer). `~/.claude/agents/<name>.md` is a symlink to each
  file here for the ones this repo owns.
- **`bin/warroom-dashboard.js`** — zero-dependency CLI:
  `warroom-dashboard <status.json> <out.html>` renders the live status
  dashboard the skill publishes via Claude's `Artifact` tool on every poll
  tick. See `src/render.js` for the `status.json` shape.
- **`ISSUES.md`** — concrete bugs found by actually running this pipeline
  end to end (not theoretical) — read before changing the marker/polling
  mechanics, several of these are non-obvious.

## Using the CLI standalone

```sh
node bin/warroom-dashboard.js path/to/status.json path/to/dashboard.html
# or, if linked onto PATH:
npm link
warroom-dashboard path/to/status.json path/to/dashboard.html
```

No dependencies — just Node's `fs`/`path`. Re-run it any time `status.json`
changes; it's a pure render, no state of its own.

## Why local-only (for now)

This is a personal tool tuned to one Claude Code setup (agent file layout,
tmux conventions, the `Artifact` publish flow) — it hasn't been generalized
or hardened for other people's environments the way `vellum-review` has.
Keeping it as a local repo (not published) until the mechanism itself has
had more real runs is deliberate, not an oversight — see `ISSUES.md` for how
rough the first run actually was.

## Validated so far

Two real end-to-end runs against a throwaway scratch app, not simulated:

1. **Full pipeline once**: 4-person council (all real questions, real
   multi-round back-and-forth with the human) → written contract → two
   implementers in separate worktrees → clean `git merge --no-ff` of both →
   real smoke test against the merged code. Found and fixed the 6 issues in
   `ISSUES.md` along the way.
2. **Two independent tasks, genuinely concurrent, same repo**: two separate
   branches/worktrees created back-to-back with zero collision, two `claude`
   processes launched and doing real work (reading, editing, testing,
   committing) at the same wall-clock time in two different tmux sessions,
   each with its declared `--tools` restriction actually in effect. Verified
   after: each worktree's final diff touched only its own file, neither
   worktree's copy of the other's file changed, both branches existed
   independently on the shared repo throughout.

Not yet validated: the Test/Review stage (Quinn/Victor/Nora/Cipher) in a
real run — the first full run never reached it before the pipeline's design
was revisited. Cipher's `--model opus` fix in particular is confirmed to
work in isolation (CLI banner test) but not yet inside an actual swarm run.

## Status-page delivery model

The dashboard is a **snapshot, re-published on every poll tick**, not a
live-push page — this workspace's Artifact runtime only grants `downloads`
and `mcp` capabilities, no generic live-poll/shared-state one, so a page that
updates itself by fetching fresh data isn't available here. The page
self-reloads client-side on a timer (`src/render.js`) and picks up whatever
was most recently published. A genuinely live version (a local daemon
serving the page directly, `vellum-review`-style, possibly with the
council's questions answered in-browser instead of through the chat) is a
plausible v2 if this proves out — not built yet.
