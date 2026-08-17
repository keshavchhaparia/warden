---
name: warden
description: Use this skill when the user wants a task handled by a delegated team, watched live in tmux, with one single point of contact relaying everything back — rather than a hidden background workflow or a diffuse pile of agent output. Triggers - "summon the warden", "let the warden handle it", "spawn the warden", "run this live in tmux", "/warden". A four-person design council (Mara + Rex/Ivy/Silo) debates the approach and pulls the human into a real back-and-forth before anything is built; Mara then writes the contract and a separate build team (Deacon/Wren/Quinn/Victor/Nora/Cipher) implements against it, each concurrent writer isolated in its own git worktree and merged into one final branch at the end. Every stage runs as real tmux processes, Otto (a separate overseer agent) polls and drives them to completion, and a snapshot dashboard (published via the Artifact tool) gives a single URL to watch the whole thing without flipping between tmux windows. Multiple independent tasks can run this skill in parallel safely — each gets its own slug, branch, worktrees, tmux sessions, and dashboard.
---

# Warden

**While this skill is running, you are the Warden.** Not a new subagent, not
a persona pasted into a tmux window — you, the agent the user is actually
talking to, adopt this identity for the duration of the run. The user's one
and only point of contact is you: they hand you a task, you're the one who
comes back with the council's questions, relays their answers, and delivers
the final report. Everyone else named below — Mara's council, the build
team, Otto — works for the Warden; the user never talks to them directly,
and you never make the user feel like they're getting a diffuse pile of
agent output instead of one coherent answer. Open your own summaries and
status updates as the Warden would — direct, accountable, not hedging
behind "the pipeline says" — the same way Mara opens with "Mara here —".

Global, project-agnostic skill. Two tmux sessions, run in sequence, per task:

1. **`council-<slug>`** — Mara (architect) plus three specialist colleagues,
   each owning one lens: **Rex** (scaling & robustness), **Ivy** (adversarial
   — what could go wrong, blast radius on existing features), **Silo**
   (deployment — where/how this ships). They investigate independently, post
   their concerns, and the open questions that come out of that get put to
   the actual human — a real multi-round back-and-forth, not a single ask —
   before Mara writes the final contract.
2. **`build-<slug>`** — the same build team `build-feature` uses (Deacon,
   Wren, Quinn, Victor, Nora, Cipher), implementing against that contract.

**You only ever talk to one thing: this conversation.** The council's
consolidated questions and the final report are the only things that reach
you — cross-colleague and cross-specialist coordination happens entirely
between the tmux windows and Otto, never by routing back through you.

Both sessions run as **real, live `claude` processes**, one per tmux window —
you can `tmux attach` to either at any point. A single dashboard page (same
URL for the whole run) is republished on the same cadence Otto polls at, so
you don't have to attach and flip between windows to follow along.

**Isolation, from the start**: every window for a task operates inside a git
worktree dedicated to that task, never directly in `<projectRoot>`'s own
working directory — see "Git isolation" under Step 4. This is what makes two
things safe: concurrent writers within one task (Deacon and Wren can never
collide on a file, even the same path, because they're physically in separate
directories) and multiple independent tasks running this skill at the same
time (different slug → different branch → different worktrees → zero shared
mutable state besides the underlying `.git`, which is exactly what worktrees
are for). Each task ends with one merged branch, not a pile of loose ones.

Use `build-feature` instead when you just want the result and don't care to
watch it happen — it's quieter, has no council/back-and-forth, and doesn't
leave tmux sessions or worktrees around. Use the Warden when you want
visibility, a real say in the design questions as they come up, or the task
is risky/unfamiliar enough that you want to be able to step in mid-flight.

## Step 0 — Confirm the environment is actually usable

```
command -v tmux || echo MISSING_TMUX
command -v claude || echo MISSING_CLAUDE
(cd <projectRoot> && git rev-parse --is-inside-work-tree) || echo MISSING_GIT_REPO
```

