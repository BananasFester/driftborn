#!/usr/bin/env bash
# Puts Godot and its web export template into a folder, for the deploy workflow (Linux):
#
#   tools/godot/setup.sh ~/godot     then     GODOT=~/godot/godot node tools/godot/build.mjs
#
# The checksums are the ones published with the release (SHA512-SUMS.txt). The templates come as one 1.4 GB archive for
# every platform; only the web one is kept, so the folder is small enough to cache.
set -euo pipefail
version=4.8
dir=$1
[ -e "$dir/done-$version" ] && { echo "Godot $version is already there"; exit 0; }
rm -rf "$dir" && mkdir -p "$dir/editor_data/export_templates/$version.stable"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fetch() { # name, sha512
  curl -fsSL --retry 3 --max-time 300 -o "$tmp/$1" "https://github.com/godotengine/godot/releases/download/$version-stable/$1"
  echo "$2  $tmp/$1" | sha512sum --check --quiet
}
fetch "Godot_v$version-stable_linux.x86_64.zip" 3b56f9fe8f0ea24c9af9ed820d6f7897664aef4aa0fba5fa8cfc2ed6022782bba1a7a1ca69b940e680b0e942b3e154c651db1609c9eb9c96f31f2fad8352193b &
one=$!
fetch "Godot_v$version-stable_export_templates.tpz" 1a9f118018565249d83751c9278940b08c1c00bf5c02951a55741a122cefed497fe7178832ec3818b3887f7adab03b0e4f07b0526080325292d2a08679f7e307 &
two=$!
wait $one
wait $two
unzip -q "$tmp/Godot_v$version-stable_linux.x86_64.zip" -d "$tmp/editor"
mv "$tmp/editor/Godot_v$version-stable_linux.x86_64" "$dir/godot"
unzip -q -j "$tmp/Godot_v$version-stable_export_templates.tpz" templates/version.txt templates/web_nothreads_release.zip templates/web_nothreads_debug.zip -d "$dir/editor_data/export_templates/$version.stable"
touch "$dir/._sc_" # keeps Godot's settings and templates in this folder instead of the home directory
touch "$dir/done-$version"
du -sh "$dir"
