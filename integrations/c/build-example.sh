#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
node integrations/c/build.mjs
# Run this script through scripts/slot.sh; output is local build state.
mkdir -p integrations/c/build
emcc integrations/c/examples/main.c integrations/c/opengame.c -Iintegrations/c \
  --js-library integrations/c/opengame.js -sALLOW_MEMORY_GROWTH=1 -sEXIT_RUNTIME=0 \
  -sEXPORTED_FUNCTIONS='["_main","_og_alloc","_og_free","_og_dispatch"]' \
  --shell-file integrations/c/examples/shell.html -o integrations/c/build/index.html
# The shell loads the SDK from beside the game, so the build carries its own copy rather
# than depending on the platform injecting /_og/sdk.js, which the live site does not do.
cp packages/sdk/dist/opengame-global.js packages/sdk/dist/opengame-global.js.LEGAL.txt integrations/c/build/