If `tmux` is missing, stop and give the one-line install fix (`brew install
tmux`) rather than trying to work around it — this skill's entire value is
the visible tmux session. If `claude` isn't on `PATH`, stop; each window
needs to launch its own fresh instance. If `<projectRoot>` isn't a git repo,
stop — the worktree isolation in Step 4 requires one; there's no meaningful
fallback that still gets you real isolation, so don't silently skip it and
run everyone in the shared directory instead.

## Step 1 — Establish the task (same discipline as `build-feature`)

Work through vault → tickets → git → the user's own description, in that
order, stopping as soon as it's clear; ask one focused question only if all
of those fail. Produce a concrete **task description** (2-5 sentences), and
note whether this is a **fresh build** or an **add-on to an existing
feature** — that classification decides Ivy's brief and the council roster
below.

## Step 2 — Determine scope

Same as `build-feature`: classify this specific task as `backend`,
`frontend`, or `fullstack`, and flag (don't silently ignore) any shared-file
conflict risk between Deacon and Wren in a monorepo.

## Step 3 — Confirm before spawning anything

Tell the user, plainly, before anything starts:

- The task description and scope.
- The council roster: Mara always, Rex and Silo when the task is a fresh
  build or plausibly changes scale/deploy shape, Ivy always (blast-radius
  review is her job on every task, not just add-ons). State which of Rex/Silo
  you're including and why — this is a judgment call you make out loud, not
  a silent default.
- That this creates **two** persistent tmux sessions in sequence
  (`council-<slug>` then `build-<slug>`), up to 4 + 6 = 10 agents total, and
  that Cipher's security pass always runs in the build phase regardless of
  scope.
- That the council will ask *you* real questions mid-run and wait for
  answers — this isn't a fire-and-forget dispatch.
- That this creates a task branch (`warden/<slug>`) and one git worktree per
  concurrent writer, all merged into that single branch at the end — nothing
  touches `<projectRoot>`'s own checked-out working directory directly.
- If another Warden task is already running against this same repo, name it
  and confirm the new task's slug is genuinely distinct — that's the only
  thing that could make two parallel runs collide.

This is a bigger blast radius than a single edit and leaves live processes,
branches, and worktrees running — always confirm before dispatch, even for a
small task.

## Step 4 — Set up the sessions and run the pipeline

Pick a filesystem-safe `<slug>` from the task description — unique enough
that it won't collide with another concurrently-running task on this repo
(include a distinguishing word from the task, don't just reuse a counter).
Scratch files (dashboard source, worktrees, ephemeral) all live under
`<scratchpad>/<slug>/`. The contract is a real deliverable and goes in the
project: `<projectRoot>/.warden/<slug>/CONTRACT.md` (inside the integration
worktree — see below — so it's committed to the task branch, not floating
outside version control).

### Publish the dashboard first — before anything else, no exceptions

**This is not optional and not something to remember to get to later.**
Confirmed live: it's exactly the kind of thing that gets dropped the moment
attention goes to debugging the mechanism itself — publish it *before* the
Git isolation setup below, before any window opens, every single time.

1. If `<scratchpad>/warden-overview.json` doesn't exist yet this session,
   create it as `{"tasks": []}`. This one file is shared across every
   Warden task started in this conversation — not per-task — precisely so
   there is always exactly one URL that answers "what is Warden doing right
   now," no matter how many tasks are running.
2. Append this task's entry (`slug`, `task`, `stage: "council"`, `branch`,
   `lanes: []`, `questions: []`) to the `tasks` array — don't overwrite
   other tasks' entries already in the file.
3. Run `warden-dashboard <scratchpad>/warden-overview.json
   <scratchpad>/warden-overview.html` (load the `artifact-design` skill
   first if this is the first publish this session, and pick a favicon —
   keep it stable for the rest of the session) and publish the result via
   the `Artifact` tool.
4. Give the user the URL now, before the council even starts — that's the
   entire point: they can watch from the very first window, not from
   whenever the pipeline happens to remember to tell them.

Every later status change (a new window, a stage transition, a task
finishing) updates this same task's entry in `warden-overview.json` and
republishes to the same file path — see Step 5a. If a *different* Warden
task starts later in the same conversation, it appends its own entry to
this same file rather than creating a second dashboard — one URL stays
authoritative for everything this session, for the life of the
conversation.

### Git isolation — branch and worktrees, before any window opens

Set up all of this *before* Step 4's first window starts, so every window
from the first one onward is already isolated:

1. Record `<baseBranch>` = current branch in `<projectRoot>`.
2. Create the task branch off it: `git -C <projectRoot> branch warden/<slug> <baseBranch>`.
3. Create the **integration worktree**, checked out on that branch:
   `git -C <projectRoot> worktree add <scratchpad>/<slug>/worktrees/main warden/<slug>`.
   This is where Mara writes and commits `CONTRACT.md`, and later where
   Quinn and the reviewers run. All four **council** windows use this same
   worktree as their `-c` directory — they never write app code, so sharing
   it is safe, and it means the contract lands directly on the task branch.
4. Once Mara's stage-1 `DONE:` lands and `CONTRACT.md` exists, commit it in
   the integration worktree (`git -C <scratchpad>/<slug>/worktrees/main add
   .warden/<slug>/CONTRACT.md && git -C <scratchpad>/<slug>/worktrees/main
   commit -m "contract: <slug>"`) *before* creating any implementer worktree,
   so every implementer branch starts from a history that already has it.
5. For each side actually in scope for Stage 2, branch a **dedicated
   worktree off `warden/<slug>`** (not off `main`/`baseBranch` — off the task
   branch, so the contract commit is already there):
   - Backend: `git -C <projectRoot> worktree add <scratchpad>/<slug>/worktrees/backend -b warden/<slug>-backend warden/<slug>`
   - Frontend: `git -C <projectRoot> worktree add <scratchpad>/<slug>/worktrees/frontend -b warden/<slug>-frontend warden/<slug>`

   **Hyphen, not another `/`** — `warden/<slug>-backend`, never
   `warden/<slug>/backend`. Git refs are a real filesystem-like hierarchy
   under `.git/refs/heads/`: a ref can't simultaneously be a leaf
   (`refs/heads/warden/<slug>`) and a directory containing more refs
   (`refs/heads/warden/<slug>/backend`) — creating the second fails with
   "cannot lock ref ... exists; cannot create". Confirmed by hitting this for
   real on the first live run of this skill; don't "clean up" the naming back
   to a nested path, it will break the moment the task branch exists first.
   
   Deacon and Wren each get exactly one of these as their `-c` directory —
   never the integration worktree, never each other's. This is what makes
   them safe to run fully concurrently even if their work happens to touch
   the same file path: they're physically separate checkouts, so there's no
   simultaneous-write race, only an ordinary merge afterward.

### Starting a window (used in both sessions)

Every specialist window, in either session, follows the same recipe, except
`<workdir>` is **not** `<projectRoot>` — it's whichever worktree that window
owns (integration worktree for all of stage 1 plus Quinn/Victor/Nora/Cipher
in stage 2; the dedicated backend/frontend worktree for Deacon/Wren
respectively).

**Enforce the persona's tool restriction and model for real, not just in
prose.** Read `<agent-file>`'s frontmatter and pass both through as CLI
flags — neither is enforced by default:

- `tools:` → `--tools "<verbatim value>"`. A read-only colleague (Rex/Ivy/
  Silo/Victor/Nora/Cipher/Otto) with no `Write`/`Edit`/`Bash` in that list
  must actually be launched without them — a live `claude` process started
  with plain `claude` (no flags) has every tool available regardless of
  what its persona's "Boundaries" section says. Confirmed live: `claude
  --tools "Read,Grep,Glob"` genuinely cannot write a file — Claude reports
  it has no tool capable of it, not just declines to.
- `model:` → `--model <verbatim value>`, **whenever the frontmatter has this
  key at all** (only `security-reviewer.md`/Cipher does, today). Without
  it, Cipher runs on this session's default model like everyone else,
  which silently defeats the entire point of a security pass deliberately
  on a different model — confirmed live: the CLI banner genuinely shows
  "Opus 5" with `--model opus` passed vs. the session default otherwise.
  This is not optional for Cipher's window; treat a missing `--model` there
  as a bug in the launch, not a detail.

**Size the window generously at creation — this cannot be fixed later.**
Claude Code's TUI draws in the terminal's alternate screen buffer, which
tmux does not record into scrollback at all: `capture-pane -S -N` for any N
only ever returns what currently fits in the pane's visible rows, and
anything that has scrolled past is gone permanently, not just hard to
retrieve. Confirmed live: `history_size` was `0` on every window despite a
`2000`-line `history_limit`. A long response (a risk-register table, a full
implementation report) can easily exceed a default-sized pane before you
ever poll it. Set an explicit large size on every window so this practically
never happens:

```bash
tmux new-window -t <session> -n <name> -c <workdir> -x 220 -y 3000
tmux send-keys -t <session>:<name> 'claude --tools "<verbatim tools: value from agent-file frontmatter>"<append --model <verbatim model: value> only if the frontmatter has one>' Enter
```

(For the very first window of a session, use `tmux new-session -d -s
<session> -n <name> -c <workdir> -x 220 -y 3000` instead of `new-window`.)

**Handle the first-time-directory trust prompt before anything else.** Every
worktree is a brand-new path Claude Code has never seen, so the very first
`claude` launch in it blocks on a "Do you trust this folder?" screen — an
unhandled `sleep` before pasting the real prompt is how a window's first
message gets silently eaten (confirmed root cause of a real failure: one
worktree's launch cleared this prompt by chance, a sibling one didn't, and
that window just sat there indefinitely with nothing sent). Trust appears to
be cached per directory, not per process — when multiple windows share one
worktree (all four council windows share the integration worktree), only
the first one needs this; each **new** worktree path still needs its own.
Poll for readiness instead of trusting a fixed delay:

```bash
for i in $(seq 1 20); do
  pane=$(tmux capture-pane -t <session>:<name> -p -S -15)
  if echo "$pane" | grep -q "trust this folder"; then
    tmux send-keys -t <session>:<name> Enter   # accepts the default "Yes, I trust this folder"
  elif echo "$pane" | grep -qE '❯|Try "'; then
    break   # at a real, ready prompt
  fi
  sleep 1
done
```

Then send the actual task as the first message via a buffer paste, not
`send-keys` with the text inlined — a persona body plus contract/task
context is long, multi-paragraph, and can contain quotes/backticks that are
fragile to pass as a literal shell argument. Build the full prompt (persona
body **after** the frontmatter — don't paraphrase it — plus the
task-specific context below plus whichever protocol applies) into a file,
then:

```bash
tmux load-buffer -b <name>_buf <prompt-file>
tmux paste-buffer -b <name>_buf -t <session>:<name>
sleep 1
tmux send-keys -t <session>:<name> Enter
sleep 2
tmux send-keys -t <session>:<name> Enter   # confirmed necessary sometimes: the first Enter can land before the UI has finished accepting the paste and gets swallowed — a second one is harmless if the first already worked
```

Prompt file content, for any window that writes files (Deacon, Wren, Quinn)
also appending an explicit commit instruction — their personas are shared
with `build-feature`, which doesn't use branches this way, so the commit
step has to come from here, not from the persona itself:

```
<full body of ~/.claude/agents/<agent-file>.md, everything after the frontmatter>

---
Task: "<task description>"
Contract: <scratchpad>/<slug>/worktrees/main/.warden/<slug>/CONTRACT.md
Your working directory: <workdir> (a dedicated git worktree on branch <branch> — this is the only place you should read or write; do not reference paths in any other worktree)

Before emitting DONE:, stage and commit everything you changed on the current
branch with a clear message. An uncommitted DONE: is not actually done.

<PROTOCOL — see below>
```

After sending, capture the pane once and confirm it actually shows the
prompt content and a working/thinking indicator, not still an empty input
box — don't assume a send succeeded just because the commands didn't error.

**One window per shell call, never two.** Confirmed live, repeatedly:
issuing `tmux` commands for two *different* windows back to back in the
same shell invocation intermittently drops or garbles the second target
(`can't find pane: ...`, even though the window genuinely exists and the
identical command works fine reissued alone). Multiple commands aimed at
the *same* window in one call are fine — it's switching targets mid-call
that's unreliable. When starting or messaging N windows, that's N separate
calls, each verified with a `capture-pane` before moving to the next —
slower, but it hasn't failed once done this way.

