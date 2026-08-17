# Issues found running this end to end

Found on the first real run of the `swarm` skill's council mechanism (task:
adding a `/health` endpoint + status badge to a throwaway scratch app,
2026-08-17). All four are concrete and reproduced live, not theoretical.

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

**Fixed** in `SKILL.md`: implementer branches are `swarm/<slug>-backend` /
`swarm/<slug>-frontend` (hyphen, sibling ref — not nested) with an explicit
note in the skill explaining why, so it doesn't get "cleaned up" back to the
more natural-looking nested form later.

## 3. A tmux window can silently never get `claude` started

Spawned four windows via `tmux new-window` + `tmux send-keys ... "claude"
Enter` + a fixed `sleep`, then pasted each window's prompt. One window's
`claude` launch and/or the subsequent paste silently failed — no error
surfaced at the time, the window just sat at an empty shell/welcome prompt
indefinitely while the other three proceeded normally. Only caught by
manually capturing every pane before trusting the batch had worked.

**Not yet fixed structurally** — worked around by verifying each window's
pane content actually changed after every send, and retrying individually
on the one that didn't. `SKILL.md`'s polling loop's existing stall-detection
("no change across several consecutive polls") would eventually have caught
this too, just slower. Worth hardening the initial spawn step itself to
verify (e.g. check for the Claude Code welcome banner in the pane) rather
than trusting a fixed `sleep` before the first paste.

## 4. Anchored marker-detection regex misses Claude Code's own turn glyph

First polling script used `grep -q "^POSITION:"` (anchored to line start).
Claude Code's TUI prefixes the first line of every assistant turn with its
own `⏺ ` glyph in the rendered pane text, so even a fully-compliant
specialist's message (literally starting with `POSITION:`) renders as
`⏺ POSITION: ...` in `tmux capture-pane` output — which an anchored regex
never matches. This produced a false "nobody has posted yet" read for
several minutes while three of the four colleagues had, in fact, already
complied correctly.

**Fixed**: drop the `^` anchor; match `POSITION:`/`QUESTION:`/`DONE:`
anywhere in the captured tail rather than requiring it to be the first
character of a line. Trade-off: this can also false-positive if a
specialist's *own instructions* (echoed back into the pane, e.g. a
correction message that quotes the marker format) contain the literal marker
string — which did in fact happen later in the same run (`QUESTION:` matched
inside an instruction telling the specialist to use `QUESTION:` if needed,
not inside a real question). Mitigation used: only grep the last N lines of
fresh output after a known point, and always read the actual surrounding
text before trusting a match — don't act on the grep result alone.
