#!/bin/sh
# Builds dist/bae-<version>-chrome.zip and -firefox.zip, and -safari.zip on a Mac with Xcode,
# each next to its unpacked folder of the same name.
# Each browser gets only the manifest keys it uses, so none of them warns about the others'.
set -eu
cd "$(dirname "$0")"
FILES="background.js bridge.js preset.js share.js add-preset.html add-preset.js tube.js harmonics.js cors.json ir.html ir.js page.js popup.html popup.js icons LICENSE PRIVACY.md README.md"
V=$(jq -r .version manifest.json) # in every name under dist, so a build says what it is
rm -rf dist && mkdir dist

pack() { # pack <browser> <jq filter applied to manifest.json>
  mkdir "dist/bae-$V-$1"
  cp -R $FILES "dist/bae-$V-$1/"
  jq "$2" manifest.json > "dist/bae-$V-$1/manifest.json"
  (cd "dist/bae-$V-$1" && zip -qrX "../bae-$V-$1.zip" .)
}
# Preset links: Chrome takes them from the website itself (externally_connectable), so it needs no
# access to bestaudioenhancer.com and updates without a permission prompt. Firefox has no
# externally_connectable and Safari's needs a team ID, so they keep share.js on that page.
NO_SHARE='.content_scripts |= map(select(.js != ["share.js"]))'
NO_PANEL='del(.side_panel) | .permissions -= ["sidePanel"]' # Chrome's side panel; the others have their own kinds
pack chrome  "del(.background.scripts, .browser_specific_settings) | $NO_SHARE"
pack firefox "del(.background.service_worker, .minimum_chrome_version, .externally_connectable) | $NO_PANEL"

# Ad hoc signed here. A release's app is signed again with ETA's key: .github/workflows/safari.yml. It isn't Apple's, so Safari
# still needs Allow Unsigned Extensions. ponytail: use Apple's identity once the developer account is ready
if xcrun --find safari-web-extension-converter >/dev/null 2>&1; then
  pack safari "$NO_PANEL | del(.externally_connectable) + {web_accessible_resources: [{resources: [\"page.js\"], matches: [\"http://*/*\", \"https://*/*\"]}]}"
  xcrun safari-web-extension-converter "dist/bae-$V-safari" --project-location dist/xcode \
    --app-name BAE --bundle-identifier com.etaaudio.BAE --macos-only --no-open --no-prompt --force
  # The App Store shows the app's version and requires a category; the converter sets 1.0 and none.
  sed -i '' -e "s/\"MARKETING_VERSION\": \"1.0\"/\"MARKETING_VERSION\": \"$V\"/" \
    -e 's/"INFOPLIST_KEY_NSPrincipalClass": "NSApplication",/& "INFOPLIST_KEY_LSApplicationCategoryType": "public.app-category.utilities",/' \
    dist/xcode/*/*.xcodeproj/project.*proj
  xcodebuild -quiet -project dist/xcode/BAE/BAE.xcodeproj -scheme BAE -configuration Release \
    -derivedDataPath dist/derived CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= \
    DEPLOYMENT_POSTPROCESSING=YES STRIP_STYLE=all build # stripped: else the app names folders on this Mac
  app=dist/derived/Build/Products/Release/BAE.app
  ! grep -rqaF "${PWD#/private}" "$app" || { echo "the Safari app names a folder on this Mac: not packaging it" >&2; exit 1; }
  codesign --verify --deep --strict "$app"
  codesign -d --entitlements - "$app/Contents/PlugIns/BAE Extension.appex" | grep -q app-sandbox
  rm "dist/bae-$V-safari.zip"
  ditto -c -k --keepParent "$app" "dist/bae-$V-safari.zip"
  # so Safari never picks up this build copy instead of the installed one
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -u "$app" 2>/dev/null || true
fi
ls -l dist/*.zip
