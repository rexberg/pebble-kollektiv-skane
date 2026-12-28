#!/usr/bin/env bash
# Tag and publish a GitHub release for the version in package.json, with the matching
# CHANGELOG.md section as release notes and the built .pbw attached. The same .pbw and notes then
# go to the Rebble developer portal by hand.
#
# usage: tools/release.sh [--dry-run]
#   --dry-run  run every check and build, print the notes, but don't tag, push or publish.
#
# Before running: bump "version" in package.json, move the changes from [Unreleased] into a new
# "## [X.Y.Z] - YYYY-MM-DD" section in CHANGELOG.md, commit both and push main.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"

DRY=0
[ "${1:-}" = "--dry-run" ] && DRY=1

die() { echo "release: $*" >&2; exit 1; }

VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
PBW=build/pebble-kollektiv-skane.pbw
echo "release: $TAG"

# The tree must be exactly what is on origin/main, so the tag points at published code.
[ -z "$(git status --porcelain)" ] || die "working tree is not clean"
[ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || die "not on main"
git fetch -q origin main
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || die "main is not the same as origin/main (push or pull first)"
! git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || die "tag $TAG already exists (bump the version in package.json)"

# Release notes: the CHANGELOG section for this version, without its heading.
NOTES=$(awk -v v="$VERSION" '
  $0 ~ "^## \\[" v "\\]" { on = 1; next }
  on && /^## \[/ { exit }
  on { print }' CHANGELOG.md | sed -e '/./,$!d')
[ -n "$NOTES" ] || die "no \"## [$VERSION]\" section in CHANGELOG.md"

# Build from scratch and check it: tests, launch memory, and no API keys in the package.
pebble clean >/dev/null 2>&1 || true
pebble build >/dev/null 2>&1 || die "pebble build failed (run pebble build to see why)"
node --test tests/ >/dev/null 2>&1 || die "tests failed (node --test tests/)"
node tools/archive-budget.js || die "launch memory check failed; launch it in the emulator first"
LABEL=$(unzip -p "$PBW" appinfo.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).versionLabel))')
[ "$LABEL" = "$VERSION" ] || die "the .pbw says version $LABEL, package.json says $VERSION"
if [ -f .env ]; then
  for k in $(sed -n 's/^\(TRAFIKLAB_KEY\|GTFS_RT_KEY\)=//p' .env); do
    [ -n "$k" ] && unzip -p "$PBW" | grep -aqF "$k" && die "an API key from .env is inside the .pbw"
  done
fi
echo "release: build, tests and checks passed; $(sha256sum "$PBW" | cut -c1-16)…  $PBW"

echo "---- release notes ----"
echo "$NOTES"
echo "-----------------------"

if [ "$DRY" = 1 ]; then echo "release: dry run, nothing tagged or published"; exit 0; fi

git tag -a "$TAG" -m "Kollektiv Skåne $VERSION"
git push -q origin "$TAG"
gh release create "$TAG" "$PBW" --title "Kollektiv Skåne $VERSION" --notes "$NOTES"
echo "release: published $TAG. Upload $PBW to dev-portal.rebble.io with the notes above."
