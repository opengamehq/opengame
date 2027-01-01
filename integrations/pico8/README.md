# OpenGame plate for PICO-8

A real PICO-8 custom HTML export plate with a small GPIO mailbox for scores.
The cart uses `poke`/`peek`; `opengame-pico8.js` calls the existing
`OpenGame.leaderboard(key).submit(score)`. It has no credentials or network
client. It does not claim `OpenGame.bridge.setHandler`, so the core
retains ownership of its normal pause, mute and session handling.

This is source implementation for validation. No PICO-8 export, runtime check,
browser test or build has been run for this package. No engine runtime or paid
editor is included.

## Install and export

1. Copy `opengame.html` into your **PICO-8 application data** directory as
   `plates/opengame.html`. This is the plate directory, not the cart directory.
2. Put `opengame.lua` beside your cart and add `#include opengame.lua` in its code.
   `example.p8` is a complete code-only source cart using this helper. Open it in
   your installed, licensed PICO-8 editor.
3. In the PICO-8 console, export with the plate:

   ```text
   export index.html -p opengame
   ```

   PICO-8 replaces `##js_file##` in the plate with the generated JavaScript
   filename. Use the normal JavaScript HTML export; this integration has not
   been tested with the optional Wasm export.
4. Copy `opengame-pico8.js`, your `opengame.json`, and the SDK's
   `opengame-global.js` with its `opengame-global.js.LEGAL.txt` notice next to the
   exported HTML and JavaScript. PICO-8 copies none of them automatically. The SDK
   file is `dist/opengame-global.js` in the approved SDK package, the one
   `@opengamehq/sdk/global` resolves to. Change the page title, heading
   and controls text to match your game. The example plate maps GPIO board index
   zero to `score`; update its `boards` array and the manifest together.
5. Serve the export over HTTP. The plate loads `./opengame-global.js` before the
   helper, so the export carries its own SDK and does not depend on OpenGame
   injecting `/_og/sdk.js`, which the live site does not do yet. Do not move the
   file under `/_og/`: uploads refuse that path, because OpenGame serves its own
   files there. Do not use a CDN or initialize a second client.

Package the HTML, generated cart JS, helper JS, SDK file and manifest together. The MIT
license covers these adapter sources, not PICO-8 or the generated runtime. Keep
your runtime's license requirements when distributing an export.

