#!/bin/sh
# Publish the current version of Sea Seeker to the Cadieux Creations launcher.
#   ./publish-update.sh "What changed in this version"
# Packs app/ into update/sea-seeker-<version>.zip (version from package.json)
# and writes update/latest.json. Commit and push afterwards; launchers pick
# it up within about 30 minutes, or right away with Check for updates.
set -e
cd "$(dirname "$0")"
ver=$(node -p "require('./package.json').version" 2>/dev/null || sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' package.json | head -1)
notes=$(printf '%s' "${1:-}" | sed 's/\\/\\\\/g; s/"/\\"/g')
name="sea-seeker-$ver.zip"
mkdir -p update
rm -f update/sea-seeker-*.zip
(cd app && zip -qrX "../update/$name" . -x '.*')
sum=$(sha256sum "update/$name" | cut -d' ' -f1)
build=$(echo "$ver" | awk -F. '{printf "%d%02d%02d", $1, $2, $3}')
cat > update/latest.json <<JSON
{
 "build": $build,
 "version": "$ver",
 "notes": "$notes",
 "web": { "file": "$name", "sha256": "$sum" }
}
JSON
echo "Wrote update/$name and update/latest.json for $ver."
echo "Now: git add -A && git commit -m \"Sea Seeker $ver\" && git push"