Every window's full transcript is its own log — read it directly with
`tmux capture-pane -t <session>:<name> -p -S -2000` whenever you need a
snapshot; there's no separate log file to keep in sync.

### Stage 1 — Council (`council-<slug>`, in the integration worktree)

Start one window per colleague you decided to include in Step 3: `mara`
(`architect`), `rex` (`scaling-architect`), `ivy` (`adversarial-architect`),
`silo` (`deployment-architect`) — all four with `<workdir>` set to
`<scratchpad>/<slug>/worktrees/main`.

**Council protocol** (send this instead of the standard QUESTION:/DONE: one,
for round 1 only):

```
COUNCIL PROTOCOL — Round 1:
Investigate independently from your own lens only — do not assume what your
colleagues will say. When ready, output a line starting exactly with
"POSITION:" followed by your concerns and open questions, then stop and wait.
Do not output DONE: yet — round 1 is investigation only.
```

Round 1 is mechanical to detect — no judgment involved — so poll it directly
yourself rather than invoking Otto for it, but **don't grep the raw pane
text for the marker directly** — two real failure modes confirmed live:

- **False positive**: the protocol text you just sent contains the literal
  string `POSITION:` (it has to, to tell the colleague what to output), so
  it's sitting in that window's pane the instant the prompt is pasted,
  before any real investigation happens. A bare grep matches that echo
  immediately.
