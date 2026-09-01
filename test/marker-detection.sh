#!/usr/bin/env bash
# Regression test for ISSUES.md #1 and #17 — marker detection.
#
# All four historical bugs in this mechanism were "the regex cannot see a
# marker that is plainly on screen". They kept coming back because the logic
# lived inline in a polling loop with no fixture to test it against. This
# file IS that fixture. It feeds captured pane text (the real shapes Claude
# Code renders) through the exact extraction the watcher uses.
set -uo pipefail
pass=0; fail=0

# The extraction under test, kept byte-identical to bin/watch-windows.sh.
extract() {
  local pane="$1"
  local block
  block="$(printf '%s' "$pane" | awk '/⏺/{p=NR} {a[NR]=$0} END{for(i=p;i<=NR;i++) print a[i]}')"
  printf '%s' "$block" \
    | grep -m1 -E '^[[:space:]]*(⏺[[:space:]]*)?(QUESTION-FOR-WARDEN|TASK-DONE|QUESTION|DONE|POSITION):' \
    | sed -E 's/^[[:space:]]*(⏺[[:space:]]*)?//'
}

check() { # name, pane, expected-prefix ("" = expect no match)
  local name="$1" pane="$2" want="$3" got
  got="$(extract "$pane")"
  if [ -z "$want" ]; then
    if [ -z "$got" ]; then echo "  ok   $name"; pass=$((pass+1));
    else echo "  FAIL $name — expected no match, got: $got"; fail=$((fail+1)); fi
  else
    case "$got" in
      "$want"*) echo "  ok   $name"; pass=$((pass+1));;
      *) echo "  FAIL $name"; echo "         want prefix: $want"; echo "         got:         ${got:-<nothing>}"; fail=$((fail+1));;
    esac
  fi
}

echo "marker detection:"

# Bug 1a — glyph on the marker's own line.
check "glyph-prefixed POSITION" \
'⏺ POSITION: index-union beats inflating the $in list' \
'POSITION:'

# Bug 1c / #17 — the case that broke a full live run. A closing marker sits
# many lines below the glyph that opened its turn, and Claude Code indents
# every continuation line by two spaces.
check "indented TASK-DONE far below its glyph" \
'⏺ Final report written.
  Branch: warden/x
  Everything merged and reviewed.
  TASK-DONE: branch warden/x, report at REPORT.md' \
'TASK-DONE:'

check "indented QUESTION-FOR-WARDEN mid-report" \
'⏺ Council round 1 complete.
  Positions are in and converge.
  QUESTION-FOR-WARDEN: nine consolidated items, 1-3 blocking' \
'QUESTION-FOR-WARDEN:'

# Bug 1b — the prompt itself names the marker before any work happens.
# The glyph gate is what prevents this false positive: the pasted prompt sits
# ABOVE the first ⏺, so slicing from the last glyph excludes it.
check "prompt text naming DONE: is not a match" \
'  When you finish, output DONE: followed by a summary.
  Do not skip the marker.' \
''

# A specialist that has only echoed its prompt has not posted anything.
check "no marker at all" \
'⏺ Reading the contract now.
  Ran 2 shell commands' \
''

# TASK-DONE must win over an earlier QUESTION in the same turn, since the
# watcher exits on DONE-family markers.
check "first marker in block wins" \
'⏺ Summary.
  QUESTION: should I also update the docs?
  TASK-DONE: done anyway' \
'QUESTION:'

echo
echo "done-family exit test:"
done_test() { printf '%s' "$1" | grep -q -E '^[[:space:]]*(⏺[[:space:]]*)?(DONE|TASK-DONE):'; }
if done_test "TASK-DONE: x"; then echo "  ok   bare TASK-DONE"; pass=$((pass+1)); else echo "  FAIL bare TASK-DONE"; fail=$((fail+1)); fi
if done_test "  TASK-DONE: x"; then echo "  ok   indented TASK-DONE"; pass=$((pass+1)); else echo "  FAIL indented TASK-DONE"; fail=$((fail+1)); fi
if done_test "⏺ DONE: x"; then echo "  ok   glyph DONE"; pass=$((pass+1)); else echo "  FAIL glyph DONE"; fail=$((fail+1)); fi
if done_test "POSITION: x"; then echo "  FAIL POSITION must not end the watch"; fail=$((fail+1)); else echo "  ok   POSITION does not end the watch"; pass=$((pass+1)); fi

echo
echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
