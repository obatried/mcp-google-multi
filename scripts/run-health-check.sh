#!/bin/zsh
set -u
# Wrapper for launchd: sources the login shell so Homebrew node is on PATH.
cd /Users/mainz/CC/mcp-google-multi || exit 90
[[ -f "$HOME/.zprofile" ]] && source "$HOME/.zprofile" 2>/dev/null
[[ -f "$HOME/.zshrc"    ]] && source "$HOME/.zshrc"    2>/dev/null
export PATH="/opt/homebrew/bin:$PATH"
echo "===== $(date -u +%Y-%m-%dT%H:%M:%SZ) ====="
node scripts/check-token-health.mjs
