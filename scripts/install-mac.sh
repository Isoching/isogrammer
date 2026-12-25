#!/bin/sh
set -eu

if [ "$(uname -s)" != Darwin ]; then
  printf '%s\n' 'Run this installer on the Mac where Microsoft Word is installed.' >&2
  exit 1
fi

cd "$(dirname "$0")/.."
if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 24 ? 1 : 0)'; then
  printf '%s\n' 'Install Node.js 24 or later, then run this installer again.' >&2
  exit 1
fi

npm ci
npm run certs
word_folder="$HOME/Library/Containers/com.microsoft.Word/Data/Documents/wef"
mkdir -p "$word_folder"
cp manifest.xml "$word_folder/Isogrammer.xml"
printf '\n%s\n' 'Isogrammer was added to the Word add-in catalog.' 'Run npm start in this folder, then restart Word and open Home > Add-ins > Isogrammer.'
