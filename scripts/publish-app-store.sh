#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

: "${ASC_KEY_ID:?App Store Connect key ID}"
: "${ASC_ISSUER_ID:?App Store Connect issuer ID}"
: "${APPLE_TEAM_ID:?Apple Developer team ID}"
KEY_PATH="${ASC_KEY_PATH:-$HOME/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8}"
test -s "$KEY_PATH"

VERSION="${VERSION:-$(sed -nE 's/^ *MARKETING_VERSION: "?([0-9.]+)"?/\1/p' project.yml | head -1)}"
BUILD="${BUILD:-$(date -u +%y%m%d%H%M)}"
AUTH=(
  -allowProvisioningUpdates
  -authenticationKeyPath "$KEY_PATH"
  -authenticationKeyID "$ASC_KEY_ID"
  -authenticationKeyIssuerID "$ASC_ISSUER_ID"
)

xcodegen generate --quiet
rm -rf build/MBMusicTools.xcarchive build/export
mkdir -p build
xcodebuild archive -quiet \
  -project MBMusicTools.xcodeproj \
  -scheme MBMusicTools \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath build/MBMusicTools.xcarchive \
  "${AUTH[@]}" \
  COMPILER_INDEX_STORE_ENABLE=NO \
  CODE_SIGN_STYLE=Automatic \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" \
  MARKETING_VERSION="$VERSION" \
  CURRENT_PROJECT_VERSION="$BUILD"

cat > build/ExportOptions.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>${APPLE_TEAM_ID}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST

xcodebuild -exportArchive \
  -archivePath build/MBMusicTools.xcarchive \
  -exportOptionsPlist build/ExportOptions.plist \
  -exportPath build/export \
  "${AUTH[@]}"

echo "Uploaded MB Music Tools $VERSION ($BUILD) to App Store Connect"
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "version=$VERSION" >> "$GITHUB_OUTPUT"
  echo "build=$BUILD" >> "$GITHUB_OUTPUT"
fi
