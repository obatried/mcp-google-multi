#!/bin/zsh
set -u

# Wrapper for launchd: runs the refresh, sends a macOS notification on failure.
# zsh -lc gives us the login shell PATH so Node from Homebrew is found.

cd /Users/mainz/CC/mcp-google-multi || exit 90

# Inherit PATH from .zprofile/.zshrc
[[ -f "$HOME/.zprofile" ]] && source "$HOME/.zprofile" 2>/dev/null
[[ -f "$HOME/.zshrc"    ]] && source "$HOME/.zshrc"    2>/dev/null

echo "===== $(date -u +%Y-%m-%dT%H:%M:%SZ) =====" >&2

node scripts/refresh-tokens.mjs
status=$?

if [[ $status -ne 0 ]]; then
    osascript -e 'display notification "Google MCP token refresh FAILED — check ~/Library/Logs/google-multi-refresh.log" with title "google-multi" sound name "Basso"' 2>/dev/null || true
fi

exit $status
