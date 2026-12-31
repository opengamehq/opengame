#!/bin/sh
# Builds examples/game.c, the SDL2 and WebGL proof game, into integrations/c/build/game.
# Run it through scripts/slot.sh (or heavy-slot): the first run also builds the SDL2 port.
set -eu
cd "$(dirname "$0")/../.."
node integrations/c/build.mjs
out=integrations/c/build/game
mkdir -p "$out"
emcc integrations/c/examples/game.c integrations/c/opengame.c -Iintegrations/c -O2 \
  --use-port=sdl2 -lidbfs.js --js-library integrations/c/opengame.js \
  -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web -sDYNAMIC_EXECUTION=0 \
  -sEXPORTED_FUNCTIONS='["_main","_og_alloc","_og_free","_og_dispatch"]' \
  --shell-file integrations/c/examples/game.html -o "$out/index.html"
cp packages/sdk/dist/opengame-global.js packages/sdk/dist/opengame-global.js.LEGAL.txt "$out/"
