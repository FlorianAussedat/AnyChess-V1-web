#!/bin/bash
# The Codex scripts extract lotD2 helpers with fixed line numbers.
# Those line numbers no longer cover the helpers after the D2 test gained imports.
# This replay keeps each script body and extracts the current helper prefix instead.
set -euo pipefail
script="$1"
out="$2"
body=$(awk 'f{print} /^cat <<'\''JS'\''/{f=1}' "$script" | awk 'BEGIN{skip=0} /^JS$/{exit} {print}')
{
  awk '/^describe\(/{exit} !/^afterEach/{print}' /agent/repos/AnyChess-V1-web/artifacts/mobile/lib/personalBackup/__tests__/lotD2PersonalBackup.test.ts \
    | sed "s|'../../|'./lib/|g;s|'../|'./lib/personalBackup/|g"
  printf '%s\n' "$body"
} | node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --input-type=module-typescript > "$out" 2>&1
