#!/usr/bin/env bash
# 下载 vscode-icons（Iconify 分发，MIT）子集到 vendor/vscode-icons/
set -u
cd "$(dirname "$0")/.." || exit 1
mkdir -p vendor/vscode-icons

NAMES=(
  default-file default-folder default-folder-opened
  file-type-typescript file-type-js file-type-reactjs
  file-type-json file-type-markdown file-type-vue file-type-svelte
  file-type-html file-type-css file-type-scss file-type-less
  file-type-yaml file-type-toml file-type-xml
  file-type-python file-type-php file-type-java file-type-kotlin
  file-type-go file-type-rust file-type-ruby file-type-lua
  file-type-c file-type-cpp file-type-csharp file-type-swift
  file-type-sql file-type-shell file-type-powershell
  file-type-docker file-type-image file-type-pdf file-type-zip
  file-type-npm file-type-git file-type-text file-type-font
)

fail=0
for name in "${NAMES[@]}"; do
  out="vendor/vscode-icons/${name}.svg"
  if [ -s "$out" ]; then continue; fi
  code=$(timeout 30 curl -s -o "$out" -w "%{http_code}" "https://api.iconify.design/vscode-icons/${name}.svg")
  if [ "$code" != "200" ] || [ ! -s "$out" ]; then
    echo "FAIL $name http=$code"
    rm -f "$out"
    fail=$((fail + 1))
  fi
done
echo "downloaded: $(ls -1 vendor/vscode-icons/*.svg 2>/dev/null | wc -l) failed: $fail"
