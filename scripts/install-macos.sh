#!/bin/bash
# Build, sign with an Apple Development certificate and install to /Applications.
# A signed extension stays in Safari across restarts; an unsigned one does not.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="RightClickRestore"
BUILT_APP="$ROOT_DIR/build/$APP_NAME.app"
DEST="${INSTALL_DIR:-/Applications}/$APP_NAME.app"
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister

# The team ID is the certificate's OU, not the code in parentheses in its name.
TEAM=""
while read -r hash name; do
  [[ -n "$hash" ]] || continue
  team="$(security find-certificate -a -c "$name" -Z -p |
    awk -v h="$hash" '/^SHA-1 hash:/ {keep = ($3 == h)} keep && /BEGIN CERT/ {p = 1} p {print} /END CERT/ {p = 0}' |
    openssl x509 -noout -subject -nameopt multiline |
    sed -n 's/^ *organizationalUnitName *= *//p')" || continue
  if [[ -n "$team" && (-z "${DEVELOPMENT_TEAM:-}" || "$team" == "$DEVELOPMENT_TEAM") ]]; then
    TEAM="$team"
    echo "🔑 Signing with $name (team $TEAM)"
    break
  fi
done <<<"$(security find-identity -v -p codesigning |
  sed -n 's/^ *[0-9]*) \([0-9A-F]\{40\}\) "\(Apple Development: .*\)"$/\1 \2/p')"

if [[ -z "$TEAM" ]]; then
  # A certificate without a trusted chain is listed, but left out of `-v`.
  if ! security find-identity -v -p codesigning | grep -q '"Apple Development: ' &&
    security find-identity -p codesigning | grep '"Apple Development: ' |
      grep -qvE 'CERT_EXPIRED|CERT_REVOKED'; then
    cat >&2 <<EOF
Your "Apple Development" certificate exists, but macOS does not treat it as valid (usually CSSMERR_TP_NOT_TRUSTED).
Usually the Apple WWDR G3 intermediate certificate is missing. Do not create a new certificate. Instead:
  1. Download https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer
  2. Add it to your keychain: security add-certificates ~/Downloads/AppleWWDRCAG3.cer
  3. Run this again: bash scripts/install-macos.sh
EOF
    exit 1
  fi
  cat >&2 <<EOF
No usable "Apple Development" signing identity${DEVELOPMENT_TEAM:+ for team $DEVELOPMENT_TEAM} found.
One-time setup (a free Apple Account is enough):
  1. Open Xcode > Settings > Accounts and add your Apple Account.
  2. Select it, click "Manage Certificates…", click "+" and choose "Apple Development".
  3. Run this again: bash scripts/install-macos.sh
EOF
  exit 1
fi

REGISTER_BUILD_APP=0 DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_IDENTITY="Apple Development" \
  bash "$ROOT_DIR/build.sh"

bundle_id() { plutil -extract CFBundleIdentifier raw "$1/Contents/Info.plist"; }
if [[ -e "$DEST" && "$(bundle_id "$DEST")" != "$(bundle_id "$BUILT_APP")" ]]; then
  echo "$DEST is a different app; not replacing it." >&2
  exit 1
fi

# Copy next to the destination first so a failed copy leaves the old install alone.
rm -rf "$DEST.new"
ditto "$BUILT_APP" "$DEST.new"
codesign --verify --deep --strict "$DEST.new"
rm -rf "$DEST"
mv "$DEST.new" "$DEST"

# Leave the installed copy as Safari's only registration.
pluginkit -r "$BUILT_APP/Contents/PlugIns/$APP_NAME Extension.appex" || true
"$LSREGISTER" -u "$BUILT_APP" || true
rm -rf "$BUILT_APP"
"$LSREGISTER" -f "$DEST"
open "$DEST"

echo "✅ Installed: $DEST"
if [[ -f "$DEST/Contents/embedded.provisionprofile" ]]; then
  echo "⚠️ This build embeds a provisioning profile, which expires (7 days on a free account). Run this script again when it does."
fi
echo "First time only: Safari > Settings > Extensions, enable $APP_NAME and allow website access."
