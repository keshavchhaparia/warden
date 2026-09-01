#!/usr/bin/env bash
# Wires this repo into a Claude Code installation: symlinks SKILL.md into
# ~/.claude/skills/warden/ and every agents/*.md into ~/.claude/agents/,
# so this repo (not a copy) is the live, editable source of truth.
#
# Safe to re-run any time (e.g. after `git pull`) — idempotent, and refuses
# to overwrite a real file that isn't already one of this script's own
# symlinks, so it never silently clobbers something unrelated.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
AGENTS=(architect scaling-architect adversarial-architect deployment-architect
        backend-implementer frontend-implementer test-writer backend-quality
        frontend-quality security-reviewer overseer deputy scribe)

link() {
  local target="$1" link_path="$2"
  if [ -e "$link_path" ] && [ ! -L "$link_path" ]; then
    echo "REFUSING to overwrite a real (non-symlink) file: $link_path" >&2
    echo "  Move it aside yourself first if you want setup.sh to manage this path." >&2
    return 1
  fi
  mkdir -p "$(dirname "$link_path")"
  rm -f "$link_path"
  ln -s "$target" "$link_path"
  echo "linked: $link_path -> $target"
}

echo "Wiring $REPO_DIR into $CLAUDE_DIR ..."

link "$REPO_DIR/SKILL.md" "$CLAUDE_DIR/skills/warden/SKILL.md"

for name in "${AGENTS[@]}"; do
  link "$REPO_DIR/agents/$name.md" "$CLAUDE_DIR/agents/$name.md"
done

echo
if command -v npm >/dev/null 2>&1; then
  echo "Linking warden-dashboard, warden-watch, warden-watch-state, and warden-tokens onto PATH (npm link) ..."
  (cd "$REPO_DIR" && npm link) && echo "linked: warden-dashboard, warden-watch, warden-watch-state, and warden-tokens are now on PATH" \
    || echo "npm link failed or needs sudo — the skill still works without it, falling back to: node $REPO_DIR/bin/warden-dashboard.js, bash $REPO_DIR/bin/watch-windows.sh, bash $REPO_DIR/bin/watch-state.sh, and node $REPO_DIR/bin/session-tokens.js"
else
  echo "npm not found — skipping CLI PATH link. The skill falls back to: node $REPO_DIR/bin/warden-dashboard.js, bash $REPO_DIR/bin/watch-windows.sh, bash $REPO_DIR/bin/watch-state.sh, and node $REPO_DIR/bin/session-tokens.js"
fi

echo
for cmd in tmux claude; do
  command -v "$cmd" >/dev/null 2>&1 && echo "found: $cmd" || echo "MISSING: $cmd — required for this skill to actually run (see README)"
done

echo
echo "Done. Restart Claude Code (or start a new session) to pick up the skill and agents."
