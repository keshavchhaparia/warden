#!/usr/bin/env bash
#
# warden-send — put a message into a Claude Code tmux window, reliably.
#
# WHY THIS EXISTS (ISSUES.md #18 and #20)
#
# Sending text to a Claude Code TUI with plain tmux is unreliable in two ways
# that both fail SILENTLY, and a live run hit each of them repeatedly:
#
#   #18  Long content — via load-buffer/paste-buffer OR a long send-keys —
#        is treated as a bracketed paste, collapses to a "paste again to
#        expand" placeholder, and submits only a FRAGMENT. A 519-line Deputy
#        brief arrived as its last two lines. No error, either side.
#
#   #20  Input boxes accumulate text that was never submitted. A later send
#        concatenates onto that residue, and worse, an instruction can sit
#        unsent indefinitely while the window looks merely idle. One live run
#        stalled at four separate handoffs this way; a plain Enter did not
#        clear it.
#
# The fix is the pattern both a Warden and a Deputy independently converged on
# under fire, made routine:
#
#   1. clear whatever is in the input box first
#   2. never send long text — write it to a file and send a SHORT directive
#      naming that file, which has no length ceiling and leaves the prompt on
#      disk for inspection
#   3. press Enter, then VERIFY the box actually emptied
#   4. retry on failure, and exit non-zero if it never lands
#
# Step 4 is the point. The old failure mode was believing a message was
# delivered when it was not. This exits 1 instead, so a caller can react.
#
# Usage:
#   warden-send <target> --message "short text"
#   warden-send <target> --file /path/to/prompt.txt [--label "one-line summary"]
#   warden-send <target> --message "..." --label "..."   # long messages are
#                                                        # spilled to a file
#                                                        # automatically
# Options:
#   --no-verify   send without confirming submission (not recommended)
#   --timeout N   seconds to wait for the box to clear (default 20)
#
set -uo pipefail

TARGET=""; MESSAGE=""; FILE=""; LABEL=""; VERIFY=1; TIMEOUT=20
# Long send-keys collapses into a bracketed paste. Keep well under that.
MAX_INLINE=220

die() { echo "warden-send: $*" >&2; exit 2; }

[ $# -ge 1 ] || die "usage: warden-send <target> (--message TEXT | --file PATH) [--label TEXT]"
TARGET="$1"; shift
while [ $# -gt 0 ]; do
  case "$1" in
    --message) MESSAGE="${2:-}"; shift 2;;
    --file)    FILE="${2:-}"; shift 2;;
    --label)   LABEL="${2:-}"; shift 2;;
    --no-verify) VERIFY=0; shift;;
    --timeout) TIMEOUT="${2:-20}"; shift 2;;
    *) die "unknown option: $1";;
  esac
done

tmux has-session -t "${TARGET%%:*}" 2>/dev/null || die "no such tmux session for target: $TARGET"
[ -n "$MESSAGE" ] || [ -n "$FILE" ] || die "need --message or --file"

# ---------------------------------------------------------------------------
# Decide what actually gets typed. Anything long goes to disk; only a short
# one-line directive is ever sent as keystrokes.
# ---------------------------------------------------------------------------
spill_dir="${WARDEN_SPILL_DIR:-${TMPDIR:-/tmp}/warden-send}"
mkdir -p "$spill_dir" 2>/dev/null || true

if [ -n "$FILE" ]; then
  [ -f "$FILE" ] || die "no such file: $FILE"
  payload_file="$FILE"
