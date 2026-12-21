#!/usr/bin/env bash
# Mirror the NTFS source repo into the ext4 build dir (NTFS is noexec and slow for node_modules).
#   sync-build.sh        repo -> build
#   sync-build.sh back   build -> repo, only for files tools rewrite (package.json, lockfile, app.json)
set -euo pipefail
# only needed when the repo sits on a filesystem that can't run builds (e.g. NTFS); set PRICECHECK_BUILD in scripts/local.env
REPO="$(cd "$(dirname "$0")/.." && pwd)"
[[ -f "$REPO/scripts/local.env" ]] && source "$REPO/scripts/local.env"
BUILD="${PRICECHECK_BUILD:?set PRICECHECK_BUILD in scripts/local.env}"

if [[ "${1:-}" == "back" ]]; then
  for f in app/package.json app/package-lock.json app/app.json app/eslint.config.js; do
    cp "$BUILD/$f" "$REPO/$f"
  done
  exit 0
fi

mkdir -p "$BUILD"
rsync -a --delete \
  --exclude .git --exclude node_modules --exclude .expo --exclude dist \
  --exclude 'app/android' --exclude 'app/ios' \
  --exclude .venv --exclude 'scripts/local.env' --exclude apk --exclude __pycache__ --exclude .pytest_cache --exclude '*.db' \
  "$REPO/" "$BUILD/"
