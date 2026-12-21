#!/usr/bin/env bash
# Takes the README / store screenshots from an emulator or phone that already has PriceCheck installed.
# It never starts an emulator itself. Before running: open the app once, set the ZIP in Settings
# (and any keys you want shown), then: SERIAL=emulator-5554 bash scripts/screenshots.sh
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$REPO/fastlane/metadata/android/en-US/images/phoneScreenshots"
SERIAL="${SERIAL:?set SERIAL to the device from adb devices}"
APP=org.yasirsgarage.pricecheck
# Frosted Flakes 12 oz and Annie's Shells & White Cheddar: stocked almost everywhere
UPCS=(0041192100437 0013562000043)
TMP="$(mktemp -d)"
trap 'adb -s "$SERIAL" shell am broadcast -a com.android.systemui.demo -e command exit >/dev/null; rm -rf "$TMP"' EXIT

a() { adb -s "$SERIAL" "$@"; }
open_link() { a shell am start -W -a android.intent.action.VIEW -d "pricecheck://$1" "$APP" >/dev/null; sleep "${2:-6}"; }
shot() { a exec-out screencap -p > "$OUT/$1.png"; echo "saved $1.png"; }

# taps the element whose accessibility label or text matches, so layout changes don't break the script
tap() {
  a shell uiautomator dump /sdcard/ui.xml >/dev/null
  a pull /sdcard/ui.xml "$TMP/ui.xml" >/dev/null
  local b
  b=$(python3 -I - "$TMP/ui.xml" "$1" <<'PY'
import re, sys, xml.etree.ElementTree as ET
for n in ET.parse(sys.argv[1]).iter("node"):
    if sys.argv[2] in (n.get("content-desc"), n.get("text")):
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", n.get("bounds")))
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
PY
)
  [[ -n "$b" ]] || { echo "no element labelled '$1' on screen" >&2; return 1; }
  # shellcheck disable=SC2086
  a shell input tap $b
  sleep 1
}

mkdir -p "$OUT"
# a clean status bar: fixed clock, full battery and signal, no notification icons
a shell settings put global sysui_demo_allowed 1
a shell am broadcast -a com.android.systemui.demo -e command enter >/dev/null
a shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941 >/dev/null
a shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false >/dev/null
a shell am broadcast -a com.android.systemui.demo -e command network -e wifi show -e level 4 -e mobile hide >/dev/null
a shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false >/dev/null

# 1: the answer for one product, per ounce
open_link "product/${UPCS[0]}" 14
shot 1

# 2: further down the same screen: every store, then Better deals nearby
a shell input swipe 540 1800 540 700 400
sleep 2
shot 2
a shell input swipe 540 1800 540 600 400
sleep 2
shot 3

# put both products on the list, unless they're already there
for u in "${UPCS[@]}"; do
  open_link "product/$u" 12
  tap "Add to list" || true
done

# 4: the trip plan
open_link list 15
shot 4

# 5: receipt scanning
open_link receipt 4
shot 5

# 6: your stores and drive distance
# unscrolled: Settings has no header backdrop, so scrolled text would sit under the status bar
open_link settings 4
shot 6

echo "Screenshots in $OUT. Check them, then reference the ones you want in README.md."