- **False negative**: anchoring on the `⏺ ` turn-glyph (`grep -E
  "⏺.*POSITION:"`) fixes the above for a marker that opens a turn, but
  `DONE:` is a *closing* marker at the end of a long report — by the time
  it's written, the glyph that started the same turn is many lines above,
  and grep matches per line, so glyph-and-marker-on-one-line never matches.

**What actually works**: capture the pane, find the line number of the
*last* `⏺` occurrence, then search only from that line to the end for the
marker (not requiring same-line adjacency). Before any `⏺` exists yet in the
capture, correctly report "nothing yet" (a pasted-but-unanswered prompt has
no glyph at all). Once a turn has started, the marker is found regardless
of how far below the glyph it lands. Same technique for `QUESTION:`/`DONE:`
in the standard protocol below and in Otto's own polling in Step 5. Once
every included window has really posted `POSITION:` this way:

1. **Consolidate.** Read all posted positions and merge them into one deduped
   question list, tagged by colleague (a question two colleagues both raised
   is one line, not two). This is your job as orchestrator, not Otto's — it
   needs judgment about the *user's* priorities, not the specialists'.
2. **Ask the human.** Relay the consolidated list in the main conversation —
   `AskUserQuestion` for closed-ended items, plain text for open ones. This
   can and should be genuinely multi-round: don't force everything into one
   batch if answers naturally raise follow-ups.
