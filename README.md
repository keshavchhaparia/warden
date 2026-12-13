# Warden

**One conversation, many features.** You talk to the Warden. It runs each
feature as its own background workflow in its own git worktree, proves
"done" with checks it runs itself, remembers everything on disk, and shows
it all on a live dashboard. It only interrupts you for decisions that
can't be undone.

v2 is a thin harness *on top of* Claude Code, not beside it. Claude Code
already provides workflows, subagents, worktrees, hooks and structured
output, so Warden only adds what is specific to you:

| Warden's job | How |
|---|---|
| Intake and risk tier (S/M/L) | `SKILL.md` + `policy/default.json` |
| Pipeline per tier | `workflows/feature.js` (a Workflow script) |
| "Done" is proven, not claimed | `warden gate` runs the repo's checks; `warden finish` needs a pass at HEAD |
| Memory across sessions | `~/.claude/warden/` (state, events, task files, per-repo learnings) |
| Human on the loop | one-way doors in policy; everything else decided and logged to `decisions.md` |
| Real-time visibility | `warden dashboard` (local server, Server-Sent Events) + a PostToolUse hook |
| Gets better over time | `warden learn` puts lessons into every future agent's brief |

## Requirements

- Node 18 or later (no npm dependencies)
- git, and Claude Code with background workflows and subagents
- The GitHub CLI (`gh`), signed in, if Warden should open PRs

## Setup

```sh
./setup.sh        # links skill + agents, puts `warden` on PATH, installs the activity hook
warden doctor     # checks the install and prints a fix for anything broken
npm test
```

`setup.sh` symlinks rather than copies, so the repo stays the live source.
Re-run it after every `git pull`. The CLI goes into `~/.local/bin` (set
`WARDEN_BIN_DIR` to change that), which must be on `PATH`.

Then, in any Claude Code session: "warden, build X in ~/code/pulse".

## CLI at a glance

```
warden new --repo <path> --slug <slug> --tier S|M|L --task "<text>"
warden status            every task, its stage, gate and last activity
warden questions         open one-way-door questions across tasks
warden answer <slug> <qid> "<answer>"
warden gate <slug>       run the repo's checks in the worktree
warden finish <slug>     mark done (needs a passing gate at HEAD)
warden pr <slug>         push the branch and open a draft PR
warden learn <repo> "<lesson>"
warden dashboard [--lan] start the live dashboard and print its URL
warden doctor
```

`warden` with no arguments prints the full list.

State lives in `~/.claude/warden/` (override with `WARDEN_HOME`). The
dashboard listens on port 7420 and every URL carries a per-install token.

## How a feature flows

```
you ─▶ Warden ─▶ warden new (branch + worktree) ─▶ Workflow (background)
                                                      │
   S:  Mara plan ─▶ Deacon build+gate ─▶ Victor review ─▶ Quill report
   M:  + Ivy critiques plan, Quinn tests independently, Cipher security (opus)
   L:  + Rex/Silo on the plan, Ivy reviews the diff, plan approval if policy says so
                                                      │
          one-way door? ─▶ ends as needs_decision ─▶ Warden asks you once ─▶ relaunch
                                                      │
                       Warden: warden finish (gate at HEAD) ─▶ digest to you
```

Agents never talk to you. They decide two-way doors themselves and record
them. A one-way door from the policy (schema, auth, billing, telephony,
infra, secrets, deletes) ends the run with a question instead.

## Layout

```
SKILL.md              the Warden's operating map
bin/warden.js         the CLI (all memory writes go through it)
src/store.js          locked, atomic state + append-only events
src/policy.js         default + per-repo policy, check and setup detection
src/gate.js           runs checks in the worktree, records exit codes at a commit
src/tasks.js          task lifecycle (new, brief, ask, gate, finish, learn, ...)
src/hook.js           PostToolUse hook -> dashboard activity
src/server.js         live dashboard server (SSE, token in URL)
src/dashboard.html    the dashboard page
agents/warden-*.md    roles: planner, critic, builder, tester, reviewer, security, reporter
workflows/feature.js  the tiered pipeline
policy/default.json   tiers, one-way doors, autonomy, repair limits
```

Per-repo overrides go in the file `warden policy <repo>` prints. That is
where you set `checks` when they can't be detected, or change
`autonomy.openPr` / `autonomy.draftPr` (default: open PRs, as drafts).

`warden doctor` checks the whole install (CLI, skill, agents, hook,
dashboard, gh sign-in) and prints a fix for anything broken.

## Lessons kept from v1

v1 drove `claude` TUIs through tmux and scraped the screen for markers.
About two thirds of its 20 logged bugs were that transport. Claude Code's
native workflows and structured output removed the transport entirely.
The lessons that still apply:

- A model grading its own work is too generous. Use separate reviewers,
  and a stronger model for security. In a v1 run, Cipher on Opus caught a
  stack-trace leak that six other agents missed.
- Rules that only live in prompts get broken. Enforce them in code where
  possible: the gate, `finish`, and tool restrictions on read-only roles.
- Windows and agents share no memory. Hand off through files (plan.md,
  acceptance.json, decisions.md), not through "remember what X said".
- Polling costs more than the work. Wait on notifications and push events.

The v1 code and its `ISSUES.md` are kept under the `v1` tag.
