#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ -n $(git status --porcelain --untracked-files=no) ]]; then
    echo "Commit tracked changes before building the RPM." >&2
    exit 1
fi
root=$PWD
version=$(node -p 'require("./package.json").version')
name="lampanel-$version"
topdir="${RPM_TOPDIR:-$root/dist/rpmbuild-mos12}"
mkdir -p "$topdir"/{BUILD,BUILDROOT,RPMS,SOURCES,SPECS,SRPMS}
topdir=$(cd "$topdir" && pwd)

npm ci
npm test
npm run build

staging=$(mktemp -d)
trap 'rm -rf -- "$staging"' EXIT
mkdir -p "$staging/$name/dist"
git archive HEAD | tar -xf - -C "$staging/$name"
cp dist/index.html "$staging/$name/dist/index.html"
tar -czf "$topdir/SOURCES/$name-mos12.tar.gz" -C "$staging" "$name"

rpmbuild -ba --define "_topdir $topdir" --define "lampanel_version $version" packaging/lampanel.spec
