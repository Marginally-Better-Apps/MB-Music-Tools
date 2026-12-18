#!/usr/bin/env bash
set -euo pipefail

: "${GALA_BUILD_DIR:?Gala Engine sets this}"
: "${GALA_ARTIFACT_DIR:?Gala Engine sets this}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

ARCHIVE="$GALA_BUILD_DIR/MBMusicTools.xcarchive"
rm -rf "$ARCHIVE"
xcodegen generate --quiet
xcodebuild archive -quiet \
  -project MBMusicTools.xcodeproj \
  -scheme MBMusicTools \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$ARCHIVE" \
  -derivedDataPath "$GALA_BUILD_DIR/DerivedData" \
  -clonedSourcePackagesDirPath "$GALA_BUILD_DIR/SourcePackages" \
  -jobs "${GALA_JOBS:-4}" \
  COMPILER_INDEX_STORE_ENABLE=NO \
  CURRENT_PROJECT_VERSION="$(date -u +%y%m%d%H%M)" \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  DEVELOPMENT_TEAM=""

IPA="$GALA_ARTIFACT_DIR/MB-Music-Tools-unsigned.ipa"
scripts/package-ipa.sh "$ARCHIVE" "$IPA"
python3 scripts/check-built-app.py "$IPA"
shasum -a 256 "$IPA"
