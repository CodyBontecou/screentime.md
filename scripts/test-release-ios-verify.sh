#!/usr/bin/env bash
# Tests `release-ios.sh --verify` on any OS with stub codesign, PlistBuddy and unzip first on PATH.
# The codesign stub prints raw plist XML, as `codesign -d --entitlements :- <bundle>` does.
#   scripts/test-release-ios-verify.sh
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/release-ios.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin"

# A fixture .ipa is a text file naming a directory; the unzip stub copies that tree.
cat >"$work/bin/unzip" <<'S'
#!/usr/bin/env bash
# unzip -q IPA -d DIR
cp -R "$(cat "$2")/." "$4"
S
# Each bundle keeps its entitlements in entitlements.xml; no file means unsigned.
cat >"$work/bin/codesign" <<'S'
#!/usr/bin/env bash
# codesign -d --entitlements :- BUNDLE
[ "$1 $2 $3" = "-d --entitlements :-" ] || { echo "unexpected codesign args: $*" >&2; exit 2; }
[ -f "$4/entitlements.xml" ] || { echo "$4: code object is not signed at all" >&2; exit 1; }
cat "$4/entitlements.xml"
S
# PlistBuddy -c "Print :A:B" FILE (FILE may be /dev/stdin): prints the value after the last key.
cat >"$work/bin/PlistBuddy" <<'S'
#!/usr/bin/env bash
key=${2##*:}
value=$(tr -d '\n\t' <"$3" | grep -oE "<key>$key</key> *<[^>]+/?>[^<]*" | head -n 1 \
  | sed -E 's/^<key>[^<]*<\/key> *//; s/^<(true|false)\/>$/\1/; s/^<[a-z]+>//') || true
[ -n "$value" ] || exit 1
echo "$value"
S
chmod +x "$work"/bin/*
export PATH="$work/bin:$PATH"

entitlements() { # entitlements VALUE|none
  [ "$1" = none ] && return
  cat <<X
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>application-identifier</key>
	<string>67KC823C9A.tech.isolated.screentime</string>
	<key>com.apple.developer.family-controls</key>
	<$1/>
</dict>
</plist>
X
}

# make_ipa NAME APP_ENT EXT_POINT EXT_ENT : an app with one extension (EXT_POINT empty: none)
make_ipa() {
  local root="$work/$1" app="$work/$1/Payload/App.app" appex="$work/$1/Payload/App.app/PlugIns/Ext.appex"
  mkdir -p "$app"
  entitlements "$2" >"$app/entitlements.xml"
  [ -s "$app/entitlements.xml" ] || rm "$app/entitlements.xml"
  if [ -n "$3" ]; then
    mkdir -p "$appex"
    entitlements "$4" >"$appex/entitlements.xml"
    [ -s "$appex/entitlements.xml" ] || rm "$appex/entitlements.xml"
    cat >"$appex/Info.plist" <<X
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>NSExtension</key>
	<dict>
		<key>NSExtensionPointIdentifier</key>
		<string>$3</string>
	</dict>
</dict>
</plist>
X
  fi
  echo "$root" >"$work/$1.ipa"
}

failures=0
# expect NAME pass|fail
expect() {
  local out status=0
  out=$("$script" --verify "$work/$1.ipa" 2>&1) || status=$?
  if { [ "$2" = pass ] && [ $status -eq 0 ]; } || { [ "$2" = fail ] && [ $status -ne 0 ]; }; then
    echo "PASS $1"
  else
    echo "FAIL $1: expected $2, exit $status"; echo "$out" | sed 's/^/     /'
    failures=$((failures + 1))
  fi
}

ST=com.apple.deviceactivity.monitor-extension
make_ipa a_all_signed true "$ST" true;            expect a_all_signed pass
make_ipa b_app_missing none "$ST" true;           expect b_app_missing fail
make_ipa c_ext_missing true "$ST" none;           expect c_ext_missing fail
make_ipa d_other_ext_ignored true com.apple.widgetkit-extension none; expect d_other_ext_ignored pass
make_ipa e_app_false false "$ST" true;            expect e_app_false fail
make_ipa f_ext_false true "$ST" false;            expect f_ext_false fail
make_ipa g_no_ext true "" "";                     expect g_no_ext pass

# A store release refuses every QA switch client/env.js reads, including the skip-onboarding one.
for flag in $(grep -oE 'process\.env\.EXPO_PUBLIC_[A-Z0-9_]+' "$(dirname "$script")/../client/env.js" | sed 's/process\.env\.//' | sort -u); do
  status=0
  out=$(env "$flag=1" "$script" --no-upload 2>&1) || status=$?
  if [ $status -ne 0 ] && echo "$out" | grep -q "refusing to build a store release.*"; then
    echo "PASS refuses $flag"
  else
    echo "FAIL refuses $flag: exit $status"; failures=$((failures + 1))
  fi
done

[ $failures -eq 0 ] || { echo "$failures failed"; exit 1; }
echo "all passed"
