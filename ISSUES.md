# Issues found running this end to end

Found on the first real run of this skill's council mechanism (task: adding
a `/health` endpoint + status badge to a throwaway scratch app, 2026-08-17).
All are concrete and reproduced live, not theoretical. Naming note: this
project was called `warroom`/the skill `swarm` at the time these were found
and fixed — renamed to Warden shortly after. Literal captured terminal
output below (error messages, branch names) still shows the old names; they
were real at the moment of capture. Everything else refers to the current
name.

## 1. Mara does not reliably emit the literal `POSITION:`/`DONE:` marker

The council/standard protocols require specialists to output a line starting
with an exact marker string. Rex, Ivy, and Silo all complied on the first
try. Mara did not — twice, even after an explicit correction telling her the
literal required format ("your NEXT message must begin with a line
containing exactly these 9 characters..."). She consistently narrates her
findings in prose and states her conclusion ("Proceeding to write the
contract now" / "the contract is written to ...") instead.

Her actual output content was substantively fine — this is a formatting
compliance issue, not a reasoning one. But it means naive marker-scraping on
her window specifically is not reliable.

**Not yet fixed.** Options worth trying: (a) move the marker instruction
into her own persona file (`agents/architect.md`) rather than only the
task-suffix prompt, since it's possible instructions embedded earlier /
more prominently in context are followed more reliably than ones appended
at the end; (b) fall back to semantic detection (ask the `overseer` agent
"has this window finished round 1?") specifically for her window instead of
grepping; (c) accept it and have the orchestrator treat "no more tool calls
+ a sentence that reads like a conclusion" as an implicit done-signal for
her specifically.

## 2. Git ref collision: `swarm/<slug>/backend` vs `swarm/<slug>`

Original design named the task branch `swarm/<slug>` and implementer
branches `swarm/<slug>/backend` / `swarm/<slug>/frontend`. Git refs are a
real hierarchy under `.git/refs/heads/` — a ref can't be simultaneously a
leaf and a directory containing more refs, so creating the nested branch
after the task branch already exists fails outright:

```
fatal: cannot lock ref 'refs/heads/swarm/health-check/backend': 'refs/heads/swarm/health-check' exists; cannot create 'refs/heads/swarm/health-check/backend'
```

**Fixed** in `SKILL.md` (branch prefix now `warden/` after the rename):
implementer branches are `warden/<slug>-backend` / `warden/<slug>-frontend`
(hyphen, sibling ref — not nested) with an explicit note in the skill
explaining why, so it doesn't get "cleaned up" back to the more
natural-looking nested form later.

## 3. A tmux window can silently never get `claude` started

Spawned four windows via `tmux new-window` + `tmux send-keys ... "claude"
Enter` + a fixed `sleep`, then pasted each window's prompt. One window's
`claude` launch and/or the subsequent paste silently failed — no error
surfaced at the time, the window just sat at an empty shell/welcome prompt
indefinitely while the other three proceeded normally. Only caught by
manually capturing every pane before trusting the batch had worked.

**Root cause confirmed** (found while validating the mechanism a second
time): every worktree is a brand-new directory Claude Code has never seen,
so the very first `claude` launch in it blocks on a "Do you trust this
folder?" prompt before accepting any real input. The four council windows
all shared one worktree (the integration worktree), so only the first of
them actually hit this screen — apparently absorbed harmlessly by the
existing `sleep` + first send. The two build-phase windows each got their
**own new** worktree (backend, frontend) — one window's timing happened to
clear the trust prompt, the other's paste landed while the prompt was still
up and was lost. Trust appears to be cached per-directory, not per-process.

**Fixed**: `SKILL.md`'s window-start recipe now polls the pane for the trust
prompt and sends `Enter` to accept it (harmless no-op if the prompt never
appeared) before proceeding, instead of trusting a fixed `sleep`. Also
switched the actual prompt delivery from `send-keys` with the text inlined
as a shell argument to `load-buffer`/`paste-buffer`, and added a second
defensive `Enter` after paste — observed empirically that a lone `Enter`
right after a paste sometimes doesn't register (swallowed by a UI
transition still settling), and a redundant second one is harmless.

## 5. Persona tool restrictions were prose-only, not enforced

Every read-only colleague/reviewer persona (Rex, Ivy, Silo, Victor, Nora,
Cipher, Otto) declares a restricted `tools:` list in its frontmatter and a
"Boundaries" section saying it never writes application code. In this
skill's tmux execution model this was **never actually enforced** — each window is
a plain `claude` process with every tool available by default; the
frontmatter's `tools:` field only gets enforced by the harness when a
persona runs through the proper Agent/Task subagent mechanism (as
`build-feature`'s headless `Workflow` does), not when its prompt is just
pasted into a freshly-launched CLI session. Nothing was technically stopping
Rex from running `Write` if he'd decided to, despite his own instructions
saying he can't.

**Fixed**: confirmed `claude --tools "Read,Grep,Glob"` (a real CLI flag,
`claude --help`) genuinely restricts the session — asked to write a file,
Claude reported `WRITE_BLOCKED` because "there is no Write, Edit, or Bash
tool exposed to me here," not merely declining. `SKILL.md`'s window-start
recipe now passes each persona's frontmatter `tools:` value straight through
via `--tools` when launching that window, so the boundary is real. Caveat
confirmed at the same time: `--tools` only restricts *built-in* tools —
any connected MCP/third-party tools remain reachable regardless. Not a
practical issue for personas that never reference them, but worth knowing
if a future persona's boundary needs to exclude a connected integration too.

## 6. Cipher's `model: opus` was equally prose-only

Same bug class as #5, worse consequence: `security-reviewer.md`'s whole
design rationale is running on a *different model* than whoever wrote the
code, specifically so it doesn't share their blind spots. Nothing in the
original launch recipe passed that through — a live `claude` process just
uses the session's default model unless told otherwise, so Cipher would
have silently run on the same model as Deacon/Wren/everyone else, defeating
the entire reason this persona is a separate reviewer.

**Fixed**: confirmed `--model opus` genuinely switches the running model
(CLI banner changes from "Sonnet 5" to "Opus 5"). `SKILL.md`'s window-start
recipe now reads `model:` from frontmatter whenever present (today, only
Cipher's has one) and passes it through. Never actually triggered in the
first dry run — that run never reached the Review stage — so this was
caught by auditing the mechanism, not by observing it fail live. Worth
remembering: things that were never exercised in a run aren't validated by
that run, however successful it looked.

## 4. Anchored marker-detection regex misses Claude Code's own turn glyph

First polling script used `grep -q "^POSITION:"` (anchored to line start).
Claude Code's TUI prefixes the first line of every assistant turn with its
own `⏺ ` glyph in the rendered pane text, so even a fully-compliant
specialist's message (literally starting with `POSITION:`) renders as
`⏺ POSITION: ...` in `tmux capture-pane` output — which an anchored regex
never matches. This produced a false "nobody has posted yet" read for
several minutes while three of the four colleagues had, in fact, already
complied correctly.

**First fix, incomplete**: drop the `^` anchor; match `POSITION:`/
`QUESTION:`/`DONE:` anywhere in the captured tail rather than requiring it
to be the first character of a line. This traded the false-negative for a
false-positive, and the trade landed badly: the council protocol prompt
itself *contains the literal marker string* ("output a line starting
exactly with 'POSITION:'...") — every window's pane has that text sitting
in its own scrollback from the moment the prompt is sent, before either
colleague has done anything. A plain unanchored grep matches that instantly.
Confirmed live on a second real run: a monitor reported both colleagues
"posted" within seconds of sending the prompt, before either had actually
investigated anything — pure false positive, would have led straight into
consolidating and asking the human questions from a prompt template, not
from real findings.

**Actually fixed**: anchor on Claude Code's own `⏺ ` turn-start glyph
instead of the marker text alone — `grep -E "⏺.*POSITION:"` (same pattern
for `QUESTION:`/`DONE:`). The glyph only ever precedes genuine assistant
output; pasted-in prompt text sitting in the pane has no glyph in front of
it, so this can't match an echoed instruction. Confirmed live: correctly
reports "not yet" immediately after sending the prompt, and correctly flips
to true once a colleague's real turn actually contains the marker.
