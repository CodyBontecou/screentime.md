#!/usr/bin/env bash
# Builds the iPhone app for the App Store and uploads it to App Store Connect (docs/development.md).
#
#   scripts/release-ios.sh              prebuild, archive, export the .ipa, upload it
#   scripts/release-ios.sh --no-upload  stop after exporting the .ipa
#   scripts/release-ios.sh --verify IPA only check the Family Controls entitlement of an existing .ipa
#   scripts/release-ios.sh --unsigned   stop after an unsigned archive (CODE_SIGNING_ALLOWED=NO);
#                                       checks that the release build compiles, needs no profiles
#
# Environment (keys and profiles stay outside the repository):
#   SCREENTIME_IOS_PROFILE         name of the App Store provisioning profile for tech.isolated.screentime
#   SCREENTIME_IOS_WIDGET_PROFILE  same for tech.isolated.screentime.ExpoWidgetsTarget (SCREENTIME_WIDGET=1)
#   SCREENTIME_WIDGET=1            include the widget (both ids need the App Group in their profiles)
#   SCREENTIME_BUILD_NUMBER        CFBundleVersion; default: the UTC time as YYYYMMDDHHmm
#   ASC_KEY_ID, ASC_ISSUER_ID, ASC_PRIVATE_KEY_PATH
#                                  App Store Connect API key for the upload (`asc builds upload`)
set -euo pipefail

ASC_APP_ID=6841074668
TEAM_ID=67KC823C9A
OUT=.derived/release

fail() {
  echo "release-ios: $*" >&2
  exit 1
}

# Every signed bundle that uses Screen Time APIs must carry the Family Controls entitlement, or App
# Review rejects the build (guideline 2.5.1). It is dropped when the App Store provisioning profile
# lacks Apple's Family Controls distribution approval, so check the signature, not app.json.
KEY=com.apple.developer.family-controls

# `codesign -d --entitlements :- X` prints the entitlements as raw plist XML on stdout. (Plain `-`
# prefixes a binary blob header, which PlistBuddy cannot read.)
plistbuddy() {
  if [ -x /usr/libexec/PlistBuddy ]; then /usr/libexec/PlistBuddy "$@"; else PlistBuddy "$@"; fi
}

has_entitlement() {
  local plist
  plist=$(codesign -d --entitlements :- "$1" 2>/dev/null) || return 1
  [ -n "$plist" ] || return 1
  [ "$(plistbuddy -c "Print :$KEY" /dev/stdin <<<"$plist" 2>/dev/null || true)" = true ]
}