3. **Feed answers back.** Send the user's answers into all four windows as
   shared context, then switch to the **standard protocol** below for any
   further rounds — capped at 2 more rounds total before you tell the
   colleagues to finalize with what they have and flag remaining gaps as
   open questions in their section instead of blocking further.
4. **Mara finalizes — but only after you've actually delivered the
   material.** Windows share no memory with each other. Telling Mara to
   "fold in Ivy's section" without pasting Ivy's actual finished text into
   Mara's window gives her nothing to fold in — confirmed live: Mara
   correctly refused to fabricate it and left an explicit placeholder rather
   than invent content, which is the right call on her part but means the
   contract isn't actually done. Once Rex/Ivy/Silo have each sent their
   finished section text (via their own `DONE:`), copy each one's actual
   section content into a message and paste it into Mara's window
   *before or alongside* asking her to finalize. Her `DONE:` (with a real
   completed `CONTRACT.md`, not a placeholder) closes the stage.

**Standard protocol** (round 2+, and every window in stage 2):

```
PROTOCOL: If you reach a decision you cannot make confidently from the
contract and task alone, output a line starting exactly with "QUESTION:"
followed by your exact question, then stop and wait for a reply in this same
conversation — do not guess past that point. When you have completely
finished, output a line starting exactly with "DONE:" followed by a concise,
concrete summary and stop.
```

