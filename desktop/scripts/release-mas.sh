#!/usr/bin/env bash
# Builds the Mac App Store package, checks its signatures and entitlements, and uploads it to
# App Store Connect. Run from desktop/ as `npm run release:mas`. See docs/development.md.
#
#   release-mas.sh               build, check, upload
#   release-mas.sh --no-upload   build and check only
#   release-mas.sh --verify APP  only check the entitlements of an existing .app
#
# Environment:
#   SCREENTIME_MAS_PROFILE   Mac App Store provisioning profile
#                            (default build/embedded.provisionprofile, never committed)
#   SCREENTIME_BUILD_NUMBER  CFBundleVersion (default: UTC time as YYYYMMDDHHmm)
#   ASC_KEY_ID, ASC_ISSUER_ID, ASC_PRIVATE_KEY_PATH
#                            App Store Connect API key for the upload
set -euo pipefail
cd "$(dirname "$0")/.."

TEAM_ID=67KC823C9A
APP_GROUP="$TEAM_ID.tech.isolated.screentime"
PRODUCT=screentime.md

fail() {
  echo "release-mas: $*" >&2
  exit 1
}

# Prints the entitlements of a signed bundle or binary as an XML plist into file $2.
entitlements() {
  if ! codesign -d --entitlements - --xml "$1" >"$2" 2>/dev/null || [ ! -s "$2" ]; then
    return 1
  fi
}

# check_entitlements PATH KEY... : every KEY must be true in PATH's signature.
check_entitlements() {
  local path=$1 plist missing=() key
  shift
  [ -e "$path" ] || fail "missing $path"
  plist=$(mktemp)
  if ! entitlements "$path" "$plist"; then
    rm -f "$plist"
    fail "$path has no entitlements (unsigned, or signed without them)"
  fi
  for key in "$@"; do
    if [ "$(/usr/libexec/PlistBuddy -c "Print :$key" "$plist" 2>/dev/null)" != true ]; then
      missing+=("$key")
    fi
  done
  if [ "$path" = "$APP" ] &&
    ! /usr/libexec/PlistBuddy -c "Print :com.apple.security.application-groups" "$plist" 2>/dev/null |
    grep -qx "[[:space:]]*$APP_GROUP"; then
    missing+=("com.apple.security.application-groups ($APP_GROUP)")
  fi
  rm -f "$plist"
  if [ ${#missing[@]} -gt 0 ]; then
    fail "$path lacks: ${missing[*]}"
  fi
  echo "ok   entitlements of ${path#"$(dirname "$APP")/"}"
}

verify_app() {
  APP=$1
  [ -d "$APP" ] || fail "no app at $APP"
  team=$(/usr/libexec/PlistBuddy -c 'Print :ElectronTeamID' "$APP/Contents/Info.plist" 2>/dev/null || true)
  [ "$team" = "$TEAM_ID" ] || fail "ElectronTeamID in Info.plist is '$team', expected $TEAM_ID"
  check_entitlements "$APP" \
    com.apple.security.app-sandbox \
    com.apple.security.network.client \
    com.apple.security.network.server \
    com.apple.security.files.user-selected.read-write
  check_entitlements "$APP/Contents/Frameworks/$PRODUCT Helper (Renderer).app" \
    com.apple.security.app-sandbox com.apple.security.inherit
  check_entitlements "$APP/Contents/Resources/frontmost" \
    com.apple.security.app-sandbox com.apple.security.inherit
}

upload=1
case "${1:-}" in
  --verify)
    [ $# -eq 2 ] || fail "usage: release-mas.sh --verify <path to .app>"
    verify_app "$2"
    exit 0
    ;;
  --no-upload) upload=0 ;;
  '') ;;
  *) fail "unknown option $1 (use --no-upload or --verify <app>)" ;;
esac

profile=${SCREENTIME_MAS_PROFILE:-build/embedded.provisionprofile}
[ -f "$profile" ] || fail "no provisioning profile at $profile.
Download the Mac App Store profile for tech.isolated.screentime from the Apple Developer site
(Profiles > Mac App Store Connect) and save it there, or set SCREENTIME_MAS_PROFILE to its path."
profile="$(cd "$(dirname "$profile")" && pwd)/$(basename "$profile")"
if [ $upload -eq 1 ]; then
  for v in ASC_KEY_ID ASC_ISSUER_ID ASC_PRIVATE_KEY_PATH; do
    [ -n "${!v:-}" ] || fail "$v is not set (App Store Connect API key for the upload; or use --no-upload)"
  done
  [ -f "$ASC_PRIVATE_KEY_PATH" ] || fail "ASC_PRIVATE_KEY_PATH: no file at $ASC_PRIVATE_KEY_PATH"
fi

export SCREENTIME_BUILD_NUMBER=${SCREENTIME_BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}
echo "building $PRODUCT for the Mac App Store, build $SCREENTIME_BUILD_NUMBER"
rm -rf dist/mas-universal
npm run dist:mas -- "-c.mas.provisioningProfile=$profile"

verify_app "dist/mas-universal/$PRODUCT.app"
codesign --verify --deep --strict "$APP" || fail "codesign --verify failed for $APP"
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$APP/Contents/Info.plist")
[ "$version" = "$SCREENTIME_BUILD_NUMBER" ] ||
  fail "CFBundleVersion is $version, expected $SCREENTIME_BUILD_NUMBER"

pkgs=(dist/mas-universal/*.pkg)
[ -f "${pkgs[0]}" ] && [ ${#pkgs[@]} -eq 1 ] || fail "expected one .pkg in dist/mas-universal"
pkg=${pkgs[0]}
pkgutil --check-signature "$pkg" || fail "$pkg is not signed"
echo "ok   $pkg"

if [ $upload -eq 0 ]; then
  echo "not uploading (--no-upload)"
  exit 0
fi

# altool looks for the key as AuthKey_<id>.p8 in API_PRIVATE_KEYS_DIR.
keys=$(mktemp -d)
trap 'rm -rf "$keys"' EXIT
cp "$ASC_PRIVATE_KEY_PATH" "$keys/AuthKey_$ASC_KEY_ID.p8"
API_PRIVATE_KEYS_DIR=$keys xcrun altool --upload-app -t macos -f "$pkg" \
  --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
echo "uploaded build $SCREENTIME_BUILD_NUMBER"