elif [ ${#MESSAGE} -gt "$MAX_INLINE" ] || case "$MESSAGE" in *$'\n'*) true;; *) false;; esac; then
  payload_file="$spill_dir/msg-$(date +%s)-$$.txt"
  printf '%s\n' "$MESSAGE" > "$payload_file"
else
  payload_file=""
fi

if [ -n "$payload_file" ]; then
  if [ -n "$LABEL" ]; then
    TO_SEND="$LABEL Read ${payload_file} in full now and act on it."
  else
    TO_SEND="Read ${payload_file} in full now and act on it."
  fi
  # A label long enough to re-trigger the paste collapse defeats the purpose.
  if [ ${#TO_SEND} -gt "$MAX_INLINE" ]; then
    TO_SEND="Read ${payload_file} in full now and act on it."
  fi
else
  TO_SEND="$MESSAGE"
fi

# ---------------------------------------------------------------------------
# Did our text actually leave the input box?
#
# Do NOT test "is the box empty": an empty Claude Code box renders a rotating
# PLACEHOLDER (❯ Try "refactor <filepath>"), which is indistinguishable from
# pending text once capture-pane strips styling. Testing emptiness makes every
# send look like it failed.
#
# Test the thing we actually care about instead: our own text is no longer
# sitting on the prompt line. That is placeholder-agnostic and survives any
# future change to the hint text.
# ---------------------------------------------------------------------------
prompt_line() {
  tmux capture-pane -t "$TARGET" -p -S -40 2>/dev/null \
    | grep '❯' | tail -1 | sed -E 's/^[[:space:]]*❯[[:space:]]*//'
}

# A distinctive slice of what we sent, short enough to survive wrapping.
probe_of() { printf '%s' "$1" | cut -c1-40; }

still_pending() { # $1 = text that should be gone
  local pane line probe
  pane="$(tmux capture-pane -t "$TARGET" -p -S -40 2>/dev/null || true)"
  # A collapsed paste is definitively "not submitted", whatever else is true.
  printf '%s' "$pane" | grep -q "paste again to expand" && return 0
  line="$(prompt_line)"
  [ -z "$line" ] && return 1
  probe="$(probe_of "$1")"
  [ -z "$probe" ] && return 1
  printf '%s' "$line" | grep -Fq -- "$probe"
}

# Is there leftover text from a previous, never-submitted send? (ISSUES.md #20)
box_has_residue() {
  local pane line
  pane="$(tmux capture-pane -t "$TARGET" -p -S -40 2>/dev/null || true)"
  printf '%s' "$pane" | grep -q "paste again to expand" && return 0
  line="$(prompt_line)"
  [ -z "$line" ] && return 1
  # The placeholder is a hint, not residue.
  printf '%s' "$line" | grep -Eq '^Try "' && return 1
  return 0
}

clear_box() {
  local n=0
  while [ $n -lt 5 ]; do
    box_has_residue || return 0
    tmux send-keys -t "$TARGET" C-u 2>/dev/null || true
    sleep 0.3
    n=$((n + 1))
  done
  box_has_residue && return 1 || return 0
}

attempt=0
while [ $attempt -lt 3 ]; do
  attempt=$((attempt + 1))

  if ! clear_box; then
    echo "warden-send: could not clear input box on $TARGET (attempt $attempt)" >&2
    tmux send-keys -t "$TARGET" Escape 2>/dev/null || true
    sleep 0.5
    continue
  fi

  # -l sends the string literally, so ';' and friends are not read as tmux
  # command separators and key names are not interpreted.
  tmux send-keys -t "$TARGET" -l -- "$TO_SEND" 2>/dev/null || true
  sleep 0.4
  tmux send-keys -t "$TARGET" Enter 2>/dev/null || true

  if [ "$VERIFY" -eq 0 ]; then
    echo "SENT ${TARGET} (unverified)"
    exit 0
  fi

  # Submission is confirmed by OUR TEXT leaving the prompt line. Do not rely on
  # a busy indicator: a fast turn can start and finish inside the poll window.
  waited=0
  while [ "$waited" -lt "$TIMEOUT" ]; do
    if ! still_pending "$TO_SEND"; then
      echo "SENT ${TARGET}${payload_file:+ (payload: $payload_file)}"
      exit 0
    fi
    sleep 1
    waited=$((waited + 1))
  done

  echo "warden-send: message did not submit on $TARGET (attempt $attempt), retrying" >&2
done

echo "warden-send: FAILED to deliver to $TARGET after 3 attempts" >&2
echo "warden-send: payload preserved at ${payload_file:-<inline>}" >&2
exit 1
