#!/usr/bin/env bash
# Gate before every commit: Markdown lint, front matter, toc.yml, relative links, secrets.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> markdownlint"
npx -y markdownlint-cli2@0.18.1 "**/*.md"

echo "==> front matter, toc.yml and links"
node scripts/check-content.mjs

echo "==> demo excerpts"
node scripts/check-demo-excerpts.mjs

echo "==> private hosts"
if grep -rInE 'benouarets\.cloud|manduo' --include='*.md' --include='*.yml' . | grep -v '^./README.md'; then
  echo "private host or customer name found" >&2
  exit 1
fi

echo "==> gitleaks"
gitleaks dir . --no-banner --redact
if [ -d .git ] && git rev-parse HEAD >/dev/null 2>&1; then
  gitleaks git . --no-banner --redact
fi

echo "all checks passed"
