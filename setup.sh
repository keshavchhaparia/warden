#!/usr/bin/env bash
# Wires this repo into Claude Code so the repo (not a copy) stays the live source:
#   - SKILL.md            -> ~/.claude/skills/warden/SKILL.md
#   - agents/warden-*.md  -> ~/.claude/agents/
#   - `warden` CLI        -> PATH (npm link)
#   - PostToolUse hook    -> ~/.claude/settings.json (live dashboard activity)
#
# Idempotent: re-run after every `git pull`. It never overwrites a real file
# that isn't already one of its own symlinks.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"

link() {
  local target="$1" link_path="$2"
  if [ -e "$link_path" ] && [ ! -L "$link_path" ]; then
    echo "REFUSING to overwrite a real file: $link_path (move it aside first)" >&2
    return 1
  fi
  mkdir -p "$(dirname "$link_path")"
  ln -sfn "$target" "$link_path"
  echo "linked: $link_path"
}

link "$REPO_DIR/SKILL.md" "$CLAUDE_DIR/skills/warden/SKILL.md"
for f in "$REPO_DIR"/agents/warden-*.md; do
  link "$f" "$CLAUDE_DIR/agents/$(basename "$f")"
done

# v1 agent links, if a previous install left any, point at files that no longer exist.
for old in architect scaling-architect adversarial-architect deployment-architect backend-implementer \
           frontend-implementer test-writer backend-quality frontend-quality security-reviewer \
           overseer deputy scribe; do
  p="$CLAUDE_DIR/agents/$old.md"
  if [ -L "$p" ] && [[ "$(readlink "$p")" == "$REPO_DIR"/* ]]; then rm "$p"; echo "removed v1 link: $p"; fi
done

# A plain symlink into a user bin dir: no npm global prefix to depend on.
BIN_DIR="${WARDEN_BIN_DIR:-$HOME/.local/bin}"
link "$REPO_DIR/bin/warden.js" "$BIN_DIR/warden"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "WARNING: $BIN_DIR is not on PATH; agents need \`warden\` there (or set WARDEN_BIN_DIR)." >&2 ;;
esac

# The hook calls node with an absolute path so it works even where PATH differs.
CLAUDE_DIR="$CLAUDE_DIR" REPO_DIR="$REPO_DIR" node - <<'EOF'
const fs = require('fs');
const path = require('path');
const file = path.join(process.env.CLAUDE_DIR, 'settings.json');
const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const command = `node ${JSON.stringify(path.join(process.env.REPO_DIR, 'bin', 'warden.js'))} hook`;
settings.hooks = settings.hooks || {};
const post = (settings.hooks.PostToolUse || [])
  // drop any earlier warden hook (e.g. from another checkout path) before adding this one
  .map((m) => ({ ...m, hooks: (m.hooks || []).filter((h) => !/warden(\.js)?"? hook$/.test(h.command || '')) }))
  .filter((m) => m.hooks.length);
post.push({ matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash', hooks: [{ type: 'command', command, timeout: 5 }] });
settings.hooks.PostToolUse = post;
if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak-warden`);
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
console.log(`hook: PostToolUse -> ${command} (backup: settings.json.bak-warden)`);
EOF

echo "Done. Start a new Claude Code session to pick up the skill and agents."
