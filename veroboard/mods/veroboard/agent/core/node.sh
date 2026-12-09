#!/bin/sh
# Runs one of the board's scripts with Node, wherever Node is (user, 2026-12-09). Antigravity runs hooks with sh -c and
# a PATH without your shell's setup (nvm, mise), so a bare "node" isn't found there. Tried in order: node on PATH, the
# path the board's other hooks recorded (~/.config/veroboard/state/node-path), then the usual install folders.
# No Node at all: the hook input is read and nothing printed, so the agent carries on (its hooks fail open).
#   sh node.sh <script.js> [args…]
n=$(command -v node 2>/dev/null)
[ -n "$n" ] && [ -x "$n" ] || n=$(cat "$HOME/.config/veroboard/state/node-path" 2>/dev/null)
if [ -z "$n" ] || [ ! -x "$n" ]; then
  n=
  for c in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.local/share/mise/shims/node" "$HOME/.volta/bin/node" "$HOME"/.nvm/versions/node/*/bin/node; do
    [ -x "$c" ] && n=$c
  done
fi
[ -n "$n" ] || { cat >/dev/null; exit 0; }
exec "$n" "$@"