# verify_ipa IPA : the app, and each Screen Time extension in it, must be signed with $KEY.
verify_ipa() {
  local ipa=$1 dir app appex point
  [ -f "$ipa" ] || fail "no .ipa at $ipa"
  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' RETURN
  unzip -q "$ipa" -d "$dir" || fail "cannot unzip $ipa"
  app=$(ls -d "$dir"/Payload/*.app 2>/dev/null | head -n 1 || true)
  [ -n "$app" ] || fail "no .app in $ipa"
  has_entitlement "$app" || fail "$(basename "$app") in $ipa is not signed with $KEY.
The App Store provisioning profile lacks Family Controls. Request Family Controls distribution for
tech.isolated.screentime in the Apple Developer portal, enable it on the App ID, download the
regenerated App Store profile and build again."
  echo "ok   $KEY in $(basename "$app")"
  for appex in "$app"/PlugIns/*.appex; do
    [ -d "$appex" ] || continue
    point=$(plistbuddy -c 'Print :NSExtension:NSExtensionPointIdentifier' "$appex/Info.plist" 2>/dev/null || true)
    case "$point" in
      com.apple.deviceactivity.* | com.apple.managedsettings.* | com.apple.family-controls.*)
        has_entitlement "$appex" || fail "$(basename "$appex") ($point) in $ipa is not signed with $KEY"
        echo "ok   $KEY in $(basename "$appex")"
        ;;
    esac
  done
}

mode=upload
case "${1:-}" in
  '') ;;
  --no-upload) mode=export ;;
  --unsigned) mode=unsigned ;;
  --verify)
    [ $# -eq 2 ] || fail "usage: release-ios.sh --verify <path to .ipa>"
    verify_ipa "$2"
    exit 0
    ;;
  -h | --help)
    sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
  *) fail "unknown option $1 (use --no-upload, --unsigned, --verify <ipa> or --help)" ;;
esac

cd "$(dirname "$0")/.."

# 1. No QA switches in a store build. EXPO_PUBLIC_* values are baked into the JS bundle, from the
# environment or from .env files, so check both for every flag client/env.js reads.
flags=$(grep -oE 'process\.env\.EXPO_PUBLIC_[A-Z0-9_]+' client/env.js | sed 's/process\.env\.//' | sort -u)
[ -n "$flags" ] || fail "found no EXPO_PUBLIC_ flags in client/env.js; update this script"
found=()
for flag in $flags; do
  [ -n "${!flag:-}" ] && found+=("$flag (environment)")
  for file in .env .env.local .env.production .env.production.local; do
    if [ -f "$file" ] && grep -qE "^[[:space:]]*(export[[:space:]]+)?${flag}=" "$file"; then
      found+=("$flag ($file)")
    fi
  done
done
if [ ${#found[@]} -gt 0 ]; then
  echo "release-ios: refusing to build a store release with QA switches set:" >&2
  printf '  %s\n' "${found[@]}" >&2
  fail "unset them (or remove them from the .env file) and run again"
fi

# 2. Signing and upload settings, checked before the long build.
widget=0
[ "${SCREENTIME_WIDGET:-}" = 1 ] && widget=1
missing=()
if [ "$mode" = unsigned ]; then
  unset SCREENTIME_IOS_PROFILE SCREENTIME_IOS_WIDGET_PROFILE
else
  [ -n "${SCREENTIME_IOS_PROFILE:-}" ] || missing+=("SCREENTIME_IOS_PROFILE (App Store profile name for tech.isolated.screentime)")
  if [ $widget = 1 ] && [ -z "${SCREENTIME_IOS_WIDGET_PROFILE:-}" ]; then
    missing+=("SCREENTIME_IOS_WIDGET_PROFILE (App Store profile name for tech.isolated.screentime.ExpoWidgetsTarget)")
  fi
fi
if [ "$mode" = upload ]; then
  command -v asc >/dev/null || missing+=("the asc CLI on PATH (brew install asc)")
  [ -n "${ASC_KEY_ID:-}" ] || missing+=("ASC_KEY_ID")
  [ -n "${ASC_ISSUER_ID:-}" ] || missing+=("ASC_ISSUER_ID")
  if [ -z "${ASC_PRIVATE_KEY_PATH:-}" ] || [ ! -f "${ASC_PRIVATE_KEY_PATH}" ]; then
    missing+=("ASC_PRIVATE_KEY_PATH (path to the AuthKey_*.p8 file)")
  fi
fi
if [ ${#missing[@]} -gt 0 ]; then
  echo "release-ios: missing settings for a signed release:" >&2
  printf '  %s\n' "${missing[@]}" >&2
  fail "set them in the environment, or run with --unsigned to only check that the archive builds"
fi

export SCREENTIME_BUILD_NUMBER="${SCREENTIME_BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}"
if [ $widget = 1 ]; then export SCREENTIME_WIDGET=1; else unset SCREENTIME_WIDGET; fi
echo "release-ios: build $SCREENTIME_BUILD_NUMBER, widget $([ $widget = 1 ] && echo on || echo off), mode $mode"

# 3. Native project from app.json / app.config.js (plugins/release-signing.cjs sets manual signing).
# CocoaPods fails without a UTF-8 locale, and prebuild still exits 0 when `pod install` fails.
export LANG="${LANG:-en_US.UTF-8}" LC_ALL="${LC_ALL:-en_US.UTF-8}"
npx expo prebuild -p ios --clean

workspace=$(ls -d ios/*.xcworkspace 2>/dev/null | head -n 1 || true)
[ -n "$workspace" ] || fail "prebuild made no Xcode workspace (did pod install fail? see above)"
scheme=$(basename "$workspace" .xcworkspace)
archive="$OUT/$scheme.xcarchive"
rm -rf "$archive" "$OUT/export"

# 4. Archive, with one derived data folder reused across releases.
archive_args=(
  -workspace "$workspace" -scheme "$scheme" -configuration Release
  -destination generic/platform=iOS -derivedDataPath "$OUT" -archivePath "$archive"
)
if [ "$mode" = unsigned ]; then
  xcodebuild "${archive_args[@]}" archive CODE_SIGNING_ALLOWED=NO
  echo "release-ios: unsigned archive at $archive (not uploadable)"
  exit 0
fi
xcodebuild "${archive_args[@]}" archive

# 5. Export the .ipa with the App Store profiles.
xml() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' <<<"$1"; }
profiles="    <key>tech.isolated.screentime</key><string>$(xml "$SCREENTIME_IOS_PROFILE")</string>"
if [ $widget = 1 ]; then
  profiles+=$'\n'"    <key>tech.isolated.screentime.ExpoWidgetsTarget</key><string>$(xml "$SCREENTIME_IOS_WIDGET_PROFILE")</string>"
fi
cat >"$OUT/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Apple Distribution</string>
  <key>provisioningProfiles</key>
  <dict>
$profiles
  </dict>
  <key>uploadSymbols</key><true/>
  <key>destination</key><string>export</string>
</dict>
</plist>
EOF
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$OUT/export" \
  -exportOptionsPlist "$OUT/ExportOptions.plist"
ipa=$(ls "$OUT"/export/*.ipa | head -n 1)
[ -f "$ipa" ] || fail "export produced no .ipa in $OUT/export"
verify_ipa "$ipa"
if [ "$mode" = export ]; then
  echo "release-ios: $ipa (build $SCREENTIME_BUILD_NUMBER), not uploaded"
  exit 0
fi

# 6. Upload with the API key from the environment.
asc builds upload --app "$ASC_APP_ID" --ipa "$ipa"
echo "release-ios: uploaded build $SCREENTIME_BUILD_NUMBER to App Store Connect app $ASC_APP_ID"