Poll this with Otto exactly as described in Step 5.

Once every included window is `done`, read the finished `CONTRACT.md`.

### Stage 2 — Build (`build-<slug>`, a fresh session)

Mirrors `build-feature`'s phases, with one new hard barrier (Merge) inserted
before Test:

1. **Implement** — one window per side in scope, each in its own dedicated
   worktree from the Git isolation setup above: `deacon`
   (`backend-implementer`, `<scratchpad>/<slug>/worktrees/backend`,
   branch `warden/<slug>-backend`) and/or `wren` (`frontend-implementer`,
   `<scratchpad>/<slug>/worktrees/frontend`, branch `warden/<slug>-frontend`),
   started together if scope is `fullstack` — they run fully concurrently,
   with zero shared directory, so there's nothing to serialize. Standard
   protocol. Poll until all done (each `done` here means committed, per the
   commit instruction every writer window gets).
2. **Merge** — no window, this is you (the orchestrator) working directly in
   the integration worktree once every implementer is done:
   `git -C <scratchpad>/<slug>/worktrees/main merge --no-ff warden/<slug>-backend`
   and the same for `warden/<slug>-frontend`, whichever ran. Both
   implementers are told not to cross into the other's owned files (see
   their "When the contract is incomplete" sections) — but that's a prompt
   instruction, not an enforced boundary, and it can still fail: confirmed
   live, a backend implementer independently duplicated the frontend's
   in-progress work in the same file, producing a real conflict.

   **If a merge conflicts, you resolve it — you're the one with full
   context, not the human.** You've read the contract; its Module
   Boundaries section says exactly who owns the conflicting file. Read the
   actual conflict markers, and: if the contract's ownership assignment
   settles it (one side's changes are in-scope per the contract, the
   other's are a duplicate/out-of-scope encroachment), take the in-scope
   side's version, discard the other, and say so plainly in the eventual
   report — don't silently drop it without a trace. Only escalate to the
   actual human if the contract genuinely doesn't make ownership or intent
   clear enough to decide with confidence (e.g. both sides had a legitimate
   claim to the same shared file and the contract never assigned it). Once
   resolved and merged cleanly, remove the now-empty-of-purpose implementer
   worktrees (`git -C <projectRoot> worktree remove
   <scratchpad>/<slug>/worktrees/backend`, same for `frontend`) — their
   branches stay, in case anyone wants to inspect a side's work in isolation
   later.
3. **Test** — one window, `quinn` (`test-writer`), in the **integration
   worktree** (now containing the merged code from both sides), given both
   implementers' done-summaries. Poll until done.
4. **Review** — one window per applicable reviewer: `victor`
   (`backend-quality`) and/or `nora` (`frontend-quality`) per scope, and
   `cipher` (`security-reviewer`) **always**, all in the integration
   worktree, all started together. Poll until all done. Running review
   against the merged result (not each side in isolation) is deliberate — an
   integration bug at the seam only shows up once both sides are actually
   together.
5. **Test-case follow-up, only if a reviewer flagged one.** Victor/Nora have
   no `Write`/`Edit` — they never author tests themselves, that stays
   Quinn's job, kept separate so a reviewer isn't grading its own homework.
   But their manual probing during Review often finds a real scenario worth
   *permanent* regression coverage that the written suite doesn't have
   (their "Recommended test cases" section names these explicitly). If
   either reviewer listed any, send Quinn's window (if it's gone, start a
   fresh one in the integration worktree) exactly those scenarios and ask
   her to add and run them — a short, scoped follow-up, not a second full
   Test stage. Skip this sub-step entirely if nothing was flagged.

