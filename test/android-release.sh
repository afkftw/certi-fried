#!/bin/sh
# The signed version that people install must start too. Usage: android-release.sh <folder with apk> <screenshot folder>
set -e
apk=$(ls "$1"/certi-fried-*.apk 2>/dev/null | head -1)
[ -n "$apk" ] || { echo "no signed build here"; exit 0; }
adb uninstall app.tansu.notes >/dev/null 2>&1 || true
adb install "$apk"
adb shell am start -W -n app.tansu.notes/.MainActivity
sleep 6
adb shell pidof app.tansu.notes >/dev/null || { adb logcat -d -t 200; exit 1; }
adb exec-out screencap -p > "$2/5-signed-version.png"
adb shell dumpsys package app.tansu.notes | grep -E 'versionName|versionCode'