The [official PICO-8 manual](https://www.lexaloffle.com/dl/docs/pico-8_manual.html)
documents the `-p` plate option, the `##js_file##` substitution and the global
`pico8_gpio` array. This plate defines the GPIO array and `Module.canvas` before
loading the generated JS.

## Cart usage

```lua
#include opengame.lua

function _init()
  score=0
  og_init()
end

function _update()
  if og_paused() then return end
  if btnp(4) and score<32767 then score+=1 end
  if btnp(5) then og_submit(score,0) end
end

function _draw()
  cls()
  print("score: "..score,8,8,7)
  og_ready()
end
```

`og_submit` returns whether it **queued** a request, not whether the score was
accepted. It returns false if one is already waiting, the score is not an integer
in `0..32767`, or the board index is not an integer byte. Call it at the end of a
round or from a deliberate action; do not resubmit every frame. `og_pending()`
compares request and acknowledgment bytes. When false, `og_status()` returns the
last status from the table below. `og_available()` means SDK initialization has
finished, not that a particular board is available.

`og_ready()` marks the first playable draw. Repeated calls are harmless; the
host sends the shared SDK readiness signal once. It does not mark an export as
tested or change isolation. `og_init()` preserves mailbox sequence bytes so an
in-place cart restart does not erase an in-flight request.

## GPIO protocol v1

All offsets below are relative to GPIO base address `0x5f80`, with the same index
in the `pico8_gpio` JavaScript array. The remaining GPIO bytes are available to the
cart. Values are bytes. These are this package's protocol values, not copies of
platform limits.

| Offset | Writer | Meaning |
| --- | --- | --- |
| 0 | Cart | Protocol version, exactly 1 |
| 1 | Cart | Commit sequence, 1..255, wrapping 255 to 1; 0 is idle at startup |
| 2 | Cart | Operation, exactly 1 for submit score |
| 3 | Cart | Board index into the plate's `boards` array |
| 4 | Cart | Score low byte |
| 5 | Cart | Score high byte, 0..127 |
| 6 | Host | Acknowledged sequence |
| 7 | Host | Submission status |
| 8 | Cart | First playable frame has been drawn, 1 when ready |
| 9 | Host | Platform pause state, 1 when paused |
| 10 | Host | Platform mute state, 1 when muted |
| 11 | Host | SDK state: 0 initializing, 1 initialized, 2 unavailable/disposed |

Submission status: 0 idle, 1 pending, 2 accepted, 3 not taken by the SDK or the board, 4 malformed GPIO
request, 5 SDK/capability unavailable, 6 outcome unknown after teardown. The optional JavaScript `onResult` callback
gets the full Result for a page status label, including the SDK's error and reason.
The cart receives only the compact status code, not error text or score receipts.

Write operation, board and both score bytes **before** changing the sequence.
The host snapshots them and permits one asynchronous submission at a time. Leave
those bytes and the sequence unchanged until byte 6 matches byte 1. Read byte 7
only after that match. For the next request advance the sequence, including when
the score equals the previous score. This allows submitting zero and submitting
the same score twice without confusing either with an idle value.

The score is the unsigned integer `low + 256 * high`, constrained to `0..32767`
because PICO-8's signed fixed-point numbers do not represent larger positive
integers. Fractional and negative scores are not supported by this GPIO protocol.
Scale such scores explicitly in your game and label the board accordingly. The
SDK still validates the board and score against the manifest and platform policy.
The host does not retry a rejected request automatically.

## Pause, mute and lifetime

The helper subscribes to the core's `onPause` and `audio.onHostMute`, including
their current-state replay. The cart must cooperate: check `og_paused()` in game
updates and timers, and use `og_muted()` to stop/suppress music and sound effects.
Stopping updates alone does **not** silence already playing sounds. On mute,
call `music(-1)` and stop each active SFX channel; on unmute, restart only the
music your game intends to resume. The example cart is silent.

The adapter does not call undocumented emulator internals or claim that arbitrary
unmodified carts can be paused/muted through GPIO. Drawing can continue while
paused to show a pause state. The host polls using requestAnimationFrame, so
background tabs can delay acknowledgments; never impose a frame-count deadline
inside the cart.

The plate retains the returned adapter as `openGamePico8`. Before replacing the
cart or tearing down a custom page, call `openGamePico8.dispose()`. That stops the
poll and unsubscribes listeners. A non-cached pagehide also disposes it. An
already submitted score cannot be cancelled; its late result is ignored after
disposal. The shared SDK singleton remains alive. Only one adapter should own
these GPIO bytes in a document.
Reattaching to the same GPIO preserves completed acknowledgments, so the previous
score is not submitted again. Disposing during a submission records status 6 and
acknowledges that sequence locally: the remote score may already have been written.
An unacknowledged old request on reattachment also gets status 6. Decide in the game
whether to issue a new sequence; the adapter never retries an uncertain write.

## Scope and validation still needed

- Only score submission crosses GPIO. No leaderboard reads, player profile
  strings, analytics properties, sign-in or link requests do.
- This protocol does not provide trust or anti-cheat. Scores are the game's claim.
- Assets and generated JS stay on the game's origin. The adapter only calls the
  shared SDK and does not change CSP, iframe boundaries or the runtime contract.
- Export the cart with a real PICO-8 editor and check the generated filename
  substitution, first-frame signal, zero/repeated/max scores, sequence wrap,
  rejection, pause/mute cooperation and page/cart teardown. These checks remain
  unrun. The source plate's accessible labels and native focus button do not
  establish accessibility of the canvas game or the generated runtime.