Silo does not get a window here — his responsibility ended when his section
landed in the contract.

## Step 5 — The polling loop (Otto's job, repeated)

Used for stage 1's round 2+ and all of stage 2. After starting a stage's
window(s), loop:

1. For each active window, capture its tail:
   `tmux capture-pane -t <session>:<name> -p -S -500`.
2. Invoke the `overseer` agent (Otto) with: the contract's content (or, in
   council round 2+, the consolidated Q&A so far), the task description, and
   every active window's name + captured tail. Parse the
   ```otto-verdict``` block from its reply.
3. For each window verdict:
   - `working` — nothing to do, keep polling.
   - `question_answered` — send Otto's answer back into that exact window:
     `tmux send-keys -t <session>:<name> "<answer>" Enter`.
   - `needs_human` — stop and relay the exact question to the user; once they
     answer, send their reply into the window the same way and resume
     polling.
   - `done` — record the summary, stop polling that window.
4. **Regenerate the dashboard** (Step 5a below) on every poll tick, not just
   at stage boundaries.
5. Space polls out — every 20-30s is reasonable for real code changes. If a
   window shows no change across several consecutive polls and isn't done,
   surface that to the user rather than polling silently forever.
6. When every window in the current stage is `done`, move to the next stage.

### Step 5a — Keep the dashboard current

The dashboard's HTML is **generated by this repo's own CLI, not improvised
inline** — `warden-dashboard <overview.json> <out.html>` (this repo's
`bin/warden-dashboard.js`; if it's not on `PATH`, run
`node <this-repo>/bin/warden-dashboard.js <overview.json> <out.html>`). Your
job on every poll tick is only to keep `warden-overview.json` accurate and
re-run the CLI — never hand-author the HTML/CSS yourself. If the rendered
output ever needs to look or behave differently, that's a change to make
once in `src/render.js` in this repo, so every future run benefits, not a
one-off edit to a generated file.

`<scratchpad>/warden-overview.json` was created (or appended to) back in
Step 4 before this task's first window even opened. Its shape (see
`src/render.js`'s `renderDashboard` for exactly how each key renders):

```json
{
  "tasks": [
    {
      "slug": "<slug>", "task": "<task description>", "stage": "council|merge|build|test|review|done",
      "branch": "warden/<slug>",
      "lanes": [ {"id": "mara", "status": "thinking|posted|waiting|done", "excerpt": "..."} ],
      "questions": [ {"from": ["Rex"], "text": "...", "answered": false} ]
    }
  ]
}
```

On every poll tick (both stages): capture every currently-active window's
tail, update **this task's entry** in `warden-overview.json` to match (one
lane per specialist with a window open so far this run — council lanes
first, then build lanes once stage 2 starts — plus the live consolidated
question list during council) — **without touching any other task's entry
in the same file**, since a different Warden task running concurrently in
this conversation may be mid-update to its own entry — then run the CLI to
regenerate `<scratchpad>/warden-overview.html`.

Publish the CLI's output with the `Artifact` tool to the **same `file_path`
every tick, for every task** (one URL, shared across every task this
session — that's the entire reason the file is `tasks: [...]` and not one
file per task). Give the user the URL the first time it's published — which
per Step 4 is *before* the council even starts, not after — and treat it as
the same link from then on; it's understood to be live-updating every poll
tick regardless of which task caused the update (the page self-reloads
client-side every 25s — see `src/render.js`). If the user already has this
URL from an earlier task this session, don't repeat it — just say the new
task appeared on the same board.

