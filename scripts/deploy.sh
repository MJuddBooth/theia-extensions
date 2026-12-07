#!/usr/bin/env bash
set -euo pipefail

if [ $# -ne 1 ]; then
    echo "usage: $0 <plugin-folder>" >&2
    exit 1
fi

cd "$1"
npm run build

publisher=$(node -p "require('./package.json').publisher")
name=$(node -p "require('./package.json').name")
version=$(node -p "require('./package.json').version")

TARGET="$HOME/.theia-ide/deployedPlugins/$publisher.$name-$version"
rm -rf "$TARGET"
mkdir -p "$TARGET"
cp -R package.json out "$TARGET/"

echo "Deployed to $TARGET"
echo "Restart Theia to load $publisher.$name"
