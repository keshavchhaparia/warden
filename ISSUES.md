# Issues found running this end to end

Two real validation runs against a throwaway scratch app (health-check
endpoint+badge; a `/echo` endpoint+form, taken all the way through Review),
2026-08-17. Every issue below is concrete and reproduced live — none are
theoretical or "might happen." Naming note: this project was called
`warroom`/the skill `swarm` when the first several issues were found and
fixed — renamed to Warden partway through. Literal captured terminal output
below (error messages, old branch names) keeps the old names since it's a
real capture from that moment; everything else refers to the current name.

## Index

| # | Issue | Status |
|---|---|---|
| 1 | [Marker detection: three successive bugs](#1-marker-detection-three-successive-bugs-in-one-mechanism) | Fixed (in `SKILL.md`) |
| 2 | [Some personas don't reliably emit the literal marker at all](#2-some-personas-dont-reliably-emit-the-literal-marker-at-all) | Fixed and validated live (`agents/overseer.md` + `SKILL.md` + `agents/deputy.md`) |
| 3 | [`tmux capture-pane` sees only the visible screen, never real scrollback](#3-tmux-capture-pane-sees-only-the-visible-screen-never-real-scrollback) | Fixed (in `SKILL.md`) |
| 4 | [Persona `tools:`/`model:` restrictions were prose-only, not enforced](#4-persona-tools-model-restrictions-were-prose-only-not-enforced) | Fixed (in `SKILL.md`) |
| 5 | [Git ref collision: task branch vs. nested implementer branch](#5-git-ref-collision-task-branch-vs-nested-implementer-branch) | Fixed (in `SKILL.md`) |
| 6 | [First-time-directory trust prompt silently eats a window's first message](#6-first-time-directory-trust-prompt-silently-eats-a-windows-first-message) | Fixed (in `SKILL.md`) |
| 7 | [Batching two *different* windows' tmux commands in one shell call is unreliable](#7-batching-two-different-windows-tmux-commands-in-one-shell-call-is-unreliable) | Mitigated (operator discipline, not in `SKILL.md`) |
| 8 | [Telling a colleague to "include X's section" doesn't work — windows share no memory](#8-telling-a-colleague-to-include-xs-section-doesnt-work--windows-share-no-memory) | Fixed (in `SKILL.md`) |
| 9 | [An implementer crossing into the other side's owned file causes a real merge conflict](#9-an-implementer-crossing-into-the-other-sides-owned-file-causes-a-real-merge-conflict) | Fixed (in `SKILL.md` + both implementer personas) |
| 10 | [A Deputy did the implementation itself instead of delegating](#10-a-deputy-did-the-implementation-itself-instead-of-delegating) | Fixed (in `agents/deputy.md`), re-validation pending |
| 11 | [Deputy had no way to actually invoke Otto — improvised a live tmux window instead](#11-deputy-had-no-way-to-actually-invoke-otto--improvised-a-live-tmux-window-instead) | Fixed (in `SKILL.md` + `agents/deputy.md`) |
| 12 | [The live token badge is transient — vanishes once a window goes idle](#12-the-live-token-badge-is-transient--vanishes-once-a-window-goes-idle-the-real-source-of-truth-is-on-disk) | Fixed and validated live (`bin/session-tokens.js` + `agents/deputy.md`) |
| 13 | [Fixed-interval polling replaced with an event-driven watcher](#13-fixed-interval-polling-replaced-with-an-event-driven-watcher) | Fixed (`bin/watch-windows.sh` + `SKILL.md` + `agents/deputy.md`) |
| 14 | [Turn-end backstop verified: the watcher can't false-stall on a long thinking phase](#14-turn-end-backstop-verified-the-watcher-cant-false-stall-on-a-long-thinking-phase) | Verified (no code change needed) |
| 15 | [Restart reconciliation: warden-overview.json moved out of the session-specific scratchpad](#15-restart-reconciliation-warden-overviewjson-moved-out-of-the-session-specific-scratchpad) | Fixed + partially validated (negative cases confirmed live; true-positive resume path and dashboard-URL-survives-restart still open) |
| 16 | [Large load-buffer/paste-buffer content displays as fragmented before submit](#16-large-load-bufferpaste-buffer-content-displays-as-fragmented-before-submit--confirmed-cosmetic-not-a-content-loss-bug) | **Superseded by #18** — the deferred risk was real; the mechanism is no longer used |
| 17 | [`bin/watch-windows.sh` can't detect any marker — bug 1c regressed into the script](#17-binwatch-windowssh-cant-detect-any-marker--bug-1c-regressed-into-the-script) | **Fixed** (`bin/watch-windows.sh` + `test/marker-detection.sh`) |
| 18 | [`paste-buffer` and long `send-keys` silently submit only a fragment](#18-paste-buffer-and-long-send-keys-silently-submit-only-a-fragment--reopens-16) | **Fixed** (`bin/send-to-window.sh` + `SKILL.md` + `agents/deputy.md`), verified live with a 504-line payload |
| 19 | [`tmux new-window` rejects `-x`/`-y` and new windows don't inherit session size](#19-tmux-new-window-rejects--x-y-and-new-windows-dont-inherit-session-size) | **Fixed** (`bin/new-window.sh` + `SKILL.md` + `agents/deputy.md`), reproduced and verified |
| 20 | [Unsent text accumulates in specialist input boxes](#20-unsent-text-accumulates-in-specialist-input-boxes) | **Mitigated** (`bin/send-to-window.sh` clears + verifies), verified live; origin still unexplained |

---

## 1. Marker detection: three successive bugs in one mechanism

The whole polling loop rests on scraping `tmux capture-pane` output for
literal marker strings (`POSITION:`, `QUESTION:`, `DONE:`). Getting this
right took three iterations, each one exposing a real failure the previous
"fix" didn't anticipate:

**Bug 1a — anchored regex misses Claude Code's own turn glyph.** First
attempt used `grep -q "^POSITION:"` (anchored to line start). Claude Code's
TUI prefixes the first line of every assistant turn with its own `⏺ ` glyph,
so even a fully-compliant message renders as `⏺ POSITION: ...` — an anchored
regex never matches. Produced a false "nobody has posted yet" read for
several minutes while three of four colleagues had already complied.

**Bug 1b — dropping the anchor creates a false positive instead.** The
obvious fix (match `POSITION:` anywhere, no anchor) traded the
false-negative for a worse false-positive: the protocol prompt *itself*
contains the literal string `POSITION:` (it has to, to tell the colleague
what to output), sitting in that window's pane from the instant the prompt
is pasted, before any real work happens. Confirmed live: a monitor reported
both colleagues "posted" within seconds of sending the prompt — pure
false positive, would have led straight into consolidating fake findings.

**Bug 1c — glyph-anchoring (`grep -E "⏺.*POSITION:"`) works for opening
markers, fails for closing ones.** `POSITION:` is always the first word of
a turn, so requiring the glyph and marker on the same line works for it.
`DONE:` is a *closing* marker at the end of a long, multi-paragraph report —
by the time it's written, the glyph that opened the same turn is many lines
above, and grep matches per line, so `glyph.*DONE:` on one line never
matches. Confirmed live: Ivy had genuinely finished (visible `DONE:` at the
end of her risk register) while this exact check reported "not yet" the
whole time.

**Actually fixed**: don't require the glyph and the marker on the same
line. Find the line number of the *last* `⏺` in the capture, then search
everything from that line to the end of the pane for the marker — no
same-line requirement. A prompt that's merely been pasted (no response yet)
has no `⏺` at all, so this still correctly reports "nothing yet" before any
real turn starts. `SKILL.md`'s Step 4 documents this technique and the
reasoning; use it for `POSITION:`/`QUESTION:`/`DONE:` everywhere, including
Otto's own polling in Step 5.

## 2. Some personas don't reliably emit the literal marker at all

Separate from issue #1's detection logic: sometimes the model just doesn't
say the marker, regardless of how it's detected. Confirmed on **two
different personas across two separate runs** — this is not one
persona's quirk:

- Mara: three times in one run (twice even after an explicit correction
  spelling out the exact required format), consistently narrating her
  conclusion in prose instead ("Proceeding to write the contract now").
- Deacon: once, after a long, clearly-finished implementation report ending
  in ordinary prose rather than the marker.

In every case the actual work was complete and substantively fine — this is
a formatting-compliance gap, not a reasoning one. A short, explicit
follow-up message ("your next message must start with exactly the text
DONE:") reliably fixed it within one exchange every time it was tried, but
that's a manual recovery step, not something the pipeline does on its own
yet.

**Fixed, using option (b) from the original list, made possible by issue
#13's redesign.** A `STALL` from `bin/watch-windows.sh` already means the
window's rendered output has been confirmed byte-identical for the full
threshold — the model has genuinely stopped generating, so "did it forget
the marker" is now a real, checkable question rather than a guess about
whether it's still going. `overseer.md` gained a `missing_marker` verdict:
on a stall (as opposed to a `QUESTION:` check), Otto reads the tail and
either sends a one-line correction (`answer`) if the work reads as
genuinely complete but un-marked, or escalates (`needs_human`) if it
reads as actually stuck. `SKILL.md` Step 6 and `agents/deputy.md` Step 4
now route every `STALL` through Otto this way instead of defaulting straight
to escalation.

**Validated live, with two real findings along the way, both now fixed:**

1. **First attempt at the fix didn't actually reproduce the bug.** Told a
   test window "don't use any marker" and it correctly concluded in prose
   with no marker — but Otto (correctly) read that as `done`, not
   `missing_marker`, since the task itself never asked for a marker in the
   first place. The real issue #2 failure needs a window that *was* given
   the standard protocol and still dropped it — redid the test with the
   actual `PROTOCOL: ... DONE:` text present, which reproduced the real
   failure (a genuinely complete answer, ending "That covers the summary
   requested for this task." — no marker).
2. **Otto misread the turn-timing footer as evidence of ongoing work.**
   Given the real repro, Otto returned `working`, reasoning the trailing
   `✻ Sautéed for 11s` line meant the window was "still mid-turn" — even
   though the call explicitly told him this was a *confirmed* stall.
   Strengthening the persona's prose to say "trust the stall signal, that
   footer line is after-the-fact, not a live spinner" did **not** fix it —
   re-tested, same wrong verdict, same reasoning. Fixed properly by not
   showing him the line at all: `SKILL.md`/`agents/deputy.md` now strip it
   from the tail mechanically before the call
   (`grep -v -E '^[✻✳✶✢·] .+ for [0-9]+s'` — matched wherever it appears,
   since it's rarely the actual last line once the prompt box and
   mode-status bar below it are counted). Re-tested with the corrected,
   stripped tail: Otto correctly judged the window done-but-unmarked and
   produced a sensible one-line correction.

**Confirmed end-to-end**: sent Otto's correction into the real stalled
window; it then emitted a genuine `DONE:` line; `warden-watch` caught it
and self-terminated. The full recovery loop — stall → Otto → correction →
real marker → caught — works as designed. One cosmetic note: in this run
Otto labeled his verdict `question_answered` rather than the new
`missing_marker`, despite the persona defining both; harmless since both
are handled identically by the caller (send `answer` back into the
window), but worth another look if `missing_marker` needs to be
distinguishable on the dashboard later.

## 3. `tmux capture-pane` sees only the visible screen, never real scrollback

The single biggest structural finding across both runs.
`tmux list-panes -F "history_size=#{history_size} history_limit=#{history_limit}"`
showed `history_size=0` with `history_limit=2000` on every window — despite
a generous configured limit, tmux had recorded *zero* lines of actual
scrollback. Root cause: Claude Code's TUI draws in the terminal's alternate
screen buffer (the same mechanism `vim`/`htop`/`less` use), and tmux does
not push alt-screen output into history — `capture-pane -S -N` for any N
only ever returns whatever currently fits in the pane's visible rows (38 in
a `170x38` pane, 24 in an `80x24` one). Anything that scrolled past that is
**permanently gone**, not just hard to reach — no `-S` value recovers it.
This is *why* issue #1's "search the whole tail" fix only works up to the
pane's actual height: a long enough response (a risk-register table, a full
implementation report) pushes its own opening lines out of any capturable
window before you ever poll.

**Fixed**: size windows generously *at creation time* — `-y 3000` in
testing. Confirmed this must happen at creation: resizing a pane that
already has content does not retroactively recover anything already lost,
though it does stop future loss from that point on. `SKILL.md`'s window-
start recipe now sets an explicit large size on every window. There is no
way to get real scrollback back short of not using the alternate screen at
all, which isn't something this skill controls.

## 4. Persona `tools:`/`model:` restrictions were prose-only, not enforced

Every read-only colleague/reviewer persona (Rex, Ivy, Silo, Victor, Nora,
Cipher, Otto) declares a restricted `tools:` list in its frontmatter and a
"Boundaries" section saying it never writes application code. In this
skill's tmux execution model this was **never actually enforced** — each
window is a plain `claude` process with every tool available by default;
the frontmatter's `tools:` field only gets enforced by the harness when a
persona runs through the proper Agent/Task subagent mechanism (as
`build-feature`'s headless `Workflow` does), not when its prompt is just
pasted into a freshly-launched CLI session. Nothing was technically
stopping Rex from running `Write` if he'd decided to.

Same bug class, worse consequence, for Cipher specifically:
`security-reviewer.md`'s entire design rationale is running on a *different
model* than whoever wrote the code, so it doesn't share their blind spots.
Nothing in the original launch recipe passed that through — Cipher would
have silently run on the session's default model like everyone else,
defeating the reason this persona exists as a separate reviewer. Caught by
auditing the mechanism, not by observing a live failure — the first run
never reached the Review stage.

**Fixed**: confirmed both are real, enforceable CLI flags. `claude --tools
"Read,Grep,Glob"` genuinely restricts a session — asked to write a file,
Claude reported `WRITE_BLOCKED` because "there is no Write, Edit, or Bash
tool exposed to me here," not merely declining. `--model opus` genuinely
switches the running model (CLI banner changes from "Sonnet 5" to "Opus
5"). `SKILL.md`'s window-start recipe now passes each persona's frontmatter
`tools:` value via `--tools`, and `model:` via `--model` whenever the
frontmatter has that key at all (only Cipher's does, today). Caveat:
`--tools` only restricts *built-in* tools — connected MCP/third-party tools
remain reachable regardless. Not a practical issue for personas that never
reference them, but worth knowing if a future persona's boundary needs to
exclude a connected integration too.

## 5. Git ref collision: task branch vs. nested implementer branch

Original design named the task branch `swarm/<slug>` and implementer
branches `swarm/<slug>/backend` / `swarm/<slug>/frontend`. Git refs are a
real hierarchy under `.git/refs/heads/` — a ref can't be simultaneously a
leaf and a directory containing more refs, so creating the nested branch
after the task branch already exists fails outright:

```
fatal: cannot lock ref 'refs/heads/swarm/health-check/backend': 'refs/heads/swarm/health-check' exists; cannot create 'refs/heads/swarm/health-check/backend'
```

**Fixed**: implementer branches are `warden/<slug>-backend` /
`warden/<slug>-frontend` (hyphen, sibling ref — not nested), with an
explicit note in `SKILL.md` explaining why, so it doesn't get "cleaned up"
back to the more natural-looking nested form later.

## 6. First-time-directory trust prompt silently eats a window's first message

Every worktree is a brand-new path Claude Code has never seen, so the very
first `claude` launch in it blocks on a "Do you trust this folder?" screen
before accepting any real input. A window whose first message is pasted
while this screen is still up loses that message with no error — it just
sits there indefinitely. Confirmed as the root cause of a real silent
stall: four council windows shared one worktree (only the first needed the
trust screen, apparently cleared harmlessly by chance), but two build-phase
windows each got their own new worktree, and only one of the two happened
to clear the prompt in time.

**Fixed**: `SKILL.md`'s window-start recipe polls the pane for the trust
prompt and sends `Enter` to accept it (harmless no-op if the prompt never
appeared) before proceeding, instead of trusting a fixed `sleep`. Also
switched prompt delivery from `send-keys` with the text inlined as a shell
argument to `load-buffer`/`paste-buffer` (more robust for long multi-
paragraph content), and added a defensive second `Enter` after paste — a
lone `Enter` right after a paste sometimes doesn't register.

## 7. Batching two *different* windows' tmux commands in one shell call is unreliable

Observed repeatedly (4+ times across both runs): when a single shell call
issues `tmux send-keys`/`load-buffer`/`paste-buffer`/`resize-window`
targeting **two different windows** back to back, the second target
intermittently fails silently or with a garbled error like `can't find
pane: build-echo-endpointen` (a mangled concatenation of the correct target
and a fragment of the *next* window's name) — even though the window
genuinely exists and the identical command succeeds when reissued as its
own isolated call immediately after. The first target in a batch
consistently succeeds; later targets in the same call are what's at risk.

**Refinement**: multiple commands targeting the *same* window in one call
are fine (e.g. `resize-window` immediately followed by `send-keys` to the
same window, in the same call, worked without issue). The risk is
specifically switching targets mid-call, not batching commands generally.

**Not root-caused** — plausibly a race between tmux's own command queue and
however the calling harness pipes multiple shell commands through one
invocation, but not confirmed. **Mitigation that has worked every time**:
one *target* per shell call — never address two different windows/sessions
in the same call — and verify with `capture-pane` before moving to the
next. Slower, but hasn't failed once across many isolated calls. This is
also almost certainly a contributing cause (alongside issue #6's trust
prompt) to the very first run's silently-stalled window: both explain "one
window randomly didn't get its message," and they can compound, so a fix to
one doesn't mean the other isn't also in play. Not yet enforced anywhere in
`SKILL.md` beyond this note — worth calling out explicitly in the
window-start recipe.

## 8. Telling a colleague to "include X's section" doesn't work — windows share no memory

Told Mara to "finalize CONTRACT.md, folding in Ivy's section" without
actually pasting Ivy's finished text into Mara's window. Mara correctly
refused to fabricate it — she left an explicit placeholder noting the
section "was not actually delivered into my context in this thread" rather
than inventing content or silently dropping the instruction. Good
discipline on her part; a real gap on the orchestrator's side: each tmux
window is a fully isolated `claude` process with zero shared context — an
instruction that references another window's output by name is meaningless
unless that output is actually delivered into the target window's own
conversation.

**Fixed**: `SKILL.md` Step 4 now says explicitly — once a colleague sends
its finished section via `DONE:`, copy that colleague's actual section text
into a message and paste it into Mara's window *before or alongside* asking
her to finalize. Her `DONE:` only counts once `CONTRACT.md` is real and
complete, not a placeholder.

## 9. An implementer crossing into the other side's owned file causes a real merge conflict

Deacon (backend) independently duplicated Wren's (frontend) in-progress
echo-form work in `public/index.html` — despite his own persona's
"Boundaries" section already saying "never touch frontend files." He
appears to have read the "when the contract is incomplete, make the
smallest reasonable choice" escape hatch as license to cross into someone
else's file, not just to fill gaps in his own. Since both implementers work
in physically separate worktrees, this didn't collide *during* the work —
it surfaced as a real `git merge` conflict once both branches were merged
into the integration branch, after both had already committed.

**Fixed, two layers**:
1. **Prevention**: `backend-implementer.md` and `frontend-implementer.md`'s
   "when the contract is incomplete" sections now explicitly say the escape
   hatch never extends to another owner's file — flag the cross-boundary
   need in the report and stop, don't implement it yourself, even for a
   one-line change.
2. **Recovery, if prevention still fails**: `SKILL.md`'s Merge sub-step no
   longer defaults to "always stop and ask the human." The orchestrator has
   read the full contract and knows the Module Boundaries' ownership
   assignment — resolve the conflict against that (take the in-scope side's
   version, discard the out-of-scope duplicate, say so plainly in the
   eventual report) and only escalate to the actual human when the contract
   itself doesn't make ownership clear enough to decide with confidence.

Applied live to resolve the actual conflict this was found on: contract
assigned `public/index.html` to Wren, so her version was kept, Deacon's
duplicate discarded, decision recorded in the merge commit message. Full
integration smoke test afterward confirmed the merged result was correct
end to end.

## 10. A Deputy did the implementation itself instead of delegating

The single most important finding from the Deputy model's first live run.
Given a genuinely trivial task ("add a `GET /status` endpoint returning a
static JSON body"), the Deputy read `agents/deputy.md`'s full process,
reasoned this was simple enough to just do directly, and wrote, curled to
verify, and committed the change **itself** — using its own `Bash`/`Write`
access — without ever spawning Mara, Ivy, Deacon, or anyone else. Confirmed
by reading its actual transcript line by line: every mention of "council"/
"Mara"/"contract" in the captured pane was the *echoed prompt text*, not
something the Deputy itself said or did. No `council-<slug>` session was
ever created. It emitted a correct, working endpoint and updated its own
dashboard entry to "done" as if the pipeline had run.

This is categorically worse than issue #9 (an implementer crossing one
file boundary) — it's the orchestrator discarding the entire pipeline
(contract review, adversarial risk-finding, independent test authorship,
independent security review) for a unilateral judgment call ("this looks
easy") it was never authorized to make. The task being small should only
ever affect *which* colleagues join (see the roster judgment call in
Step 2) — never whether the pipeline runs at all.

**Fixed, two layers, same pattern as issue #9 but stronger given the
stakes**:
1. Removed `Edit` from Deputy's frontmatter `tools:` (now `Read, Write,
   Bash, Glob, Grep`) — a Deputy has no legitimate reason to edit an
   existing application file. This is not a full technical fix (`Bash` can
   still write files via heredoc/redirection, and `--tools` restricts
   built-ins only), but it removes the most direct path and is a real
   signal, not just prose.
2. Added an explicit, forceful boundary at the top of `agents/deputy.md`,
   stating this exact failure happened live, naming the specific tell
   ("about to open/edit/Write an application source file — stop, that is
   not your file") and explicitly closing the loophole of routing around
   the missing `Edit` tool via `Write`/heredoc.

**Not yet re-validated** — the fix is written but the next live run needs
to confirm a Deputy actually spawns its full council + implementer set
even for a task this small, before this can be trusted the way the rest of
the mechanism now is. Cleaned up the failed run's branch/worktree/sessions
rather than treating its (correct, but illegitimately produced) output as
real evidence of anything working.

## 11. Deputy had no way to actually invoke Otto — improvised a live tmux window instead

Found on the Deputy model's second live run (after fixing issue #10):
`agents/deputy.md` instructs "invoke the overseer agent (Otto)" as if this
is straightforward, but Deputy's own `--tools` restriction never included
`Task` — the tool actually needed to call a subagent. Deputy is a real,
tool-restricted `claude` process, so it genuinely could not do what its own
instructions told it to do. It worked around the gap by spawning a live
`otto` tmux window instead and (presumably) sending it snapshots the same
way it does for Mara/Ivy — which defeats Otto's entire design: his own
persona file states he's deliberately stateless, no memory between calls,
every call must be self-contained. A persistent tmux process built up
whatever conversational state it wants across turns; nothing enforces the
statelessness that the polling loop's correctness actually depends on.

**Fixed**: added `Task` to Deputy's frontmatter `tools:` and the `--tools`
flag in `SKILL.md`'s spawn command. `agents/deputy.md`'s Step 4 now says
explicitly to invoke Otto via the `Task` tool (a real subagent call) and
treats "no `Task` available" as a `QUESTION-FOR-WARDEN:`, not license to
improvise a tmux-window workaround.

General lesson worth stating plainly: every time a persona's instructions
reference a tool or mechanism, check that the actual `--tools` restriction
it's launched with can do that thing — this is now the second time
(alongside issue #4/#9's tool-enforcement fixes) that a documented
capability turned out to be unreachable given how the window was actually
launched.

## Ideas borrowed from comparable prior art (not yet built)

Found `github.com/kunchenguid/firstmate` — an independently-built system with
nearly the same architecture (single point of contact, isolated worktree
crew, tmux visibility). Convergent design is itself a decent signal the
shape is right. Three ideas worth stealing, none built yet:

1. **Event-driven polling instead of sleep-and-poll.** ~~Their supervisor
   "sleeps between state changes, wakes only when intervention is needed,"
   explicitly zero-token while idle.~~ **Done — see issue #13.**
2. **A "turn-end" backstop.** ~~A specific check for "is this window's
   model still actively generating" vs. genuinely idle, separate from
   marker detection.~~ **Done, as a free side effect of issue #13's
   redesign — see issue #14.**
3. **Restart reconciliation.** Their sessions are explicitly restart-proof:
   kill the supervisor at any point, the next one reconciles from disk
   state and continues. `warden-overview.json` is a step toward this but
   has never actually been tested — does a *fresh* Warden conversation,
   with zero memory of this one, correctly rediscover in-flight Deputies
   from the file and resume polling them? Untested; likely doesn't fully
   work today (Warden holds tmux session names/context that isn't
   currently persisted anywhere the file captures).

## 12. The live token badge is transient — vanishes once a window goes idle; the real source of truth is on disk

Built a `↓ N tokens` badge sourced from the pane text already being
captured for marker detection. Found immediately on first real use: that
indicator is part of Claude Code's "actively thinking" status line — once
a turn completes and the window goes idle, the line disappears entirely,
not just changes. Asked for token consumption on a task where every window
had already finished; every single one showed zero trace of ever having
displayed a count. The badge only ever reflects a window that's *currently*
generating, which is a much narrower window than "last-seen" implied.

**The real fix, found and used to answer the actual question**: Claude Code
writes the true per-turn API `usage` object (`input_tokens`,
`cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens`)
to a session transcript at `~/.claude/projects/<cwd-encoded>/<uuid>.jsonl` —
durable, accurate, and summable across a whole session, unlike the TUI
line. Confirmed live: aggregated this across all 7 windows of one task
(406 turns, ~210K real output tokens, ~49.2M total tokens processed) and
found something the transient badge could never have shown — the Deputy's
own polling loop accounted for more consumption (196 turns, 28.7M of the
47.2M cache-read tokens) than all 6 specialists combined. That's real
evidence for issue-adjacent idea "event-driven polling instead of
sleep-and-poll" (see the firstmate-inspired ideas section) — not a hunch.

**Fixed.** The blocker was the mapping problem — several specialists often
share one worktree directory (every council window; Quinn/Victor/Nora/
Cipher all in the integration worktree during Test/Review), so several
`.jsonl` files land in the same encoded project directory with nothing in
the filenames to say which belongs to which window. Solved without
needing launch-order/timestamp correlation: every persona file's body
opens with a unique, literal self-identification line — `You are
**Mara**, ...`, `You are **Quinn**, ...`, and so on — and that exact text
is part of the prompt pasted into that window's very first turn, so it's
already sitting in that window's transcript. Grepping each candidate
`.jsonl` for a persona's fingerprint string identifies its session file
unambiguously.

Built `bin/session-tokens.js` (linked as `warden-tokens`): given a workdir
and a fingerprint, it encodes the workdir the same way Claude Code does
(`/` → `-`), finds the matching `.jsonl` in `~/.claude/projects/`, and
sums the real `usage` object across every assistant turn. One more real
finding along the way: Claude Code writes **one JSONL line per content
block** in a turn (a thinking block, a text block, a tool_use block, ...),
and every one of those lines carries the *same* usage snapshot for that
whole API call — summing every assistant-type line naively
triple-or-quadruple-counts. Fixed by deduplicating on `message.id` before
summing; caught by inspecting a real transcript where 20 actual API calls
appeared as 40 JSONL lines, not by reading the schema and assuming.

**Validated live** against a real 6-file shared directory (the
`status-endpoint-v3` integration worktree, holding Mara, Ivy, Victor,
Cipher, Quinn, and Quill's sessions all in one place from earlier
validation runs): all six fingerprints matched their correct, distinct
file with zero ambiguity, and a nonexistent-persona fingerprint correctly
returned no match rather than a false positive. `agents/deputy.md` Step 5
now uses `warden-tokens` instead of reading the transient pane badge.

## 13. Fixed-interval polling replaced with an event-driven watcher

Direct follow-up to issue #12's measurement: in that same run, the
Deputy's own polling loop (invoking Otto every 20-30s regardless of
whether anything had changed) accounted for 196 of 406 total turns and
28.7M of 47.2M cache-read tokens — more than all six build specialists
combined. The fix wasn't the caching discount (cache reads are already
~10% of fresh-input price); it was the *count* of re-invocations paying
that discount over and over for context that hadn't changed at all.

**First approach tried and rejected: `tmux pipe-pane` on the raw byte
stream.** The obvious "genuinely event-driven" design is to stream a
window's raw pty output to a file (`tmux pipe-pane -o -t <target> 'cat >>
log'`) and block on it with `tail -f log | grep -m1 <marker>`. Tested live
against a real running Claude Code TUI session before writing this
anywhere: **it doesn't work.** Claude Code's TUI redraws using
cursor-addressing escape sequences (`\x1b[<row>;<col>H`, `\x1b[<col>G`),
not literal newlines or space characters — a rendered marker line like
`⏺ DONE: foo` can appear in the raw stream as `DONE:` + a cursor-jump
escape + `foo`, with no space byte at all, and can be split across several
separate "screen redraw" frames concatenated with no newline between them.
Grepping that stream — even after stripping ANSI codes with a regex — is
unreliable: words run together, markers can appear mid-redraw before
settling, and a single "line" in the raw log can be an entire multi-frame
screen repaint several KB long. Do not re-attempt raw pty-stream grepping
against this TUI; it was tried and empirically falsified.

**What actually works, and is now built:** `tmux capture-pane` already
does the terminal emulation correctly (this is the same primitive the
"last ⏺ line, search to end" technique from issue #1 already relies on) —
the problem was never snapshot-based detection, it was *how often* an
LLM was invoked to interpret a snapshot. `bin/watch-windows.sh` separates
the two: a plain shell loop calls `tmux capture-pane` every second (zero
LLM cost — this is a local process, not an API call), hashes the output,
and only once a window's render has held stable for two consecutive checks
does it grep the settled text for a marker. It prints a line to stdout
only on an actual new marker or a genuine stall — silent otherwise — which
is exactly the shape the `Monitor` tool is built for: arm it once with
`Monitor`, and it delivers a notification (hence: only then does an LLM
get invoked at all) exactly when there's something to act on, not on a
fixed cadence. `SKILL.md` Step 5 and `agents/deputy.md` Step 4 now both use
this — mechanical markers (`DONE:`/`POSITION:`/`TASK-DONE:`) are handled
directly with no Otto call at all; only a `QUESTION:` (or
`QUESTION-FOR-WARDEN:`, at the Warden level) invokes Otto, since answering
one is the one place actual judgment is needed.

One interface detail worth keeping: the script takes full `session:window`
tmux target strings rather than a separate session argument plus a window
list, specifically so **one** `Monitor` call can cover targets that live in
*different* tmux sessions — e.g. the Warden watching every active Deputy
session at once, not one watcher per task. This is the same "keep Warden
free to take on more tasks" goal the Deputy model itself exists for.

Written for bash 3.2 (macOS's shipped `/bin/bash`) deliberately — an
earlier draft used `declare -A` associative arrays and failed immediately
under `npm link`'s invocation (`declare: -A: invalid option`, exit 2) since
macOS bash predates 4.0. Rewritten with parallel indexed arrays. Both the
marker-detection fix and the bash-3.2 rewrite were caught by actually
running the script against a real tmux/Claude Code session (single window,
then two windows with independent completion, then through the linked
`warden-watch` command exactly as the skill invokes it) before being
written into `SKILL.md`/`agents/deputy.md` — not assumed to work from
reading the design.

**Validated so far**: single-window marker detection (`QUESTION:`, then
`DONE:`), two-window independent completion with per-window tagging and
correct self-termination once both are done, and the same through the
actual `npm link`-installed `warden-watch` binary. **Not yet validated**:
a real full end-to-end task run using this mechanism instead of the old
sleep loop (the two-window test was a scratch simulation, not a real
council/build run) — do that before trusting the mechanism under real
multi-hour specialist workloads, and confirm the token savings actually
materialize the way issue #12's numbers predict.

## 14. Turn-end backstop verified: the watcher can't false-stall on a long thinking phase

Firstmate's second idea was a dedicated check for "is this window's model
still actively generating" vs. genuinely idle, as a defense against the
exact false-stall/false-done class of bug issue #1 documents. Turns out
issue #13's redesign already provides this for free — worth verifying
rather than assuming, so: set `/effort max`, gave a real Claude Code window
a deliberately open-ended hard problem ("prove or disprove infinitely many
twin primes, in extraordinary detail, considering multiple strategies")
with instructions not to use tools and not to rush, and watched it with
`warden-watch` using an artificially aggressive 20-second stall threshold
(far tighter than the `240` used elsewhere) specifically to try to trigger
a false positive.

Sampled the pane by hand first: `tmux capture-pane` hash changed on every
single 5-second sample throughout the thinking phase, and the visible pane
text explained why — Claude Code renders a literal elapsed-seconds counter
directly into the status line during generation (`✢ Propagating… (56s ·
almost done thinking with max effort)`), which by construction changes
every second regardless of how long the model takes. Then armed the actual
watcher for the rest of the run: it correctly rode out several more
minutes of continuous thinking with **zero** false `STALL` events, and
fired exactly once, on the real `DONE:` marker, the moment it appeared.

No code change was needed — the stall detector's "has the rendered pane
actually stopped changing" check *is* a turn-end backstop, since Claude
Code's own status-line timer guarantees the pane never goes truly static
while a turn is genuinely in progress. A `STALL` event under the current
design means what it's supposed to mean: the process has produced zero
visible output of any kind (not even a ticking counter) for the full
threshold — a real crash or hang, not a slow-but-working turn.

## 15. Restart reconciliation: warden-overview.json moved out of the session-specific scratchpad

Firstmate's third idea: kill the supervisor at any point, a fresh one
reconciles from disk state and resumes. Investigated before writing any
reconciliation logic, because the obvious approach turned out not to be
physically possible as originally built.

**The blocker**: `warden-overview.json` (the one file a fresh Warden would
need to read to rediscover in-flight tasks) lived at
`<scratchpad>/warden-overview.json` — and `<scratchpad>` is this
environment's per-*session* temp directory, not a per-*user* one. A
genuinely new Claude Code session (a different session ID — the exact
scenario "restart reconciliation" is for) gets an entirely different
scratchpad path with no way to even know the old one existed, let alone
read a file inside it. The same problem applies to the dashboard: the
published `Artifact`'s stable identity is tied to the `file_path` you
publish from (or an explicit `url` you pass back in), not to session
state — so a fresh session regenerating the HTML into its own new
scratchpad and publishing it would silently create a **second**,
different-URL dashboard rather than updating the one the user already has
open, even if reconciliation itself worked perfectly.

**The fix**: moved the state file to `<wardenState>`
(`$CLAUDE_CONFIG_DIR/warden/overview.json`, defaulting to
`~/.claude/warden/overview.json`) — a fixed, per-user location untouched
by session boundaries, the same way `~/.claude/agents/` and
`~/.claude/skills/` already are. Added a top-level `dashboardUrl` field to
the file, set once on the very first publish; every publish after that
(including one from a completely different session) passes that stored
`url` back to the `Artifact` tool instead of just reusing a `file_path`,
so the dashboard identity survives a restart the same way the task list
does. The rendered `.html` itself can stay session-scratchpad-generated —
only its *identity* (the URL) needed to persist, not the file that
produces it.

`SKILL.md` gained a new Step 1 ("Reconcile with any tasks already in
flight") that runs before anything else on every fresh Warden invocation:
read `<wardenState>`, and for each entry check `tmux has-session` against
the deterministic session names (`deputy-<slug>`, `<slug>` — no extra data
needed, the naming convention alone reconstructs both) to tell "still
genuinely running" from "died mid-task, this is a real loss" from
"already finished." Every later step's numbering shifted by one to make
room for it.

**Validated live, with a real finding that changed the instructions.**
Spun up a genuinely separate `claude` process (its own tmux window, zero
shared context with the conversation that wrote this feature) and pointed
it at three fabricated `<wardenState>` entries plus real tmux state built
to match, re-running the check fresh three times as the underlying tmux
state changed between runs:

- **Session exists, process dead** (`deputy-alpha` present but sitting at
  a bare idle shell prompt) → correctly called dead, not resumable.
- **Session absent entirely** (`beta`) → correctly called dead.
- **Session exists, freshly launched, zero scrollback** → correctly called
  effectively dead, explicitly noting the tmux-alive check alone would
  have said otherwise.
- **Session exists with genuine multi-turn content, but unrelated to the
  task** (an ad-hoc README-summary exchange sitting in the `deputy-alpha`
  slot, no deputy.md/task context anywhere in it) → correctly identified
  as *not* the task running, distinguishing "this slot has some activity"
  from "this slot is running Deputy work for this specific task" — a
  sharper distinction than the original instructions asked for.
- **`stage: "done"` entry** (`gamma`) → correctly called already-finished,
  nothing to do.

That fourth case is the real finding: the original instructions said
"check `tmux has-session`," and the process being tested *itself* went
further, unprompted, inspecting actual pane content and even
`history_size` before trusting a session as "running." That's better
judgment than what was written, so the written instructions were tightened
to match it — see the `SKILL.md` Step 1 text now explicit about
`has-session` being necessary but not sufficient, and to check for
content that's actually on-task, not just present.

**Not exercised**: the true positive path (a session that's both alive
*and* genuinely running real, on-task Deputy content, correctly resumed
end-to-end) and the dashboard URL surviving an actual restart. Constructing
the true-positive case led into investigating a paste-fragmentation
question instead (see issue #16 — checked and confirmed harmless), which
used up this session's remaining budget for this line of testing. The four
negative cases above (the harder, more error-prone side of this check to
get right) were judged sufficient signal to ship the reconciliation logic
on; the true-positive path and the restart-survives-the-dashboard-URL
check both stay open for a future session.

## 16. Large `load-buffer`/`paste-buffer` content displays as fragmented before submit — confirmed cosmetic, not a content-loss bug

Found while trying to construct issue #15's true-positive test case:
pasting `agents/deputy.md`'s full body (450 lines, ~24KB — the exact
content `SKILL.md` Step 5 pastes into every real Deputy on every real
launch) via `tmux load-buffer` + `paste-buffer` displayed in the target
pane's input box as **two dozen separate `[Pasted text #N +M lines]`
fragments** instead of one coherent block, before submission. Alarming
enough on its own that it was worth a dedicated, controlled check rather
than assuming: pasted the same content into a **genuinely freshly-launched
`claude` process with empty history** — exactly how a real Deputy is
spawned, not the already-open session the fragmentation was first noticed
in — and submitted it for real.

**Verdict: cosmetic only.** On submit, the input box's fragmented display
resolved into the complete, correctly-ordered text — confirmed by the
process's own response quoting the literal last lines of `deputy.md`'s
persona body (its "A known rough edge" closing section), immediately
followed by the appended task-context block, exactly as constructed. It
then correctly executed Step 0 (the git-repo check), correctly detected
the test directory had no git repo, and correctly escalated with a real
`QUESTION-FOR-WARDEN:` — the exact marker and exact circumstance its
persona specifies for that failure. No content was lost or reordered;
`tmux paste-buffer`'s multi-fragment *display* during composition doesn't
reflect what the model actually receives once the message is sent.

**Not fully closed**: the display fragmentation itself is still
unexplained (why `paste-buffer` splits large content into many bracketed-
paste events in Claude Code's input box), and the theoretical risk it
raises — an accidental `Enter` landing mid-paste, submitting only a
fragment — hasn't been tested. Low priority given the submit-path result
above, but worth a quick look if a future run ever shows a Deputy acting
on a suspiciously partial prompt.

---

# Issues found running Warden on a real production task

Live run, 2026-08-31: `pulse-customer-search` — adding customer-ID search to
the Pulse dashboard's Fleet Overview page, in the `voice-agent-studio`
monorepo. Unlike issues #1–#16 (found against a throwaway scratch app), these
surfaced on a real task in a real repo with a real human waiting on the
answer. All four were hit live and worked around during the run; none are
theoretical. Two of them were found *independently by both the Warden and the
Deputy*, which is itself the useful signal — they're not operator error.

## 17. `bin/watch-windows.sh` can't detect any marker — bug 1c regressed into the script

**This is issue #1 coming back through a door that didn't exist when #1 was
fixed.** #1 was closed "Fixed (in `SKILL.md`)" — the fix lived in prose
describing how a Warden should scrape panes. Issue #13 then moved that job
into a real script, `bin/watch-windows.sh`, and the script reimplemented the
regex with the anchor bug still in it.

`bin/watch-windows.sh:114`:

```sh
marker_line="$(printf '%s' "$marker_block" | grep -m1 -E '^(⏺ )?(QUESTION-FOR-WARDEN|TASK-DONE|QUESTION|DONE|POSITION):' || true)"
```

The regex admits exactly two shapes: a bare line-start marker, or one
prefixed with Claude Code's `⏺ ` turn glyph. But the glyph only prefixes the
**first** line of an assistant turn; every subsequent line is indented **two
spaces**. `QUESTION-FOR-WARDEN:` and `TASK-DONE:` are, by the protocol's own
design, written *at the end of* a long report — so they are always
continuation lines, always two-space indented, and therefore never match.

This is precisely bug 1c again. #1's fix had two halves: search the whole
block from the last `⏺` to the end of the pane (the line-*range* half, which
`watch-windows.sh` does correctly implement via `awk`), and don't require the
glyph on the marker's own line (the per-line-*regex* half, which it lost).

**Observed live, whole run.** The Warden's `Monitor` received *only* `STALL`
lines and not one single `EVENT`, including at the exact moment a
fully-formed `QUESTION-FOR-WARDEN:` carrying nine consolidated council
questions was sitting plainly in the Deputy's pane. Every "stall" in that run
was a real marker the watcher couldn't see. The Deputy hit the identical bug
watching its own council windows, diagnosed it independently, and replaced
`warden-watch` with its own whitespace-tolerant detector mid-run.

**Severity is higher than "noisy".** A `STALL` is recoverable — `SKILL.md`
sends the Warden to Otto, who reads the pane and finds the marker. But
`watch-windows.sh` also exits on `TASK-DONE:` so the Monitor ends on its own;
since that can never match, **the watch never terminates and a Warden relying
on it is never told a task finished.** The whole "event-driven, don't pay for
a check unless something changed" design from #13 silently degrades to
"stall-driven, pay Otto for every check."

**Fix**: allow leading whitespace and make the glyph optional-with-spacing on
both the detection and the exit test:

```sh
grep -m1 -E '^[[:space:]]*(⏺[[:space:]]*)?(QUESTION-FOR-WARDEN|TASK-DONE|QUESTION|DONE|POSITION):'
```

Worth also adding a regression test that feeds the script a captured pane
containing a two-space-indented `TASK-DONE:` — all three of #1's bugs and
this one would have been caught by a single such fixture.

## 18. `paste-buffer` and long `send-keys` silently submit only a fragment — reopens #16

#16 tested this and closed it "cosmetic only", but explicitly deferred one
case: *"the theoretical risk it raises — an accidental `Enter` landing
mid-paste, submitting only a fragment — hasn't been tested. Low priority
[...] worth a quick look if a future run ever shows a Deputy acting on a
suspiciously partial prompt."*

A future run showed exactly that. **The risk is real, and it is worse than
#16 framed it — no accidental Enter is required.**

**Warden → Deputy, reproduced live.** `SKILL.md` Step 5's prescribed
mechanism (`load-buffer` + `paste-buffer`, then a *separate, deliberate,
correctly-sequenced* `Enter`) was used to send a 519-line prompt
(`deputy.md`'s body + the task block). The Deputy received only the tail,
beginning mid-sentence. Its own first words were:

> "Your message came through truncated — it starts mid-sentence ("ones.-
> Verification expectations: ..."), so I'm missing the actual task."

Credit where due: the Deputy detected the truncation and said so rather than
guessing at the task — but it had already burned a turn orienting itself, and
a less careful persona would have silently proceeded on a fragment.

**Deputy → specialists, same failure, independently.** Briefing Mara/Ivy/Rex
with the same mechanism, the Deputy observed the content collapse into a
"paste again to expand" placeholder and submit only the fragment `E: yet.`.

**Long `send-keys` fails identically.** Not a `paste-buffer`-specific bug —
the TUI treats a sufficiently long `send-keys` string as a bracketed paste
and collapses it the same way.

**Reliable workaround, converged on independently by both Warden and Deputy**:
write the full prompt to a file, then `send-keys` a single short line
directing the target to read it, e.g. `Read <path> in full now and act on
it.` This delivers identical content with no size ceiling, and has the side
benefit that the prompt survives on disk for inspection. Every specialist and
every Warden→Deputy message in this run was delivered this way after the
first failure.

**`SKILL.md` still prescribes the broken mechanism** ("Paste via
`load-buffer`/`paste-buffer`, not inlined `send-keys`") and should be changed
to the file-directive pattern.

## 19. `tmux new-window` rejects `-x`/`-y` and new windows don't inherit session size

**Provenance: Deputy-reported; the Warden did not independently reproduce
this one.** Recorded at the Deputy's word, unlike #17, #18 and #20 which the
Warden observed directly. Verify before acting on it.

`SKILL.md` sizes sessions generously at creation (`-x 220 -y 3000`) because
Claude Code's TUI keeps no real scrollback, so an undersized window loses
output permanently (issue #3). That reasoning applies just as much to each
specialist *window*, but on tmux 3.7b `new-window` rejects `-x`/`-y`, and new
windows do not inherit their session's dimensions — the Deputy reported its
council windows coming up **166x37**, which would have silently destroyed
pane visibility exactly as #3 describes.

Worked around with an explicit `resize-window` per window after creation,
which the Deputy reported verifying at 220x3000.

## 20. Unsent text accumulates in specialist input boxes

Observed directly by the Warden in the Deputy's own window on three separate
occasions during this run, with text sitting in the input box unsubmitted:
`wait for the POSITIONs and consolidate them`, and later `keep going`. The
Deputy independently reported the same condition in Mara's, Ivy's and Rex's
windows, and adopted clearing the line before sending anything as standard
practice.

**Origin is unexplained and should not be guessed at.** Neither the Warden
nor the Deputy typed these into those windows deliberately. What is confirmed
is the *consequence*: a subsequent `send-keys` concatenates onto the stray
text rather than replacing it, so the target receives a corrupted message —
and in one observed case the Deputy's window had a real instruction sitting
unsent, meaning it was idle when it appeared to have been told to continue.

**Mitigation in use**: clear the input line before every send. A proper fix
needs the origin understood first — worth capturing a pane immediately before
and after a `send-keys`+`Enter` pair to see whether the residue is
send-keys's own echo, a queued-message artifact, or something else.


---

## Fixes applied 2026-09-01

All four issues above were fixed in one pass, after the run that surfaced
them. Each fix was verified against a real Claude Code TUI in tmux, not just
reasoned about — the whole point of this file is that this mechanism's bugs
are invisible to inspection.

**#17 — marker detection.** `bin/watch-windows.sh` now matches
`^[[:space:]]*(⏺[[:space:]]*)?(MARKER):` on both the detection and the
DONE-family exit test, and normalises the captured line. The real fix is
`test/marker-detection.sh`: a fixture of captured pane shapes covering all
four historical bugs — glyph-prefixed markers, indented continuation markers
far below their glyph, the prompt text naming a marker before any work
(which must NOT match), and DONE-vs-POSITION exit behaviour. Confirmed the
old regex fails that fixture and the new one passes 10/10. This bug returned
three times because the logic lived inline in a polling loop with nothing to
test it against; now it has one.

**#18 and #20 — message delivery.** These shared a root cause: *there was no
reliable way to put a message into a Claude Code TUI window*. `bin/send-to-window.sh`
(`warden-send`) is that way. It clears the input box first, spills anything
long to a file and sends only a short directive naming it, presses Enter, and
verifies the text actually left the prompt line — retrying, then exiting
non-zero rather than reporting a phantom delivery.

Verified live against a real `claude` process: a 504-line payload arrived
intact (the agent quoted both its first and last marker lines — the exact
case that previously arrived as its last two lines); deliberately planted
residue was cleared and the agent received only the clean message, with no
concatenation; and every failure path exits non-zero.

Two bugs in the fix itself were caught by that testing and are worth
recording, because both would have made it useless:
- The emptiness check read Claude Code's rotating placeholder
  (`❯ Try "refactor <filepath>"`) as pending text, so every send would have
  looked like a failure. It now tests that *our specific text* left the
  prompt line, which is placeholder-agnostic.
- The "does this message contain a newline" guard used `grep -q $'\n'`, which
  matches every line, so every message spilled to a file. Now a `case` glob.

**#19 — window sizing.** `bin/new-window.sh` (`warden-window`) creates the
session or window, resizes explicitly, and verifies with `display-message`,
exiting non-zero if the window did not reach the requested size. Reproduced
the original failure and confirmed the second window of a session now comes
up 220x3000 rather than 166x37.

**Docs.** `SKILL.md` and `agents/deputy.md` no longer describe the broken
mechanisms at all. Both now mandate `warden-send` and `warden-window`, and
both say explicitly that the exit code must be checked — an undelivered
message that is treated as delivered is the failure mode that made these
bugs expensive rather than merely annoying.

**Still open:** #20's *origin* is unexplained. The mitigation clears residue
reliably, but nobody has established where the unsent text comes from. Worth
capturing a pane immediately before and after a `send-keys`+`Enter` pair to
see whether it is send-keys' own echo, a queued-message artifact, or
something else.
