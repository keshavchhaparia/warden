#!/usr/bin/env bash
# Event-driven trigger for dashboard republishing, independent of tmux
# pane markers.
#
# The pane-marker watcher (watch-windows.sh) only tells the Warden about
# QUESTION-FOR-WARDEN:/TASK-DONE:/STALL events on a Deputy's own window. A
# Deputy updates <wardenState> (stage transitions, new lanes, token counts)
# continuously as it works — e.g. the moment council finishes and build
# starts, or Deacon's lane appearing — and none of that is a pane marker on
# the Deputy's own window, so the pane watcher never fires for it. Without
# this script, the dashboard only actually refreshes when a Deputy happens
# to ask a question or finish, and can sit stage-stale (showing "council"
# while a Deputy has moved on into "build") for the entire time nothing
# marker-worthy is happening on that one window. This closes exactly that
# gap by watching the state file's content itself, since only Warden holds
# the Artifact tool (a Deputy is deliberately never given it — see
# deputy.md's Step 5) and so is the only thing that can actually
# regenerate + republish, but there's no reason that needs a human-facing
# "STALL" heuristic in between: a content change is a plain fact, not a
# judgment call, exactly like POSITION:/DONE: lines aren't routed through
# Otto either.
#
# Prints one line, "EVENT stateChanged <path>", every time <wardenState>'s
# content actually changes (hash-compared, not mtime — a rewrite with
# identical content, e.g. re-saving the same object, should not trigger a
# republish). Runs until the file stops existing (rare — only if a session
# deletes it) or forever otherwise; the caller is expected to arm this via
# Monitor with persistent: true for the life of the Warden session, exactly
# once, covering every task's shared <wardenState> (there is only ever one
# file, shared by every task, so one watcher call covers all of them).
#
# On each EVENT, Warden's response is two mechanical commands (regenerate
# via warden-dashboard, republish via the Artifact tool using the stored
# dashboardUrl) — no Otto, no judgment, the same "plain fact" handling
# POSITION:/DONE: already get in watch-windows.sh.
#
# Written for bash 3.2 (macOS's default /bin/bash) — no 4.x+ features.
#
# Usage: watch-state.sh <path-to-wardenState.json> [poll-seconds]

set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "usage: watch-state.sh <path-to-wardenState.json> [poll-seconds]" >&2
  exit 2
fi

STATE_PATH="$1"
POLL_S="${2:-3}"

prev_hash=""

# Seed prev_hash with whatever's there at arm-time so the caller's own
# just-finished publish (the state it already knows about) doesn't
# immediately re-fire as a spurious first event.
if [ -f "$STATE_PATH" ]; then
  prev_hash="$(shasum -a 256 "$STATE_PATH" | cut -d' ' -f1)"
fi

while true; do
  if [ ! -f "$STATE_PATH" ]; then
    exit 0
  fi

  hash="$(shasum -a 256 "$STATE_PATH" | cut -d' ' -f1)"
  if [ "$hash" != "$prev_hash" ]; then
    prev_hash="$hash"
    echo "EVENT stateChanged ${STATE_PATH}"
  fi

  sleep "$POLL_S"
done