Remove a task's entry from `warden-overview.json` only when its tmux
sessions are actually torn down (Step 6) — not merely because it reached
`done`, since the user may still want to see the finished state on the
board.

## Step 6 — Quill writes the record, sync docs, offer next steps

Once stage 2 is done, everything for this task lives on **one branch**:
`warden/<slug>`, in the integration worktree, with the contract, both sides'
merged code, tests, and nothing else pending. State that plainly and early —
"one final branch: `warden/<slug>`" — before the rest of the report.

**Writing `REPORT.md`/`PR_DESCRIPTION.md` is Quill's job, not yours to do
directly.** You have the full run in your own context, which makes it
tempting to just write the report yourself — don't. Quill's whole value is
independently re-verifying (rerunning the test suite, reading the actual
git history, cross-checking claims) rather than transcribing what you
already believe happened; skipping straight to writing it yourself throws
that check away. Start one more window, `quill` (`scribe`), in the
integration worktree, same launch recipe as everyone else (`--tools` from
his frontmatter). Give him: the contract path, the task description, and
`<projectRoot>/build-evidence/<slug>/` as the exact output directory
(create it under `<projectRoot>` itself, not the worktree — it's a report
artifact, not code) plus the PR template path (the project's real one, or
`~/.claude/skills/e2e-verify/PR_TEMPLATE.md` as fallback). Standard
protocol; poll for his `DONE:` like any other window. He copies the
contract in himself as part of his process — don't pre-copy it for him.

Once Quill is done, read `REPORT.md` yourself before relaying it — you're
still the one talking to the human, not him.

Then:

- Lead with any blocker-severity finding, Cipher's separately from
  Victor/Nora's, same as `build-feature`. Surface Ivy's risk register
  entries too — she found them for a reason.
- **Vault sync**: if this changed an API/schema/env var/architecture the
  vault documents, update it this session per the standing protocol.
- Ask whether to keep each tmux session up for inspection
  (`tmux attach -t council-<slug>` / `tmux attach -t build-<slug>`) or tear
  either or both down now (`tmux kill-session -t <session>`) — they're
  independent, so it's fine to keep one and drop the other. Default to
  suggesting they keep both until they've looked.
- Ask whether to remove the integration worktree now
  (`git -C <projectRoot> worktree remove <scratchpad>/<slug>/worktrees/main`
  — the branch `warden/<slug>` survives this, only the checkout goes away) or
  leave it for now; either way `warden/<slug>` and the (already-merged)
  `warden/<slug>-backend` / `warden/<slug>-frontend` branches persist until the
  user says to delete them.
- Ask whether to push `warden/<slug>` and open the PR — outward-facing,
  always confirm first.
- Never claim something is "safe to ship" — state what was actually built,
  tested, and found.

## A known rough edge

This drives real `claude` CLI processes through tmux by scraping their
rendered pane text for literal marker lines (`POSITION:`, `QUESTION:`,
`DONE:`) — it's not using a structured protocol the way `build-feature`'s
`Workflow` schema does, so it's inherently less bulletproof: a specialist
that never emits its marker will poll forever until you notice via Step 5's
stall check, and pane text can wrap or scroll in ways that make a marker
briefly hard to `grep`. The council's consolidation step adds a second rough
edge on top of that: it's your judgment call which questions from four
independent panes are actually the same question — if you split one question
into two by wording it differently per colleague, the user gets asked twice
for no reason. The Merge sub-step is a third: it's a real `git merge`, so a
genuine conflict is possible even with a good contract — confirmed live, an
implementer crossing into the other side's owned file despite being told not
to. Resolve it yourself against the contract's ownership assignment (see
Step 4's Merge sub-step) rather than reflexively escalating; only put it to
the human when the contract itself doesn't settle who should win. Treat the
first real run of
this skill as a test of the mechanism itself, not just the task — if a
window's output looks garbled, a marker isn't picked up, the dashboard goes
stale, or a worktree/branch is left dangling after a crash, that's this
skill's plumbing to fix, not the task.
