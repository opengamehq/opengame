# The illustrated console interface

Stage the logo against sky and clouds with the character and one clear landmark still visible. Give the title a tapered outside shape, a dark outer keyline, a very thin cream rim and a warm inner gradient. Let wind move the scene below it, while the baseline holds still.

Paint the inventory on a single folded surface. Mix a warm paper ground, hand-cut edge, shaded item wells and four animated cursor corners. Draw front, side or three-quarter views according to which makes the object easiest to name. The icon should match what the player picked up.

A gear page needs three states. Unknown items show a clue. Available items explain how to use them. Passive upgrades state exactly what changed. Allow side-to-side and row navigation, and restore focus to the same button when the page closes.

Tie an action verb to its coloured button and small prop drawing. Show the real binding, including remaps. Count health with an expressive repeating shape. Keep an active map in a separate corner, give land and water different values and show the facing triangle above both.

Resolve the chapter on a musical beat. Count the reward once, mark the new route, name the unlocked item and explain it at first use. Keep the next action available through the flourish. Verify the prompt stays legible over white spray and dark water.

## Rehearse a complete trip

Take a reference from the target year and a second game from that hardware.
Use a title, a busy play frame, a selection page and a result. Size them to
the same active picture. Sketch over each with three values to find the
large shapes. Compare the camera height, letter height, cursor and safe
edges. Use original art, names, text and recorded sounds in the game.

The [drawing helpers](../helpers/interface.mjs) use a Canvas 2D context.
The same primitives work in a sprite batch. Set the transform once for a
960 by 720 logical frame. Draw the chapter mark behind the label and draw
the gauge next to a real adjustable value.

```js
import {ratchet, chapterMark} from './helpers/interface.mjs'
function transition(ctx, chapter, elapsedSeconds) {
  chapterMark(ctx, 480, 360, chapter, elapsedSeconds)
}
function audioPage(ctx, level) {
  ratchet(ctx, 640, 240, level, 10)
}
```

Record power-on through title, new game, pause, options, resume, failure,
retry, clear and return. Test each state with a held direction, a single
confirm, a second input device and the smallest supported viewport.
If a label collides or an input carries over, fix the common layout or
event handling and rerun the whole trip.

## Curved glass

Render the scene and transparent HUD through one curved 4:3 screen. Keep broad areas of flat colour clean. Look for the curvature along the horizon, map and sail silhouette. The glass bends lines on both axes, feathers the corners into black, separates bright colours slightly and supplies a moving noise floor. Keep the scene lens rectilinear. Leave 5 percent clear at each corner and test the smallest labels. Avoid stacking a second scanline overlay.

Use one Three.js renderer with a 4:3 drawing buffer and an offscreen 2D HUD canvas. The default setup expects an ordinary linear Three.js scene.

```js
import {createCRT, tubeUV} from './helpers/tube.mjs'
const glass = createCRT(THREE, renderer, hud.canvas)
function draw(seconds, startAge) {
  glass.begin()
  drawWorld()
  drawHudAndMenus()
  glass.present(seconds, Math.max(0, 1 - startAge / 0.46) ** 2)
}
function pointer(event) {
  const r = renderer.domElement.getBoundingClientRect()
  const [u, v] = tubeUV((event.clientX-r.left)/r.width, (event.clientY-r.top)/r.height)
  return [960*u, 720*v]
}
```

On the first input, time a relay sound to a horizontal spot expanding into a field. Let the vertical hold settle as the original mascot looks toward a source of light. Match the blink, reveal and exit to distinct sounds. Let confirm skip from any beat and fade active sounds together. Keep the grain stable enough to see expressions and avoid repeated flashes. In other engines port the coordinate calculation to a final colour pass and the identical mapping to touch and mouse events. Inspect a grid, a dark doorway, a moving face, a caption and a bright card. Test taps near every edge. Call `glass.dispose()` when leaving the game.

## A playable chapter

Before expanding a campaign, play the first chapter as a first-time visitor. Give each area a visible desire, an obstacle that can be understood from the scene, a decision with consequences and a surprise after success. Keep a personal stake alive through the quieter stretches. Revisit a familiar place in a changed state. Test at least two routes or strategies and one recoverable mistake. Preserve earned choices and a nearby restart point.

On a headland, let the player see a ferry stranded below a dry canal. Put a small windmill above it and a hidden spillway along the coast. Discover the water control on foot, then turn the sail learned at sea against its paddles. An alternate path over the ridge uses a well-timed glide. Bring the ferry back as transport on a later visit and let a rescued resident teach a new move. Reuse the move on an optional horizon landmark. Keep a few hearts and an instrument silhouette visible. Follow a companion's gaze or a trail of moving gulls before resorting to a label.

Map the beats in the **playable** build. Record when an unfamiliar player first acts, experiments, notices a consequence and makes a choice. A perfect-input clear time proves reachability alone. If a player can follow a marker from start to results without thinking, redesign the weakest decision. Never pad the clock with slower walking, repeated errands, additional health or forced waiting.

Review an uncaptioned ten-second clip. Can a viewer tell where to go from a silhouette, a glance, a light change or a sound? Keep optional help and the current task on pause. Remove standing instruction strips, duplicated objectives, trophy toasts and floating labels. Keep subtitles available for spoken lines. Check one missed cue with the sound muted and one without colour.
