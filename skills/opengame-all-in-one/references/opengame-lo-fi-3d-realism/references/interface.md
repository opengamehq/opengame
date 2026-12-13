# The weathered console interface

Build a strong dark shape behind light serif lettering. Place the cursor over open space on the ground or coat. Keep the nearest eye and the outline of the object in hand clear at every idle pose.

A side-mounted silhouette and a single condition dial can replace a rectangular status panel. Split the dial by function. A moving arc shows condition, bright digits show the reserve, a dark well keeps both readable against fog.

Make the bag feel hinged. Use a continuous recess with a raised edge, corner screws and an inset grid of packed objects. Paint each object at a slight angle, with a distinct outline, worn top edge, contact shadow and enough space for counts. Change all four corners on selection. A missing object keeps a dull silhouette and a useful hint.

Freeze the street and inventory timers as soon as the map opens. Keep the map north-up, draw the player facing independently and put hand markings over the printed plan only when discovered. Test a folded passage, the first locked gate and the map beside an open door.

Use one deliberate press sound and a short phosphor tail when a slot is selected. Align save time and chapter to fixed columns. After failure, preserve the view of the cause behind the dark field, select retry and wait for a fresh input.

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

Render the scene and transparent HUD through one curved 4:3 screen. Use the display RGB output of the low-resolution print pass. Keep a soft phosphor fringe around practical lights. The glass bends lines on both axes, feathers the corners into black, separates bright colours slightly and supplies a moving noise floor. Keep the scene lens rectilinear. Leave 5 percent clear at each corner and test the smallest labels. Avoid stacking a second scanline overlay.

Use one Three.js renderer with a 4:3 drawing buffer and an offscreen 2D HUD canvas. The default setup expects the helper print pass, which already outputs display RGB. For a normal Three.js scene pass {displayRGB:false} as the fourth argument.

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

A mail clerk carries the district's last battery. The lift and the nursery are on separate circuits. A crying child and a lift bell locate both loads in the dark. Move the battery and hear one room die behind you. A nearby pursuer learns from the sound. The stair route still works without power. The clerk you bring back can open a shutter on a later visit. Let the player spend a scarce resource to change the route or save it and risk the longer walk. Keep status on a physical instrument and let the map hold the written clues.

Map the beats in the **playable** build. Record when an unfamiliar player first acts, experiments, notices a consequence and makes a choice. A perfect-input clear time proves reachability alone. If a player can follow a marker from start to results without thinking, redesign the weakest decision. Never pad the clock with slower walking, repeated errands, additional health or forced waiting.

Review an uncaptioned ten-second clip. Can a viewer tell where to go from a silhouette, a glance, a light change or a sound? Keep optional help and the current task on pause. Remove standing instruction strips, duplicated objectives, trophy toasts and floating labels. Keep subtitles available for spoken lines. Check one missed cue with the sound muted and one without colour.
