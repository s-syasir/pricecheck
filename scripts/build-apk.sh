#!/usr/bin/env bash
# Standalone APK (JS bundled, optimized) signed with a debug keystore, copied to the folders in PRICECHECK_APK_DIRS.
# Machine-specific paths go in scripts/local.env (gitignored); see scripts/local.env.example.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
[[ -f "$REPO/scripts/local.env" ]] && source "$REPO/scripts/local.env"
BUILD="${PRICECHECK_BUILD:-$REPO}"
KEY="${PRICECHECK_KEYSTORE:-$HOME/.android/debug.keystore}"
KEY_BACKUP="${PRICECHECK_KEYSTORE_BACKUP:-}"
OUT_DIRS=("${PRICECHECK_APK_DIRS[@]:-$REPO/apk}")
APKSIGNER="${APKSIGNER:-$(ls -d "${ANDROID_HOME:-$HOME/Android/Sdk}"/build-tools/*/apksigner | sort -V | tail -1)}"

# a different key would force an uninstall on the phone and wipe the app's data
[[ -f "$KEY" ]] || { echo "missing $KEY" >&2; exit 1; }
if [[ -n "$KEY_BACKUP" ]]; then
  [[ "$(sha256sum < "$KEY")" == "$(sha256sum < "$KEY_BACKUP")" ]] || { echo "debug key differs from backup" >&2; exit 1; }
fi

[[ "$BUILD" != "$REPO" ]] && bash "$REPO/scripts/sync-build.sh"
cd "$BUILD/app"
npm install --no-audit --no-fund
npx tsc --noEmit
npx expo lint
CI=1 npx expo prebuild --platform android --no-install
echo "sdk.dir=${ANDROID_HOME:-$HOME/Android/Sdk}" > android/local.properties
(cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64 --console=plain -q)

SRC=android/app/build/outputs/apk/release/app-release.apk
SIGNED="$BUILD/pricecheck-debug.apk"
"$APKSIGNER" sign --ks "$KEY" --ks-pass pass:android --ks-key-alias androiddebugkey --out "$SIGNED" "$SRC"
"$APKSIGNER" verify --print-certs "$SIGNED" | grep -i "SHA-256"

for d in "${OUT_DIRS[@]}"; do
  mkdir -p "$d"
  cp "$SIGNED" "$d/pricecheck-debug.apk"
  echo "copied to $d"
done
