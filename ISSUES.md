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

**Actually fixed, then found still-incomplete on the very next run**: anchor
on Claude Code's own `⏺ ` turn-start glyph — `grep -E "⏺.*POSITION:"`. Works
for a marker that's the first thing said in a turn (`POSITION:` always is).
Fails for `DONE:`, which is a *closing* marker at the end of a long,
multi-paragraph report — by the time the model writes `DONE:`, the glyph
that opened that same turn is many lines earlier, and grep matches per line,
so `glyph.*DONE:` never matches within one line. Confirmed live: Ivy had
genuinely finished (visible `DONE:` at the end of her risk register) while
this exact check reported "not yet" the whole time.

**Properly fixed**: don't require the glyph and the marker on the same
line — find the *last* `⏺` line in the capture, then search everything
from that line to the end of the pane for the marker, not just that one
line. A prompt that's merely been pasted in (not yet responded to) has no
glyph at all, so this still correctly reports "nothing yet" before any real
turn starts; once a turn has started, the marker is found regardless of how
many lines separate it from the glyph that opened the turn.

## 7. `tmux capture-pane -S` cannot see anything that has scrolled past — Claude Code's TUI keeps zero real scrollback

The single biggest structural finding of the second validation run.
`tmux list-panes -F "history_size=#{history_size} history_limit=#{history_limit}"`
showed `history_size=0` with `history_limit=2000` on every council window —
despite a generous configured limit, tmux had recorded *zero* lines of
actual scrollback. Root cause: Claude Code's TUI draws in the terminal's
alternate screen buffer (the same mechanism `vim`/`htop`/`less` use), and
tmux does not push alt-screen output into history — `capture-pane -S -N`
for any N only ever returns whatever currently fits in the pane's visible
rows (38 in a `170x38` pane, 24 in an `80x24` one). Anything that scrolled
past that is **permanently gone**, not just hard to reach — no `-S` value
recovers it. This is why issue #4's "search the whole tail" fixes only work
up to the pane's actual height; a long enough response (Ivy's risk-register
table alone was longer than 38 rows) pushes its own opening lines out of
any capturable window before you ever poll.

**Mitigation, not a full fix**: size windows generously *at creation time*
(`tmux new-window`/`new-session` accepts `-x`/`-y`; used `-y 3000` in
testing) so a normal response is unlikely to ever fill the visible area.
Confirmed this must happen at creation — resizing a pane that already has
content does not retroactively recover anything already lost, though it
does stop future loss from that point on. `SKILL.md`'s window-start recipe
should set an explicit large `-y` on every `new-window`/`new-session` call;
not yet propagated there as of this writing. There is no way to get real
scrollback back short of not using the alternate screen at all, which isn't
something this skill controls (that's Claude Code's own TUI).

## 8. Telling a colleague to "include X's section" doesn't work — windows share no memory

Told Mara to "finalize CONTRACT.md, folding in Ivy's section" without
actually pasting Ivy's finished text into Mara's window. Mara correctly
refused to fabricate it — she left an explicit placeholder noting the
section "was not actually delivered into my context in this thread" rather
than inventing content or silently dropping the instruction. Good discipline
on her part; a real gap in the orchestration logic on the human/orchestrator
side: each tmux window is a fully isolated `claude` process with zero shared
context — an instruction that references another window's output by name is
meaningless unless that output is actually delivered into the target
window's own conversation.

**Fixed procedurally, not yet worded into `SKILL.md`**: the orchestrator
must paste each colleague's actual finished section text into Mara's window
before or alongside asking her to finalize — never just reference it by
name and assume she has it. Worth adding to Step 4's consolidation
instructions explicitly, since it's an easy mistake to repeat (it read as
obviously correct to write "folding in Ivy's section" without noticing nothing
had actually carried her text across).

## 9. Batching multiple windows' tmux commands in one shell call is unreliable

Observed repeatedly (at least 3 times across both validation runs): when a
single Bash call issues `tmux send-keys`/`load-buffer`/`paste-buffer`
targeting two *different* windows back to back, the second target
intermittently fails silently or with a garbled error like
`can't find pane: build-echo-endpointen` (a mangled concatenation of the
correct target and a fragment of the next window's name) — even though the
window genuinely exists and the exact same command succeeds when reissued
as its own isolated call immediately after. The first target in the batch
consistently succeeds; it's specifically later targets in the same call
that are at risk.

**Not root-caused** — plausibly a race between tmux's own command queue and
however the calling harness pipes multiple shell commands through in one
invocation, but not confirmed. **Practical mitigation that has worked every
time**: never batch two different windows' `tmux` interactions in one Bash
call. One window per call, verify with a `capture-pane` before moving to the
next. Slower, but has not failed once across many isolated calls. This is
also almost certainly a contributing cause (alongside issue #3's trust
prompt) to the very first dry run's silently-stalled window — both explain
"one window randomly didn't get its message," so don't assume a fix to one
means the other can't also be in play.
