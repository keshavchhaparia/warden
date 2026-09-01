#!/usr/bin/env bash
# Event-driven replacement for "sleep N, invoke Otto, repeat" polling.
#
# Watches one or more tmux windows via cheap, zero-token local checks
# (tmux capture-pane + a content hash) and prints a line to stdout ONLY
# when something an orchestrator actually needs to act on has happened:
#   EVENT <target> <marker-line>   - a new QUESTION:/DONE:/POSITION: line
#                                     (or QUESTION-FOR-WARDEN:/TASK-DONE:)
#                                     appeared and the pane has settled
#                                     (stopped redrawing) since
#   STALL <target> <seconds>       - a target has shown zero output change
#                                     for that long and isn't done yet
# Silent otherwise. Meant to be run via the Monitor tool so the caller is
# only notified (and only spends LLM tokens interpreting) on a real event,
# not on a fixed cadence regardless of whether anything changed.
#
# A <target> is a full tmux target string, "session:window" — e.g.
# "deputy-fix-auth:deputy" or "council-fix-auth:mara". This is deliberately
# not split into separate session/window arguments: it lets one invocation
# watch windows that live in *different* tmux sessions at once (e.g. a
# Warden watching every active Deputy session in one call), and a Deputy
# watching its own several same-session specialist windows in another.
#
# Why this exists instead of watching tmux's raw byte stream (pipe-pane):
# Claude Code's TUI redraws using cursor-addressing escape sequences, not
# literal newlines/spaces, so grepping the raw pty stream for a marker is
# unreliable (a marker line can be split across escape codes, or caught
# mid-redraw). `tmux capture-pane` does the terminal emulation for you and
# returns properly rendered text — this script polls that cheaply and
# hashes it locally (no LLM call) until it stabilizes, THEN greps the
# rendered text. Verified against a real running Claude Code TUI session
# before being wired into the skill — see ISSUES.md.
#
# Written for bash 3.2 (macOS's default /bin/bash) — no associative
# arrays, no `${var,,}`, no other 4.x+ features. Uses parallel indexed
# arrays keyed by position instead.
#
# Usage: watch-windows.sh <stall-seconds> <session:window> [session:window...]
# Exits 0 once every named target has emitted a DONE-family marker
# (DONE: or TASK-DONE:), so the Monitor task ends on its own instead of
# running to timeout.

set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "usage: watch-windows.sh <stall-seconds> <session:window> [session:window...]" >&2
  exit 2
fi

STALL_S="$1"; shift
TARGETS=("$@")
N="${#TARGETS[@]}"

if [ "$N" -eq 0 ]; then
  echo "usage: watch-windows.sh <stall-seconds> <session:window> [session:window...]" >&2
  exit 2
fi

prev_hash=()
prev_marker=()
stable_count=()
last_change_ts=()
is_done=()

now="$(date +%s)"
i=0
while [ "$i" -lt "$N" ]; do
  prev_hash[$i]=""
  prev_marker[$i]=""
  stable_count[$i]=0
  last_change_ts[$i]="$now"
  is_done[$i]=0
  i=$((i + 1))
done

all_done() {
  local j=0
  while [ "$j" -lt "$N" ]; do
    [ "${is_done[$j]}" -eq 0 ] && return 1
    j=$((j + 1))
  done
  return 0
}

while true; do
  now="$(date +%s)"
  i=0
  while [ "$i" -lt "$N" ]; do
    if [ "${is_done[$i]}" -eq 1 ]; then
      i=$((i + 1))
      continue
    fi
    t="${TARGETS[$i]}"

    pane="$(tmux capture-pane -t "$t" -p -S -500 2>/dev/null || true)"
    hash="$(printf '%s' "$pane" | shasum -a 256 | cut -d' ' -f1)"

    if [ "$hash" != "${prev_hash[$i]}" ]; then
      prev_hash[$i]="$hash"
      stable_count[$i]=0
      last_change_ts[$i]="$now"
    else
      stable_count[$i]=$(( stable_count[$i] + 1 ))
      # settled for 2 consecutive checks (~2s at the default cadence below)
      # -> safe to treat this render as final, not mid-redraw
      if [ "${stable_count[$i]}" -eq 2 ]; then
        # "last ⏺ line, search to end": Claude Code prefixes the FIRST line of
        # each assistant turn with a ⏺ glyph and INDENTS every continuation
        # line by two spaces. Closing markers (DONE:/TASK-DONE:) and mid-report
        # markers (QUESTION-FOR-WARDEN:) are, by protocol, written at the end
        # of a long message — so they are always continuation lines and always
        # indented. The pattern MUST therefore allow leading whitespace; see
        # ISSUES.md #17, where an anchored '^(⏺ )?' regex made every marker in
        # a full live run invisible and reported them as STALLs instead.
        # Covers the specialist protocol (QUESTION:/DONE:/POSITION:) and the
        # Deputy->Warden protocol (QUESTION-FOR-WARDEN:/TASK-DONE:).
        marker_block="$(printf '%s' "$pane" | awk '/⏺/{p=NR} {a[NR]=$0} END{for(i=p;i<=NR;i++) print a[i]}')"
        marker_line="$(printf '%s' "$marker_block" | grep -m1 -E '^[[:space:]]*(⏺[[:space:]]*)?(QUESTION-FOR-WARDEN|TASK-DONE|QUESTION|DONE|POSITION):' || true)"
        # normalise: strip the indent/glyph so downstream comparison and output
        # are stable regardless of how the TUI happened to render it
        marker_line="$(printf '%s' "$marker_line" | sed -E 's/^[[:space:]]*(⏺[[:space:]]*)?//')"
        if [ -n "$marker_line" ] && [ "$marker_line" != "${prev_marker[$i]}" ]; then
          prev_marker[$i]="$marker_line"
          echo "EVENT ${t} ${marker_line}"
          if printf '%s' "$marker_line" | grep -q -E '^[[:space:]]*(⏺[[:space:]]*)?(DONE|TASK-DONE):'; then
            is_done[$i]=1
          fi
        fi
      fi
    fi

    if [ $(( now - last_change_ts[i] )) -ge "$STALL_S" ]; then
      echo "STALL ${t} ${STALL_S}"
      last_change_ts[$i]="$now"   # don't re-fire every tick while still stalled
    fi

    i=$((i + 1))
  done

  all_done && exit 0
  sleep 1
done
