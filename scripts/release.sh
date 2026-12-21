#!/usr/bin/env bash
# Builds the release APK for GitHub and prints the commands to publish it. Publishes nothing itself.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
[[ -f scripts/local.env ]] && source scripts/local.env
BUILD="${PRICECHECK_BUILD:-$REPO}"

VERSION=$(node -p "require('./app/app.json').expo.version")
CODE=$(node -p "require('./app/app.json').expo.android.versionCode")
NOTES="fastlane/metadata/android/en-US/changelogs/$CODE.txt"
[[ -f "$NOTES" ]] || { echo "add $NOTES first" >&2; exit 1; }

bash scripts/build-apk.sh
mkdir -p apk
OUT="apk/pricecheck-v$VERSION.apk"
cp "$BUILD/pricecheck-debug.apk" "$OUT"

BT=$(ls -d "${ANDROID_HOME:-$HOME/Android/Sdk}"/build-tools/* | sort -V | tail -1)
"$BT/apksigner" verify --print-certs "$OUT" | grep -E "SHA-256|DN"
"$BT/aapt2" dump badging "$OUT" | awk "NR==1"

echo
echo "APK:     $OUT ($(du -h "$OUT" | cut -f1))"
echo "SHA-256: $(sha256sum "$OUT" | cut -d' ' -f1)"
echo
echo "When the release commit is pushed:"
echo "  git tag v$VERSION && git push origin v$VERSION"
echo "  gh release create v$VERSION \"$OUT\" --title \"PriceCheck $VERSION\" --notes-file $NOTES"
