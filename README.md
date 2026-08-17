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
