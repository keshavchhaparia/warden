#!/usr/bin/env bash
#
# warden-window — create a correctly-sized tmux window for a Claude Code agent.
#
# WHY THIS EXISTS (ISSUES.md #3 and #19)
#
# Claude Code's TUI keeps no real scrollback: `tmux capture-pane` sees only
# what fits on screen, so an undersized window loses agent output PERMANENTLY
# (#3). Sessions are therefore created at -x 220 -y 3000.
#
# But `tmux new-window` REJECTS -x/-y (tmux 3.7b), and new windows do NOT
# inherit their session's dimensions — they came up 166x37 in a live run,
# silently destroying pane visibility for every specialist after the first
# (#19). The fix is an explicit resize-window after creation, which is easy to
# forget and impossible to notice until output is already gone.
#
# Usage:
#   warden-window <session> <window-name> <start-dir> [width] [height]
#
# Creates the session if it does not exist, else adds a window to it, then
# resizes and VERIFIES the resize took. Exits non-zero if the window did not
# reach the requested size, rather than leaving a too-small window in play.
#
set -uo pipefail

SESSION="${1:?usage: warden-window <session> <window-name> <start-dir> [w] [h]}"
WINDOW="${2:?window name required}"
DIR="${3:?start dir required}"
W="${4:-220}"
H="${5:-3000}"

if tmux has-session -t "$SESSION" 2>/dev/null; then
  tmux new-window -t "$SESSION" -n "$WINDOW" -c "$DIR" >/dev/null
else
  # -x/-y ARE accepted by new-session, unlike new-window.
  tmux new-session -d -s "$SESSION" -n "$WINDOW" -c "$DIR" -x "$W" -y "$H" >/dev/null
fi

TARGET="${SESSION}:${WINDOW}"

# Always resize explicitly: a window added to an existing session inherits the
# CLIENT's size, not the session's creation size.
tmux resize-window -t "$TARGET" -x "$W" -y "$H" 2>/dev/null || true

actual="$(tmux display-message -p -t "$TARGET" '#{window_width}x#{window_height}' 2>/dev/null || echo '?x?')"
if [ "$actual" != "${W}x${H}" ]; then
  echo "warden-window: WARNING ${TARGET} is ${actual}, wanted ${W}x${H}" >&2
  echo "warden-window: Claude Code keeps no scrollback — output beyond this will be lost" >&2
  exit 1
fi

echo "$TARGET ($actual)"
