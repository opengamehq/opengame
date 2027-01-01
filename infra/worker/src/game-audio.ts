import limits from "../../../packages/shared/limits.json";
import { injectBeforeFirstElement } from "./html-inject";

/**
 * The speaker control belongs to the host, even when a game never implemented the
 * platform message. Install before game scripts, inside the isolated game origin.
 * This is playback plumbing, not a security boundary against a deliberately hostile
 * game. No token, cookie or parent document is exposed to the game here.
 *
 * Since 27 Sep 2026 it also answers Studio's Send screenshot (`apps/web/src/lib/play/
 * capture.ts` is the page's half). Same receiver rather than a second script, because
 * the parent allowlist, the source check and the install-before-the-game ordering are
 * the parts that have to be right, and two copies of them is how one drifts.
 *
 * Since 5 Nov 2026 it is also the player shell for engines that know nothing of
 * OpenGame, Emscripten builds above all: it resumes audio an engine started before the
 * first gesture, and hands a direct requestFullscreen to a page that has offered to take
 * it. Pointer lock and gamepads need nothing here: the frame's sandbox grants
 * allow-pointer-lock and its allow attribute grants gamepad (stage-frame.tsx), so the
 * browser's own calls work as they are.
 *
 * The version is part of every versioned document's ETag, so a change to this script
 * reaches browsers holding the old document instead of waiting out their cache.
 */
export const GAME_AUDIO_VERSION = "audio-53-departures";

/** Only the numbers the receiver needs, so the page's half and this one read one block. */
/** The recording block the receiver reads (`limits.play.recording`), less the page's own numbers. */
const RECORDING = (({ edge, shortEdge, compactEdge, compactShortEdge, fpsMax, bitsPerSecond, compactBitsPerSecond, audioBitsPerSecond, keyframeSeconds, flushMs,
  fpsMin, softwareFpsMax, captureBudgetMs, behindShareMax, lowerAfterLooks, raiseAfterLooks, stopAfterLooks, layerScanMs, domMinIntervalMs, domCostFactor, domSliceMs, domSliceIdleMs, domDeadlineMs, domStallMaxMs, domStallsMax, domStepMaxMs, domStepSlowMs, domBackoffMs, domRefreshMs, heldCheapMs, heldCheckMs, shedFpsMin, queueMs, streamWhenBehind, streamDryLooks, streamShareMin, streamDrainMs, settleMs, stuckAfterLooks, raiseSizeAfterLooks, raiseAfterLooksMax, encoderSizeStep, hardwareFloorEdge, hardwareFloorFpsMin, wideFill, gameBehindShare, gameGainMin, gameJudgeLooks, gameNoiseFactor, drainTimeoutMs, reshapeMs, reshapeDomMs, partsMax, partsElements, partCostFactor, partRefreshMs, partHeatMs,
  hevcEdge, hevcShortEdge, hevcScreenPx, hevcBitsPerSecond, hevcCompactBitsPerSecond }) =>
  ({ edge, shortEdge, compactEdge, compactShortEdge, fpsMax, bitsPerSecond, compactBitsPerSecond, audioBitsPerSecond, keyframeSeconds, flushMs,
    fpsMin, softwareFpsMax, captureBudgetMs, behindShareMax, lowerAfterLooks, raiseAfterLooks, stopAfterLooks, layerScanMs, domMinIntervalMs, domCostFactor, domSliceMs, domSliceIdleMs, domDeadlineMs, domStallMaxMs, domStallsMax, domStepMaxMs, domStepSlowMs, domBackoffMs, domRefreshMs, heldCheapMs, heldCheckMs, shedFpsMin, queueMs, streamWhenBehind, streamDryLooks, streamShareMin, streamDrainMs, settleMs, stuckAfterLooks, raiseSizeAfterLooks, raiseAfterLooksMax, encoderSizeStep, hardwareFloorEdge, hardwareFloorFpsMin, wideFill, gameBehindShare, gameGainMin, gameJudgeLooks, gameNoiseFactor, drainTimeoutMs, reshapeMs, reshapeDomMs, partsMax, partsElements, partCostFactor, partRefreshMs, partHeatMs,
    hevcEdge, hevcShortEdge, hevcScreenPx, hevcBitsPerSecond, hevcCompactBitsPerSecond }))(limits.play.recording);

/** The frame-rate sample (`limits.analytics.frameRate`), less the page's own cap. */
const FRAME_RATE = (({ windowMs, intervalMs, framesMin, fpsMax, pixelRatioMax, megapixelsMax, coresMax }) =>
  ({ windowMs, intervalMs, framesMin, fpsMax, pixelRatioMax, megapixelsMax, coresMax }))(limits.analytics.frameRate);

const SCREENSHOT = (({ edgePx, jpegQualities, bytesMax, timeoutMs, intervalMs, domBudgetMs, domElementsMax, domBytesMax, domFetchesAtOnce, domSourceBytesMax }) =>
  ({ edgePx, jpegQualities, bytesMax, timeoutMs, intervalMs, domBudgetMs, domElementsMax, domBytesMax, domFetchesAtOnce, domSourceBytesMax }))(limits.studio.preview.screenshot);

export const GAME_AUDIO_RUNTIME = String.raw`(() => {
  // The parent as it is before any game script runs, captured first: a report can go out the
  // moment the parent is named below, and a game's own top-level 'var parent' would replace
  // the name for every script after it.
  const host = parent;
  const allowed = __OG_AUDIO_PARENTS__;
  const trusted = (origin) => allowed.some((value) => {
    if (origin === value) return true;
    if (!value.endsWith(':*')) return false;
    try { const url = new URL(origin); return url.origin === origin && url.protocol + '//' + url.hostname === value.slice(0, -2); } catch { return false; }
  });
  // WHETHER THIS DOCUMENT IS A PAGE THE GAME FRAMED ITSELF (8 Dec 2026), read here, before any
  // game script, from the parent as captured: a parent on this origin answers its location, a
  // parent on any other origin throws, and the top level is its own parent. A game's own page
  // can replace neither 'parent' (captured above) nor 'location' (which no script can replace).
  // FRAMES OF THE GAME'S OWN, below, is what it changes.
  let ownOrigin = null;
  try { if (typeof location.origin === 'string' && location.origin !== 'null') ownOrigin = location.origin; } catch { /* No location: a stand-in realm. */ }
  // LEGACY BUNDLED SDK SHIM ON OPENGAMESANDBOX.COM (18 Dec 2026):
  // Games that bundled @opengamehq/sdk <= 0.5.1 hardcode 'https://api.opengame.gg' and
  // derive the allowed game domain suffix from new URL('https://api.opengame.gg').hostname.
  // On *.opengamesandbox.com, rewrite that exact origin to 'https://api.opengamesandbox.com'
  // in URL and fetch before any game script runs so already-published games keep working
  // without requiring creators to upgrade and rebuild.
  // MEDIA, TOO (19 Dec 2026): the OG Radio players bundled into OG Shotties, OG Snipes, OG
  // Warfare and OG Skate set audio.src to songs on 'https://media.opengame.gg', and Xfinity's
  // filter answers that handshake as it answers every *.opengame.gg one, so on the new domain
  // the games ran with a silent radio. The same exact-origin rewrite now covers the media host,
  // and reaches the src property of audio, video, source and img elements and new Audio(url),
  // because a song is not fetched with fetch(). The getter gives back the address the game set,
  // so a game that compares audio.src with its own track address before setting it again (OG
  // Skate does, to resume rather than restart) still sees its own string. An src written by
  // setAttribute or in the HTML itself is not rewritten: none of the games that needed this
  // does either.
  // BEGIN_SANDBOX_LEGACY_SDK_SHIM
  try {
    const pageHost = typeof location !== 'undefined' && typeof location.hostname === 'string' ? location.hostname : '';
    if (/(^|\.)opengamesandbox\.com$/.test(pageHost)) {
      const MOVED = [
        ['https://api.opengame.gg', 'https://api.opengamesandbox.com'],
        ['https://media.opengame.gg', 'https://media.opengamesandbox.com'],
      ];
      const rewriteApi = (value) => {
        if (typeof value !== 'string') return value;
        for (const [from, to] of MOVED) {
          if (value === from) return to;
          const next = value.startsWith(from) ? value.charAt(from.length) : '';
          if (next === '/' || next === '?' || next === '#') return to + value.slice(from.length);
        }
        return value;
      };
      const NativeURL = globalThis.URL;
      if (typeof NativeURL === 'function') {
        function OpenGameURL(url, base) {
          const nextUrl = typeof url === 'string' ? rewriteApi(url) : url;
          if (arguments.length < 2 || base === undefined) return new NativeURL(nextUrl);
          return new NativeURL(nextUrl, typeof base === 'string' ? rewriteApi(base) : base);
        }
        OpenGameURL.prototype = NativeURL.prototype;
        Object.setPrototypeOf(OpenGameURL, NativeURL);
        globalThis.URL = OpenGameURL;
      }
      const nativeFetch = globalThis.fetch;
      if (typeof nativeFetch === 'function') {
        globalThis.fetch = function fetch(input, init) {
          if (typeof input === 'string') {
            const rewritten = rewriteApi(input);
            if (rewritten !== input) return nativeFetch.call(this, rewritten, init);
          } else if (typeof NativeURL === 'function' && input instanceof NativeURL) {
            const rewritten = rewriteApi(input.href);
            if (rewritten !== input.href) return nativeFetch.call(this, rewritten, init);
          } else if (typeof Request === 'function' && input instanceof Request) {
            const rewritten = rewriteApi(input.url);
            if (rewritten !== input.url) return nativeFetch.call(this, new Request(rewritten, input), init);
          }
          return nativeFetch.apply(this, arguments);
        };
      }
      const givenSrc = new WeakMap();
      const moveSrc = (Element) => {
        const proto = typeof Element === 'function' ? Element.prototype : null;
        const native = proto ? Object.getOwnPropertyDescriptor(proto, 'src') : undefined;
        if (!native || typeof native.get !== 'function' || typeof native.set !== 'function') return;
        Object.defineProperty(proto, 'src', {
          configurable: true,
          enumerable: native.enumerable,
          get() {
            const now = native.get.call(this);
            const given = givenSrc.get(this);
            return given !== undefined && now === rewriteApi(given) ? given : now;
          },
          set(value) {
            const moved = rewriteApi(value);
            if (moved !== value) givenSrc.set(this, value); else givenSrc.delete(this);
            native.set.call(this, moved);
          },
        });
      };
      moveSrc(globalThis.HTMLMediaElement);
      moveSrc(globalThis.HTMLSourceElement);
      moveSrc(globalThis.HTMLImageElement);
      // new Audio(url) sets the attribute inside the browser, past any setter, so the
      // constructor hands its url to the src property above instead. new Audio() and new
      // Audio(url) both set preload to auto natively, so nothing else differs. A Proxy and
      // not a function declaration: a declaration here would hoist an 'Audio' binding over
      // the whole runtime, and the receiver's own wrap of Audio further down would read it
      // as undefined on every page this branch skips. newTarget is passed on for the reason
      // that wrap gives: a subclass's super() has to get the subclass's prototype. Known and
      // left: on this domain Audio's source reads "function () { [native code] }" without its
      // name, since the receiver's table maps its wrap to this Proxy, not to the native.
      const NativeAudio = globalThis.Audio;
      if (typeof NativeAudio === 'function') {
        globalThis.Audio = new Proxy(NativeAudio, {
          construct(target, args, newTarget) {
            const audio = Reflect.construct(target, [], newTarget);
            if (args.length && args[0] !== undefined) audio.src = args[0];
            return audio;
          }
        });
      }
    }
  } catch { /* No global URL/fetch override in this realm. */ }
  // END_SANDBOX_LEGACY_SDK_SHIM
  let ownParent = false;
  try { ownParent = ownOrigin !== null && host !== globalThis && host.location.origin === ownOrigin; } catch { /* OpenGame's page, or no parent at all. */ }
  // The key the runtime in a game's page keeps its state under for the pages it frames, the
  // same symbol in every realm of the browser. Read once, here, by a framed page's runtime,
  // before that page's first script runs.
  const OWN_FRAMES = Symbol.for('opengame.host.own-frames');
  const fromParent = (() => {
    if (!ownParent) return null;
    try {
      const read = host[OWN_FRAMES];
      const said = typeof read === 'function' ? read() : null;
      if (!said || typeof said.muted !== 'boolean' || typeof said.level !== 'number' || !(said.level >= 0 && said.level <= 1)) return null;
      return { muted: said.muted, level: said.level, played: said.played === true, fullscreen: said.fullscreen === true, active: said.active === true };
    } catch { return null; }
  })();
  // The parent cover waits for parsing, not every image or audio download. This
  // signal changes presentation only; it never means gameplay or a counted play.
  let documentParent = null;
  // WHO THE PARENT IS, FROM THE FIRST BYTE, where the browser says. Every report below waited
  // for the page's once-a-second probe to name the parent, so a first paint was told to the
  // page up to a second after it happened, and the page's cover sat that long over a drawn
  // game (5 Nov 2026). Chromium and WebKit name the parent's origin first in
  // location.ancestorOrigins; it is read here, before any game script can replace it, and
  // used only when it is an allowed parent. Firefox has no such list and keeps the probe. A
  // post addressed to the wrong origin is dropped by the browser, so this can only make a
  // report earlier, never send one anywhere new.
  try {
    const named = location.ancestorOrigins ? location.ancestorOrigins[0] : null;
    if (named && trusted(named)) documentParent = named;
  } catch { /* No list: the probe names the parent. */ }
  // THE FIRST THING THAT BROKE, told to the page once. When a game never gets as far as ready(),
  // this is what its creator needs to hear, and what tells an update that broke the game from a
  // player who left early. An uncaught error, a rejection nobody handled, or a script that could
  // not be fetched; an image or a sound that failed is not the game failing. A refused autoplay, an
  // aborted request and the browser's ResizeObserver notice happen in games that run perfectly well.
  // The page reads it only until the game says it is ready, and trusts it for nothing but words.
  let fault = null;
  const reportFault = () => {
    if (!fault || !documentParent) return;
    const message = fault;
    fault = '';
    host.postMessage({ og: 1, type: 'load-error', message }, documentParent);
  };
  const noteFault = (text) => { if (fault === null && typeof text === 'string' && text) { fault = text.slice(0, 400); reportFault(); } };
  const faultText = (thrown, otherwise) => {
    try {
      if (thrown && typeof thrown === 'object' && typeof thrown.message === 'string') return (typeof thrown.name === 'string' && thrown.name ? thrown.name : 'Error') + ': ' + thrown.message;
      return typeof thrown === 'string' ? thrown : otherwise;
    } catch { return otherwise; }
  };
  addEventListener('error', (event) => {
    if (!event.isTrusted) return;
    const at = event.target;
    if (at && at !== globalThis) { if (at.tagName === 'SCRIPT' && typeof at.src === 'string') noteFault('Could not load ' + (at.src || 'a script')); return; }
    if (typeof event.message === 'string' && event.message.startsWith('ResizeObserver loop')) return;
    noteFault(faultText(event.error, event.message));
  }, true);
  addEventListener('unhandledrejection', (event) => {
    if (!event.isTrusted) return;
    let name = '';
    try { name = event.reason ? event.reason.name : ''; } catch { /* A getter that throws: kept without it. */ }
    if (name !== 'AbortError' && name !== 'NotAllowedError') noteFault(faultText(event.reason, 'A promise was rejected with no reason'));
  });
  let lastInput = -Infinity;
  let inputSuspended = false;
  const reportInput = () => {
    if (!documentParent || inputSuspended || document.visibilityState === 'hidden' || performance.now() - lastInput < __OG_INPUT_INTERVAL__) return;
    lastInput = performance.now();
    host.postMessage({ og: 1, type: 'input' }, documentParent);
  };
  // THE WINDOW THIS DOCUMENT WAS GIVEN, told to the page on a touch screen. A browser can hand a
  // frame on another site a size that is not the one the page drew it at: Chrome's phone
  // emulator gives some a window divided by the screen's pixel ratio, so a game drew itself into
  // the top left quarter of the phone and believed that was all of it. Nothing in here can see
  // that, or mend it. The page can do both, by comparing (its frame-fit.ts).
  let viewTold = '';
  let viewTimer = 0;
  const reportView = () => {
    viewTimer = 0;
    if (!documentParent || !(innerWidth >= 1 && innerHeight >= 1)) return;
    const now = innerWidth + 'x' + innerHeight;
    if (now === viewTold) return;
    viewTold = now;
    host.postMessage({ og: 1, type: 'view', width: innerWidth, height: innerHeight }, documentParent);
  };
  const touchScreen = typeof navigator === 'object' && navigator.maxTouchPoints > 0;
  const viewChanged = () => { if (touchScreen && !viewTimer) viewTimer = setTimeout(reportView, 200); };
  if (touchScreen) { addEventListener('resize', viewChanged); addEventListener('load', viewChanged); }
  // A nested portal can load its game under the pointer. Until the first
  // press, movement alone must neither count a play nor throttle that press.
  let awaitingPress = !!globalThis.top && host !== globalThis.top;
  const onInput = event => {
    if (!event.isTrusted) return;
    if (awaitingPress && (event.type === 'pointermove' || event.type === 'touchmove')) return;
    awaitingPress = false;
    reportInput();
  };
  for (const type of ['pointerdown', 'pointermove', 'touchmove', 'keydown']) addEventListener(type, onInput, { capture: true, passive: true });
  // Poll only while a controller is connected or a pointer is held. Values remain in this realm;
  // the page receives one activity bit, never axes, buttons or controller IDs.
  let gamepadTimer = null;
  const pressedPointers = new Set();
  const gamepads = () => { try { return Array.from(navigator.getGamepads?.() || []).filter(Boolean); } catch { return []; } };
  const pollGamepads = () => {
    const pads = gamepads();
    if (!pads.length && !pressedPointers.size) { clearInterval(gamepadTimer); gamepadTimer = null; return; }
    if (pressedPointers.size || pads.some(pad => { try { return pad.buttons.some(button => button.pressed) || pad.axes.some(axis => Math.abs(axis) > __OG_GAMEPAD_DEADZONE__); } catch { return false; } })) reportInput();
  };
  const watchGamepads = () => {
    if (!inputSuspended && !gamepadTimer && (pressedPointers.size || gamepads().length)) gamepadTimer = setInterval(pollGamepads, __OG_GAMEPAD_INTERVAL__);
  };
  addEventListener('pointerdown', event => { if (event.isTrusted && !inputSuspended) { pressedPointers.add(event.pointerId); watchGamepads(); } }, { capture: true, passive: true });
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, event => { if (event.isTrusted) pressedPointers.delete(event.pointerId); }, true);
  addEventListener('blur', () => pressedPointers.clear());
  addEventListener('gamepadconnected', watchGamepads);
  // A discarded or cached document must not retain a polling timer. On return
  // only currently connected controllers restart it; held pointers are stale.
  addEventListener('pagehide', () => { inputSuspended = true; pressedPointers.clear(); clearInterval(gamepadTimer); gamepadTimer = null; });
  addEventListener('pageshow', () => { inputSuspended = false; watchGamepads(); });
  watchGamepads();
  // SCROLLING STAYS IN THE GAME. A wheel turn or a scroll key the game does not cancel
  // goes to the nearest thing that can scroll, and in a game whose body is
  // overflow:hidden that is the page around the frame. Scrolling a list in OG Clash
  // on its game page moved the page instead (28 Oct 2026); on production that day
  // four wheel notches over the running game moved opengame.io 800px and Page Down 860px.
  // Its engine reads the wheel and the keys and cancels neither, which is ordinary for an
  // engine, so this is the platform's to fix for every game rather than that game's.
  //
  // So the wheel, the arrows, Space, Page Up/Down, Home and End are cancelled here when,
  // and only when, no box between where the input would start and this document's root
  // could move that way. That is exactly when the one thing it would scroll is the page
  // outside. A list or a long page in the game keeps its scrolling, a pointer outside the
  // frame never reaches this document, and a control that uses the keys keeps them: a
  // field types, a slider slides, Space presses a button. Space is cancelled on keypress,
  // not keydown, because a cancelled keydown also takes away the keypress a game may be
  // listening for.
  //
  // Not overscroll-behavior on the root, which is the declarative answer and was tried
  // first, measured with this script in a frame on another site on 28 Oct 2026. Chromium
  // honours it for the wheel and the keys. Firefox hands the page the keys anyway, and
  // the wheel over a root that cannot scroll. WebKit hands it the keys too, and honours
  // it for the wheel only when the frame has a wheel listener that could cancel, and with
  // that listener in place stops a game that is a long document scrolling at all: 0px
  // against 800px without it. One rule enforced here behaves the same in all three.
  //
  // Each decides last. This script runs before any game script, so a listener added
  // plainly would hear every input first and hand the game an event already marked
  // cancelled, which an engine that checks defaultPrevented would read as "not mine". A
  // capture listener moves it to the end of the window's bubble listeners each time, so
  // the game always sees the input untouched, and an input the game cancelled itself is
  // left alone. A game that stops an input's propagation keeps the old hand-off for it,
  // which is the failure to prefer over a game that stops hearing its arrows.
  const last = (type, decide) => {
    const options = { passive: false };
    addEventListener(type, () => { removeEventListener(type, decide, options); addEventListener(type, decide, options); }, { capture: true, passive: false });
    addEventListener(type, decide, options);
  };
  // A closed shadow root hides its inside from composedPath, so an input or a scroller in
  // one reads as its host, and nothing here can see what it would do. Input that lands on
  // a closed host is left alone, which is the hand-off from before this guard: measured on
  // 28 Oct 2026, cancelling there swallowed Space and the arrows in a closed root's input
  // and stopped its scroller, in all three engines. Hosts are noted as the roots are
  // attached, which this script sees because it runs before any game script. A closed
  // root declared in markup (shadowrootmode) is never attached through here, so input in
  // one is still judged by its host.
  const closedHosts = new WeakSet();
  // EVERY SHADOW ROOT, OPEN OR CLOSED (28 Nov 2026). The recording draws the page as the
  // player sees it (WHAT THE PLAYER SEES, below), and a web component's inside is in its
  // shadow root: until audio-37 the copy walked light DOM alone, so a HUD built of custom
  // elements (Lit, Shoelace, a model viewer) came out as empty boxes, and a closed root, which
  // no script can read back, could never be drawn at all. Every root is attached through here,
  // before any game script runs, so each one is kept: a closed one against its host, and every
  // one weakly in a list the recording looks through for canvases and changes. A root declared
  // in markup (shadowrootmode) is never attached through here; an open one is still reached by
  // its host's shadowRoot, and a closed one is not.
  const closedRoots = new WeakMap();
  const shadowRoots = [];
  let shadowAttached = null;
  const nativeAttachShadow = typeof Element === 'function' ? Element.prototype.attachShadow : undefined;
  if (nativeAttachShadow) {
    Element.prototype.attachShadow = function(...args) {
      const shadow = nativeAttachShadow.apply(this, args);
      if (args[0] && args[0].mode === 'closed') { closedHosts.add(this); closedRoots.set(this, shadow); }
      if (typeof WeakRef === 'function') {
        shadowRoots.push(new WeakRef(shadow));
        // A page that makes and drops custom elements all the time would grow the list for as
        // long as nothing records, so it is pruned of collected roots as it doubles.
        if (shadowRoots.length >= shadowsPruneAt) { liveRoots(); shadowsPruneAt = Math.max(256, shadowRoots.length * 2); }
      }
      if (shadowAttached) shadowAttached(shadow);
      return shadow;
    };
  }
  let shadowsPruneAt = 256;
  const shadowOf = (element) => element.shadowRoot || closedRoots.get(element) || null;
  // The roots whose hosts are in the document now, and the list pruned of collected ones.
  const liveRoots = () => {
    const live = [];
    for (let at = shadowRoots.length - 1; at >= 0; at--) {
      const root = shadowRoots[at].deref();
      if (!root) { shadowRoots.splice(at, 1); continue; }
      if (root.host && root.host.isConnected) live.push(root);
    }
    return live;
  };
  const isShadow = (node) => typeof ShadowRoot === 'function' && node instanceof ShadowRoot;
  // FONTS MADE IN SCRIPT (28 Nov 2026). A face made with new FontFace(name, bytes) is in
  // document.fonts with no rule in any sheet saying where its file is, so the copy drew its text
  // in the fallback face. What each one was made from is kept as it is made: the bytes, copied
  // (the game may let go of its buffer), up to the size a copied file may be, or the source text.
  const madeFaces = new WeakMap();
  // The stand-in reads as the native everywhere a game could look: its name and source text
  // through the toString table below, and face.constructor, which is pointed at it.
  let fontFaceStandIn = null;
  const nativeFontFace = typeof FontFace === 'function' ? FontFace : null;
  if (nativeFontFace && typeof Proxy === 'function') {
    try {
      fontFaceStandIn = new Proxy(nativeFontFace, {
        construct(target, args, newTarget) {
          const face = Reflect.construct(target, args, newTarget);
          try {
            const source = args[1];
            const bytes = source instanceof ArrayBuffer ? source : ArrayBuffer.isView(source) ? source.buffer : null;
            if (typeof source === 'string') madeFaces.set(face, { text: source, base: document.baseURI });
            else if (bytes && (ArrayBuffer.isView(source) ? source.byteLength : bytes.byteLength) <= shot.domSourceBytesMax) {
              madeFaces.set(face, { bytes: ArrayBuffer.isView(source) ? bytes.slice(source.byteOffset, source.byteOffset + source.byteLength) : bytes.slice(0) });
            }
          } catch { /* Kept or not, the face is the game's as it asked. */ }
          return face;
        },
      });
      globalThis.FontFace = fontFaceStandIn;
      Object.defineProperty(nativeFontFace.prototype, 'constructor', { value: fontFaceStandIn, writable: true, configurable: true, enumerable: false });
    } catch { /* A browser that will not let it be replaced keeps its own. */ }
  }
  const canMove = (box, dx, dy) => {
    if (dy) return dy < 0 ? box.scrollTop > 0 : box.scrollTop + box.clientHeight < box.scrollHeight - 1;
    const room = box.scrollWidth - box.clientWidth;
    if (room < 1) return false;
    // Right to left, scrollLeft runs from 0 down to minus the overflow.
    const at = Math.abs(box.scrollLeft), toEnd = getComputedStyle(box).direction === 'rtl' ? dx < 0 : dx > 0;
    return toEnd ? at < room - 1 : at > 0;
  };
  // A textarea and a listbox select scroll whatever their computed overflow says: Firefox
  // reports a textarea's as visible and WebKit a select size=n's, measured 28 Oct 2026.
  const scrolls = (node, axis) => {
    const overflow = getComputedStyle(node)[axis];
    if (/auto|scroll|overlay/.test(overflow)) return true;
    return (node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement) && overflow !== 'hidden' && overflow !== 'clip';
  };
  // The path is a composed one, nearest first, so a scroller inside an open shadow root
  // counts. The walk stops at the first box that could take the scroll, and reads a box's
  // style only when its geometry says it has somewhere to go, so a deep tree of boxes
  // with nothing to scroll costs a layout read each and no style resolution.
  const leavesFrame = (path, dx, dy) => {
    if (closedHosts.has(path[0])) return false;
    const axis = dy ? 'overflowY' : 'overflowX';
    const root = document.documentElement, body = document.body;
    const rootOverflow = getComputedStyle(root)[axis];
    // Body's overflow moves to the viewport when html's is visible. Otherwise body is a
    // box like any other, and an app shell that scrolls its body is scrolling here.
    const bodyIsViewport = rootOverflow === 'visible';
    for (const node of path) {
      if (!(node instanceof Element) || node === root || (node === body && bodyIsViewport)) continue;
      if (canMove(node, dx, dy) && scrolls(node, axis)) return false;
    }
    const viewport = bodyIsViewport && body ? getComputedStyle(body)[axis] : rootOverflow;
    const scroller = document.scrollingElement;
    return !(scroller && viewport !== 'hidden' && viewport !== 'clip' && canMove(scroller, dx, dy));
  };
  // Read once, for Shift and the wheel below.
  const apple = typeof navigator === 'object' && /^(Mac|iP)/.test(navigator.platform || '');
  // WebKit wherever it runs, by the vendor every WebKit reports; Chromium says Google and
  // Firefox says nothing.
  const webkit = typeof navigator === 'object' && /^Apple/.test(navigator.vendor || '');
  const usable = (event) => event.isTrusted && !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey;
  last('wheel', event => {
    // ctrlKey is a trackpad pinch, which is zoom and not this.
    if (!usable(event)) return;
    // Cancelled only when every axis the turn moves on would leave the frame, so a
    // diagonal swipe over a list still scrolls the list. The price is the other way
    // round: a slightly diagonal swipe over a sideways carousel hands its vertical part
    // to the page.
    //
    // Shift and the wheel goes whichever way the engine and the platform say, and the
    // event does not always tell. On a Mac, Chromium, WebKit and Firefox all scrolled a
    // Shift-turned deltaY vertically (28 Oct 2026), and a real mouse there has its turn
    // made sideways by the system, which arrives in deltaX. Chromium on Linux scrolls the
    // same deltaY sideways and still reports it as deltaY with deltaX at 0 (29 Oct 2026),
    // and Windows is believed to do the same; reading it as vertical cancelled every
    // Shift-scroll of a sideways strip. So off a Mac a Shift turn with no deltaX is either
    // way at once, and is cancelled only when both would leave the frame. On a Mac it is
    // read as given, because there the vertical reading is the measured one and adding the
    // sideways one would hand a strip's vertical turn to the page. WebKit is read as given
    // off a Mac too (WebKit 26.5 on Linux, 9 Dec 2026): a real wheel's Shift turn arrives
    // there already sideways, in deltaX, and a Shift-held deltaY with no deltaX, which is
    // what Playwright sends, scrolled vertically over a strip, a list and a box that goes
    // both ways. Over a strip the sideways reading kept that turn uncancelled and the page
    // around the game moved 200px (#1944).
    const either = event.shiftKey && !event.deltaX && !apple && !webkit ? [[Math.sign(event.deltaY), 0]] : [];
    const steps = [[Math.sign(event.deltaX), 0], [0, Math.sign(event.deltaY)], ...either].filter(([dx, dy]) => dx || dy);
    const path = event.composedPath();
    if (steps.length && steps.every(([dx, dy]) => leavesFrame(path, dx, dy))) event.preventDefault();
  });
  const scrollKeys = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], PageUp: [0, -1], PageDown: [0, 1], Home: [0, -1], End: [0, 1] };
  const ownsArrows = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="spinbutton"], [role="listbox"], [role="combobox"], [role="menu"], [role="menubar"], [role="grid"], [role="tree"], [role="tablist"], [role="radiogroup"], [role="textbox"]';
  // Not links: Space on a focused link scrolls in every browser, so it is a scroll key there.
  const ownsSpace = ownsArrows + ', button, summary, [role="button"], [role="checkbox"], [role="switch"], [role="option"], [role="menuitem"], [role="tab"]';
  let pressed = [];
  addEventListener('pointerdown', event => { if (event.isTrusted) pressed = event.composedPath(); }, { capture: true, passive: true });
  const holdKey = (event, [dx, dy], owns) => {
    if (!usable(event) || document.designMode === 'on') return;
    const path = event.composedPath(), target = path[0];
    if (target instanceof Element && target.closest(owns)) return;
    // With nothing focused the browser starts from the last thing pressed, so this does too.
    const idle = !(target instanceof Element) || target === document.body || target === document.documentElement;
    if (leavesFrame(idle && pressed[0] instanceof Element && pressed[0].isConnected ? pressed : path, dx, dy)) event.preventDefault();
  };
  last('keydown', event => { if (scrollKeys[event.key]) holdKey(event, scrollKeys[event.key], ownsArrows); });
  last('keypress', event => { if (event.key === ' ') holdKey(event, [0, event.shiftKey ? -1 : 1], ownsSpace); });
  let documentParsed = document.readyState === 'complete';
  // WHETHER ANYTHING IS ON SCREEN YET, which parsing does not say. Mario Colosseum parsed,
  // the parent's cover came off, and a player looked at a black frame for fifteen seconds
  // before the game drew its own loader (29 Oct 2026). First contentful paint is the
  // browser's own answer to "has this document drawn text, an image or a canvas", so the
  // cover waits for it. A browser without paint timing leaves 'painted' out of the
  // report, and the parent then falls back to parsing, as it did before. Presentation
  // only, like the rest of this signal: the game shares this realm and can forge it, and
  // all it buys is its own cover staying up or coming off.
  let painted = false;
  let paintTimed = false;
  // GODOT'S OWN LOADING SCREEN IS NOT THE GAME, AND NOBODY SHOULD SEE IT. Every Godot web
  // export ships an HTML shell whose #status overlay (a grey #242424 ground, the boot splash
  // image, which is the Godot logo unless the creator replaced it, and a progress bar) sits
  // over the canvas while the engine downloads and compiles, and is removed by the shell the
  // moment engine.startGame() settles, which is after the engine's first frame. That splash
  // image was this document's first contentful paint, so the parent's cover came off a tenth
  // of a second in, and a player watched Godot's logo, grey and a progress bar for as long as
  // forty megabytes of wasm took, instead of our own loader (17 Nov 2026). So here, for a
  // document shaped like Godot's shell and nothing else:
  // the overlay is hidden under a parent whose cover stands in for it (hideShell, below), which
  // keeps it from showing through a cover that lifts for any other reason, and 'painted' waits
  // until the shell has
  // taken its overlay down. Godot's own failure notice (#status-notice: a browser missing a
  // feature, a file that failed) stays visible and counts as the end of the wait, because
  // the reason a game will not start is worth more than our spinner. Nothing about the
  // game's files changes; this is a stylesheet in this realm and an observer, and a shell
  // that renamed its elements simply gets the first contentful paint as before.
  // ':has' scopes the rule to the shell's exact shape: the canvas and the overlay as children
  // of body, and the progress bar inside the overlay. A browser without ':has' ignores the
  // rule, and the cover still waits, so it is only the cover lifting early that shows less.
  const SHELL = 'body:has(> canvas#canvas) > #status:has(> #status-progress)';
  let contentful = false;
  let shell = null;
  let notice = null;
  // Down is out of the document, as Godot 4's shell takes it, or hidden by the shell itself
  // (its own inline style, or anything that makes it display:none), as a customised or older
  // shell may do instead. Its computed visibility is never read: the rule below hides it.
  const shellDown = () => {
    try { return !shell.isConnected || shell.style.display === 'none' || shell.style.visibility === 'hidden' || getComputedStyle(shell).display === 'none'; } catch { return true; }
  };
  const noticeShown = () => {
    try { return Boolean(notice && notice.isConnected && getComputedStyle(notice).display !== 'none' && notice.textContent.trim()); } catch { return false; }
  };
  // UNREAL'S COVER IS THE SAME PROBLEM IN A BIGGER COAT. A UE 5.9 Wasm package's page
  // (index.html with wasm-play.js and wasm-loader.js beside it) lays an opaque #cover over its
  // canvas while the engine boots: a dark gradient, the project's name in 800-weight type, a
  // yellow bar, "Loading the level... 41 s", and a checklist at top left naming the browser,
  // the graphics card and the settings it picked. All of it showed in a private preview on
  // 17 Nov 2026, and the owner asked for ours instead. The cover's title was the first contentful paint,
  // so the parent's cover lifted onto Epic's for the whole boot, which is most of a minute.
  //
  // The page says where it is, which is what makes this cheap: wasm-play.js moves
  // body[data-cover] forward through loading, engine, level, ready, click and lifted (or
  // failed, or ended), and lifts the cover only after the engine's first frame has reached the
  // canvas ('ue-first-canvas-frame', or three seconds after ready), at which point the cover
  // takes the class 'lifting', its own rule stops hiding the canvas, and 600 ms later it is
  // hidden. So here, for a page shaped exactly like Epic's (its ue-project meta, the canvas and
  // the cover as children of body, and the cover's bar), the cover is hidden under a parent
  // whose own cover stands in for it, the stage is reported as progress, and 'painted' waits
  // for the cover to be gone. Epic's error card stays visible and ends the wait, as Godot's
  // notice does, and its end card is left alone.
  const UE_PAGE = 'html:has(> head > meta[name="ue-project"]) > body:has(> canvas#canvas)';
  const UE_COVER = '#cover:has(> #art #progressbar)';
  const UE_TOAST = '#toast:has(> #toast-text):has(> button#toast-close)';
  let ueCover = null;
  // Down is gone (hidden, which wasm-play.js sets 600 ms after the lift), waiting for the
  // click that ue-start=click asks for, or stopped: in every one the canvas, the start screen
  // or the error card is what the page shows. Not the lift itself: with the real package on a GPU worker
  // the WebGPU canvas reached the screen 370 ms after the class landed, under load, so a report
  // then had the parent's 220 ms fade end on Epic's bare #101010 for a moment (17 Nov 2026).
  // By hidden, Epic's own half-second fade has finished over a drawn canvas.
  //
  // And gone only counts once the engine has said it drew: its first canvas frame
  // ('ue-first-canvas-frame', from the WebGPU RHI) or its ready marker ('ue-ready', and the
  // older names). wasm-play.js lifts the cover by itself two minutes into the level whatever
  // the engine has done, and on a slow link on production that lift came 44 s before the level
  // drew, over a black canvas (Unreal lane's run 2, 17 Nov 2026). Until the engine speaks, the
  // stage stays 'level' and the parent's cover stays up; its ceiling still bounds the wait.
  let ueEngineDrew = false;
  let ueChanged = null;
  // The first canvas frame counts only once the page is at ready or past it: Epic's own notes
  // say frame 1 can be presented before anything drew, and one that came during the level would
  // otherwise let the two-minute lift through (review, 17 Nov 2026). The ready marker counts
  // whenever it comes.
  const ueSpoke = (event) => {
    let state = '';
    try { state = document.body ? document.body.dataset.cover : ''; } catch { /* No body yet. */ }
    if (event.type === 'ue-first-canvas-frame' && state !== 'ready' && state !== 'click' && state !== 'lifted') return;
    ueEngineDrew = true;
    if (ueChanged) ueChanged();
  };
  for (const name of ['ue-first-canvas-frame', 'ue-ready', 'ue-site-ready', 'ue-interactive']) addEventListener(name, ueSpoke);
  const ueDown = () => {
    try {
      const state = document.body ? document.body.dataset.cover : '';
      if (ueCover.classList.contains('click') || state === 'click' || state === 'failed' || state === 'ended') return true;
      return (!ueCover.isConnected || ueCover.hidden) && ueEngineDrew;
    } catch { return true; }
  };
  // The level's own count, when the engine sends one ('ue-progress', the event wasm-play.js
  // reads). Read here from the first byte, never cancelled, and kept only as a number.
  let ueLevel = null;
  addEventListener('ue-progress', (event) => {
    try {
      const fraction = event.detail && event.detail.fraction;
      if (typeof fraction === 'number' && fraction >= 0 && fraction <= 1) ueLevel = Math.max(ueLevel || 0, fraction);
    } catch { /* Not a count. */ }
  });
  const findShell = () => {
    if (shell || ueCover) return;
    try {
      const status = document.getElementById('status');
      if (status && status.isConnected && status.matches(SHELL)) { watchShell(status); return; }
      const cover = document.getElementById('cover');
      if (cover && cover.isConnected && cover.matches(UE_PAGE + ' > ' + UE_COVER)) watchUnreal(cover);
    } catch { /* No selector support for :has, or no DOM yet: no shell to wait for. */ }
  };
  // Whether Godot's loading overlay, or Unreal's cover, is still what the page is showing.
  const shellUp = () => {
    findShell();
    if (ueCover) return !ueDown();
    return Boolean(shell && !shellDown() && !noticeShown());
  };
  // A first paint from something parsed above the overlay, a title a creator added over
  // Godot's canvas, would go out before the overlay is found. So while a document whose body
  // already holds an engine's canvas is still parsing, the report waits for the parse to
  // finish. Unreal's page holds the same canvas#canvas, so this covers its cover's title too.
  const mayBeShell = () => { try { return document.readyState === 'loading' && Boolean(document.querySelector('body > canvas#canvas')); } catch { return false; } };
  const reportPaint = () => {
    if (painted || !contentful || shellUp() || (!shell && !ueCover && mayBeShell())) return;
    painted = true;
    if (documentParent) host.postMessage({ og: 1, type: 'painted' }, documentParent);
    // A page the game framed tells the game's page, whose runtime counts it as its own paint
    // (FRAMES OF THE GAME'S OWN). Addressed to this origin, so it reaches nobody else.
    if (ownParent) { try { host.postMessage({ ogFrame: 1, type: 'painted' }, ownOrigin); } catch { /* The parent went first. */ } }
  };
  // The shell taking its overlay down is the engine having started and drawn, so it counts
  // as a paint even where the browser never times one on a WebGL canvas. Counted two
  // animation frames later, not at once: the overlay goes in a microtask after the engine's
  // first frame is drawn and before it is presented, and a report sent then can start the
  // cover's fade a frame ahead of the game, over the shell's bare body. The timer is for a
  // frame the browser has stopped animating, which nobody is looking at. Only the overlay's
  // own attributes and the notice are watched, never the whole overlay, so a shell that
  // animates its loader through inline styles costs nothing per frame here.
  // HOW FAR THE DOWNLOAD HAS GOT, so the parent can tell a slow link from a dead game. With
  // Godot's own loader hidden, the parent's cover stood over the whole engine download, and
  // its thirty-second "has not started" came up over a game that was loading fine on a slow
  // link: the QA export's engine took 60 to 90 s at 110 to 280 KB/s (17 Nov 2026). The shell already
  // knows: Godot's onProgress sets the progress bar's value and max, which reflect into its
  // attributes, so they are read here and nothing in the engine is touched. A fraction and
  // nothing else, at most once a second and only when it has grown, and never once the
  // engine has drawn. The parent treats it as the game's claim: it can delay its own notice,
  // never past a ceiling the parent keeps (use-frame-arrival.ts).
  //
  // Unreal's page adds a stage, which is the part of it a player can use: 'download', 'engine'
  // or 'level', read off body[data-cover]. A fraction rides along only where Epic's page has a
  // real count, its data cache's bytes (window.ueBootDownload) or the engine's level count
  // ('ue-progress'). og-games refuses the data cache's service worker, so on og-games the
  // download has no count and the stage goes alone; an eased bar is not a count, and is not
  // passed on. With a stage the report also goes every few seconds (limits.json) while it
  // stands, because nothing in Epic's page counts the wasm's bytes or the level's load, each
  // of which can outlast the parent's twenty quiet seconds (41 s for the level in that
  // preview). That says Epic's loader is still running and has not failed, which is what the
  // parent's notice is about; the parent's ceiling still bounds it.
  let progressShown = -1;
  let progressStage = null;
  let progressAt = 0;
  let progressTimer = 0;
  // What the page's loader says now, as [fraction or null, stage or null]. Kept so the probe
  // that names a late parent can send what was dropped before it did.
  let progressRead = null;
  const reportProgress = () => {
    if (painted || !documentParent || !progressRead) return;
    let fraction, stage;
    try { [fraction, stage] = progressRead(); } catch { return; }
    if (fraction === null && stage === null) return;
    const moved = stage !== progressStage;
    const grew = fraction !== null && fraction > (moved ? -1 : progressShown);
    const beat = stage !== null && Date.now() - progressAt >= __OG_PROGRESS_HEARTBEAT__;
    if (!grew && !moved && !beat) return;
    const wait = __OG_PROGRESS_INTERVAL__ - (Date.now() - progressAt);
    if (wait > 0) { if (!progressTimer) progressTimer = setTimeout(() => { progressTimer = 0; reportProgress(); }, wait); return; }
    progressShown = fraction === null ? -1 : Math.max(moved ? -1 : progressShown, fraction);
    progressStage = stage;
    progressAt = Date.now();
    const message = { og: 1, type: 'progress' };
    if (fraction !== null) message.fraction = progressShown;
    if (stage !== null) message.stage = stage;
    host.postMessage(message, documentParent);
  };
  // One watcher for an engine's own loader, Godot's overlay or Unreal's cover. Each change to
  // what is watched asks whether the loader is still up; while it is, still() runs (Unreal
  // reports its stage), and once it is not, the paint is counted two animation frames later,
  // as described above. over() says the loader is gone for good, which stops the watching.
  function watchLoader(targets, { over, still }) {
    let counted = false;
    const count = () => { if (!counted) { counted = true; contentful = true; reportPaint(); } };
    const watchers = [];
    const stop = () => watchers.forEach((watcher) => watcher.disconnect());
    const changed = () => {
      if (shellUp()) { if (still) still(); return; }
      if (over()) stop();
      try { requestAnimationFrame(() => requestAnimationFrame(count)); } catch { /* No frames: the timer counts it. */ }
      setTimeout(count, 500);
    };
    for (const [target, options] of targets) { const watcher = new MutationObserver(changed); watcher.observe(target, options); watchers.push(watcher); }
    return { watchers, changed };
  }
  function watchShell(status) {
    shell = status;
    notice = status.querySelector(':scope > #status-notice');
    const looks = ['style', 'class', 'hidden'];
    const targets = [[status.parentNode, { childList: true }], [status, { attributes: true, attributeFilter: looks }]];
    if (notice) targets.push([notice, { attributes: true, attributeFilter: looks, childList: true, characterData: true, subtree: true }]);
    const { watchers } = watchLoader(targets, { over: shellDown });
    const bar = status.querySelector(':scope > #status-progress');
    if (bar && paintTimed) {
      progressRead = () => {
        const value = Number(bar.getAttribute('value'));
        const max = Number(bar.getAttribute('max'));
        return [value > 0 && max > 0 ? Math.min(1, value / max) : null, null];
      };
      // Godot sets value and max for every chunk it reads, hundreds of times a second on a
      // fast link, so this does no more than read two attributes before the throttle; the
      // overlay's own watcher above disconnects it once the shell is down.
      const progress = new MutationObserver(() => { if (painted) progress.disconnect(); else reportProgress(); });
      progress.observe(bar, { attributes: true, attributeFilter: ['value', 'max'] });
      watchers.push(progress);
      reportProgress();
    }
  }
  // Unreal's cover, from the moment the parse has it. The lift is counted two animation frames
  // after the class lands, as Godot's removal is: the canvas becomes visible in that style
  // change and is presented on the next frame. Only body's data-cover and the cover's own class
  // and hidden are watched; the bar, the line and the checklist under them change four times a
  // second and are read on the report's own timer instead, while the cover is up. Epic's
  // states only move forward (wasm-play.js coverTo), so down is down for good.
  function watchUnreal(cover) {
    ueCover = cover;
    const { changed } = watchLoader([[document.body, { attributes: true, attributeFilter: ['data-cover'] }], [cover, { attributes: true, attributeFilter: ['class', 'hidden'] }]],
      { over: () => true, still: reportProgress });
    ueChanged = changed;
    if (paintTimed) {
      progressRead = () => {
        if (ueDown()) return [null, null];
        // No data-cover until the engine starts: wasm-play.js sets it only on a change, and the
        // page begins in loading, which is the download. Lifted is still the level here, since
        // this is only asked while the engine has not drawn.
        const state = document.body.dataset.cover || 'loading';
        if (state === 'engine') return [null, 'engine'];
        if (state === 'level' || state === 'ready' || state === 'lifted') return [ueLevel, 'level'];
        if (state !== 'loading') return [null, null];
        const boot = window.ueBootDownload;
        const bytes = boot && Number(boot.bytes), total = boot && Number(boot.total);
        return [bytes > 0 && total > 0 ? Math.min(1, bytes / total) : null, 'download'];
      };
      const ticker = setInterval(() => { if (painted || ueDown()) clearInterval(ticker); else reportProgress(); }, __OG_PROGRESS_INTERVAL__);
    }
    changed();
  }
  // WHAT THE BROWSER NEVER TIMES IS READ. First contentful paint is the browser's answer, and
  // for two kinds of canvas it never gives one. Both were measured in Chromium on 26 Nov 2026,
  // on pages that are a canvas and nothing else.
  //
  // A canvas handed off with transferControlToOffscreen. Drawn here with 2D, WebGL, WebGL2 or
  // WebGPU a canvas is timed; the same four drawn from a worker never are. A Kaigen game on
  // production, WebGPU from a worker and no other element in its body, was playable 3.7 s
  // after Play and stayed under the parent's cover until the stage said, at thirty seconds,
  // that it had not started (the owner's screenshots, 26 Nov 2026).
  //
  // And a WebGL canvas on this thread whose context was made before the document's first
  // paint and first drawn after it, which is an engine that makes its renderer in an inline
  // script and draws once its assets are in. Made after the first paint, the same context is
  // timed on its first draw, three seconds later or not; made before it and drawn from the
  // first frame, it is timed too.
  //
  // In both, what the canvas shows can still be copied: drawing it into a 2D canvas takes the
  // last frame a worker presented, or, inside an animation frame, the one this thread has just
  // drawn. So until the document has counted a paint some other way, canvases are copied into
  // a 64 by 36 probe, and the first that holds a picture, in a box somebody could see, is the
  // paint. Not a WebGPU canvas on this thread, which copies out empty even inside its own
  // frame; Unreal's page is one, and says for itself when it has drawn (above).
  //
  // A PICTURE, NOT A FRAME: more than one flat colour. The first cut counted any pixel that
  // was not transparent, and a WebGL context made with alpha: false, which is three.js's
  // default, copies out as opaque black before it has drawn anything: 'painted' went out
  // 272 ms after such a context was made, four seconds ahead of its first draw (review,
  // 26 Nov 2026). A cleared buffer and an engine's one-colour first frames now wait as an
  // empty canvas does, so the parent's cover never lifts onto a blank one. The browser is
  // easier on a canvas it does time, and counts a bare clear; this is the second opinion and
  // can afford to be stricter. The copy is scaled with the browser's best smoothing, which
  // averages every pixel of the canvas into the probe: a plain scaled copy samples a few
  // points, and at 1920 by 1080 a game of Pong, white paddles and a ball on black, fell
  // between them and read as one colour (review of the second cut, same day).
  //
  // AND ONLY WHAT SHOWS NOW. A canvas is asked whether it shows before it is copied, every
  // time, and nothing is remembered about it. The second cut remembered a canvas it had seen
  // a picture in, to save the copy, and one that drew a frame while hidden and was then shown
  // cleared to black counted on that memory (the same review). A hidden canvas now costs a
  // style read and no copy.
  //
  // WHICH CANVASES, AND WHEN. One handed off is noted by a replaced transferControlToOffscreen,
  // passing for the native as every replacement here does, and read four times a second from
  // then on (once a second a minute into the document): a worker's frame stays put between
  // readings, and nothing is copied until one has been presented. Every other canvas is looked
  // at once a second, inside an animation frame asked for after the game's own so its drawing
  // is still there, and only once the browser has timed this document's first paint. A frame
  // warming under the parent's poster never gets one, nor a single animation frame (none in
  // 2.5 s, measured), so the page's rule that a warm game on this thread reports no paint
  // before Play (player.tsx) stands, and the look stays in the engine the gap was measured
  // in, since the others time no first paint. A worker's game can report from under the
  // poster, as a game's own ready does. All of it ends with the first paint however it was
  // counted, slows again five minutes into the document, since a copy is a whole frame read
  // back, and skips a tab nobody is looking at. createElement, getContext,
  // requestAnimationFrame and IntersectionObserver are taken now, before any game script,
  // because engines replace them.
  //
  // WHETHER A CANVAS SHOWS IS THE BROWSER'S ANSWER TOO. A box of some size inside the viewport
  // is not enough: a worker's scratch canvas inside a parent of no height with overflow:
  // hidden has one and is clipped away entirely, and its picture would have lifted the cover
  // over a stage still blank (Greptile on #2431). Which ancestors clip which descendants
  // turns on positioning, transforms and containment, so it is not worked out here: an
  // IntersectionObserver reports how much of each canvas is left in view once every ancestor
  // has clipped it, and a canvas counts only after that report says some of it is. Where
  // there is no observer a canvas is taken on its box, as it was.
  const probeCanvas = document.createElement.bind(document, 'canvas');
  const canvasProto = typeof HTMLCanvasElement === 'function' ? HTMLCanvasElement.prototype : null;
  const probeContext = canvasProto ? canvasProto.getContext : null;
  const nativeHandOff = canvasProto ? canvasProto.transferControlToOffscreen : null;
  // WHEN A CANVAS WAS PAINTED, FROM THE GAME'S OWN CALLS (1 Dec 2026). A WebGL or WebGPU canvas
  // that does not preserve its drawing buffer is cleared once the browser has shown it, so a
  // recording that copies it in a frame the game did not paint copies nothing (THE LAST PICTURE
  // OF A CANVAS, below). From 29 Nov to 1 Dec 2026 the recorder found that out by reading pixels
  // back from the canvas, every frame for the first two seconds of every session and for good
  // once a canvas had ever read cleared. A read-back makes the game's thread wait for the GPU to
  // finish the game's own frame, and the recorder's governor counted the wait as the cost of
  // recording: from the day it reached players, every clip on every machine came down to 720p
  // at 30 pictures a second or under, an M4 Max among them, and the game stuttered while it did.
  // So nothing is read back any more. Each canvas's context is given to the game through here,
  // before any game script runs, and the calls that put a picture on the screen are noted on
  // the way through: a draw or a clear while the canvas's own framebuffer is the one bound, and
  // a WebGPU frame's getCurrentTexture. Noting one is an increment, on the context the game
  // holds, and costs nothing that can be measured: 4,000 draws a frame ran the same with and
  // without it. Whether the canvas is opaque, and whether it keeps its picture after showing it,
  // are the context's own attributes. A canvas handed to a worker is never asked through here:
  // its picture on this side is the last frame the worker committed, which is not cleared.
  const canvasPaints = new WeakMap();
  const GL_PAINTS = ['clear', 'clearBufferfv', 'clearBufferiv', 'clearBufferuiv', 'clearBufferfi', 'drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements', 'blitFramebuffer'];
  const READ_FRAMEBUFFER = 0x8CA8;
  const shadowCall = (context, name, make) => {
    const native = context[name];
    if (typeof native !== 'function') return false;
    const wrapped = make(native);
    // Named and counted as the native is, and read as it by toString (passFor, below, which
    // exists by the time any game asks for a context).
    try { passFor(wrapped, native); } catch { /* Asked before the table: the wrapper stands as it is. */ }
    Object.defineProperty(context, name, { value: wrapped, writable: true, configurable: true, enumerable: true });
    return true;
  };
  const notePaintsOf = (canvas, mode, context) => {
    if (canvasPaints.has(canvas)) return;
    const st = { n: 0, screen: 1, bound: null, tracked: false, opaque: false, keeps: false };
    canvasPaints.set(canvas, st);
    try {
      if (mode === 'webgl' || mode === 'webgl2' || mode === 'experimental-webgl') {
        const attributes = typeof context.getContextAttributes === 'function' ? context.getContextAttributes() : null;
        st.opaque = !!attributes && attributes.alpha === false;
        st.keeps = !!attributes && attributes.preserveDrawingBuffer === true;
        if (st.keeps) return;
        let all = true;
        for (const name of GL_PAINTS) {
          if (typeof context[name] !== 'function') continue;
          // Whatever the game passed goes on as it passed it, so a call the browser would
          // refuse is refused as it was.
          all = shadowCall(context, name, (native) => function() { st.n += st.screen; return native.apply(this, arguments); }) && all;
        }
        // An extension's own draw calls (instancing on WebGL 1, multi-draw) are on the object
        // getExtension hands back, and are noted there the same way.
        const extended = new WeakSet();
        all = shadowCall(context, 'getExtension', (native) => function(name) {
          const extension = native.call(this, name);
          try {
            if (extension && typeof extension === 'object' && !extended.has(extension)) {
              extended.add(extension);
              for (const key in extension) {
                // drawBuffersWEBGL chooses where draws go and paints nothing.
                if (/^(draw|multiDraw)/.test(key) && !/^drawBuffers/.test(key)) shadowCall(extension, key, (draw) => function() { st.n += st.screen; return draw.apply(this, arguments); });
              }
            }
          } catch { /* The extension is the game's as the browser gave it. */ }
          return extension;
        }) && all;
        // Draws into a framebuffer of the game's own (a shadow map, a post-process pass) put
        // nothing on the canvas, so only draws with none bound count.
        all = shadowCall(context, 'bindFramebuffer', (native) => function(target, framebuffer) {
          if (target !== READ_FRAMEBUFFER) { st.screen = framebuffer ? 0 : 1; st.bound = framebuffer || null; }
          return native.apply(this, arguments);
        }) && all;
        // Deleting the framebuffer that is bound leaves the canvas's own bound again.
        all = shadowCall(context, 'deleteFramebuffer', (native) => function(framebuffer) {
          if (framebuffer && framebuffer === st.bound) { st.screen = 1; st.bound = null; }
          return native.apply(this, arguments);
        }) && all;
        st.tracked = all;
      } else if (mode === 'webgpu') {
        st.opaque = true;
        const frames = shadowCall(context, 'getCurrentTexture', (native) => function() { st.n++; return native.apply(this, arguments); });
        shadowCall(context, 'configure', (native) => function(configuration) {
          st.opaque = !configuration || configuration.alphaMode !== 'premultiplied';
          return native.apply(this, arguments);
        });
        st.tracked = frames;
      } else if (mode === '2d') {
        const attributes = typeof context.getContextAttributes === 'function' ? context.getContextAttributes() : null;
        st.opaque = !!attributes && attributes.alpha === false;
      }
    } catch { st.tracked = false; /* Read as it stands, every frame, as before any of this. */ }
  };
  if (canvasProto && probeContext) {
    canvasProto.getContext = function(mode) {
      const context = probeContext.apply(this, arguments);
      if (context) notePaintsOf(this, String(mode), context);
      return context;
    };
  }
  const probeFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame.bind(globalThis) : null;
  const ViewObserver = typeof IntersectionObserver === 'function' ? IntersectionObserver : null;
  // The canvases handed off and not yet counted, eight at most.
  let handedOff = [];
  let reading = false;
  let looking = false;
  let lookFrom = 0;
  let paintProbe = null;
  const holdsPicture = (canvas) => {
    if (!canvas.width || !canvas.height) return false;
    if (!paintProbe) {
      const made = probeCanvas();
      made.width = 64; made.height = 36;
      paintProbe = probeContext.call(made, '2d', { willReadFrequently: true });
      paintProbe.imageSmoothingEnabled = true;
      paintProbe.imageSmoothingQuality = 'high';
    }
    paintProbe.clearRect(0, 0, 64, 36);
    paintProbe.drawImage(canvas, 0, 0, 64, 36);
    let pixels;
    try { pixels = paintProbe.getImageData(0, 0, 64, 36).data; } catch (error) {
      // The copy tainted the probe, so the game drew another site's image into this canvas
      // without CORS. Only drawing one taints a canvas, so it holds a picture; the probe is
      // spent, and the next reading makes another.
      paintProbe = null;
      return Boolean(error && error.name === 'SecurityError');
    }
    // More than one colour: some channel, alpha among them, runs wider across the probe than
    // a scaled copy of one flat colour rounds to.
    for (let channel = 0; channel < 4; channel++) {
      let low = 255, high = 0;
      for (let at = channel; at < pixels.length; at += 4) {
        if (pixels[at] < low) low = pixels[at];
        if (pixels[at] > high) high = pixels[at];
      }
      if (high - low > 2) return true;
    }
    return false;
  };
  // How much of each watched canvas is in view, as the browser last reported it: true once a
  // pixel or more each way is left after every ancestor's clipping, or, before its first report,
  // when it began to be watched. Sixty-four canvases at most; one past that is never counted.
  const inView = new WeakMap();
  let viewWatcher = null;
  let viewWatched = 0;
  const endViewWatch = () => { if (viewWatcher) { try { viewWatcher.disconnect(); } catch { /* Already gone. */ } viewWatcher = null; } };
  const watchView = (canvas) => {
    if (inView.has(canvas) || viewWatched >= 64) return;
    if (!viewWatcher) {
      viewWatcher = new ViewObserver((entries) => {
        for (const entry of entries) inView.set(entry.target, entry.isIntersecting && entry.intersectionRect.width >= 1 && entry.intersectionRect.height >= 1);
      }, { threshold: [0, 0.001, 0.01, 0.1, 0.5, 1] });
    }
    inView.set(canvas, performance.now());
    viewWatched++;
    viewWatcher.observe(canvas);
  };
  // Somewhere the player could see it: some of it in view, by the browser's report or, with
  // no observer, by its box, and not hidden by its own style or anything around it. A worker's
  // scratch canvas parked off screen or clipped away is not what the player is looking at.
  // A FRAME THE BROWSER IS NOT RENDERING SENDS NO REPORT. The parent holds a warm frame hidden
  // under its poster, and Chromium throttles a hidden frame's rendering, observers' reports
  // included: whether the first one came in before the throttle depended on how long this script
  // took to start, so a worker's first picture went unreported from under the poster about half
  // the time once the script grew (28 Nov 2026). A canvas with no report a second after it began
  // to be watched is taken on its box, as where there is no observer; a frame that renders has
  // reported long before then, the clipped-away scratch canvas above included.
  const canvasShows = (canvas) => {
    let boxOnly = !ViewObserver;
    if (ViewObserver) {
      watchView(canvas);
      const seen = inView.get(canvas);
      if (seen === false) return false;
      if (seen !== true) {
        if (performance.now() - seen < 1000) return false;
        boxOnly = true;
      }
    }
    if (boxOnly) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) return false;
    }
    // Both spellings of the two options: Chromium 105 to 120 knew only the older pair, and an
    // option a browser does not know is ignored, which would leave the canvas unchecked.
    if (typeof canvas.checkVisibility === 'function') return canvas.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true });
    const style = getComputedStyle(canvas);
    return style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  };
  const showsPicture = (canvas) => {
    try { return canvasShows(canvas) && holdsPicture(canvas); } catch { return false; /* Not readable: left to the browser's own timing. */ }
  };
  // How long until the next reading, given the quickest it may come.
  const readAgain = (soonest) => { const age = performance.now(); return age < 60000 ? soonest : age < 300000 ? 1000 : 5000; };
  const readHandedOff = () => {
    if (contentful) { handedOff = []; reading = false; endViewWatch(); return; }
    if (document.visibilityState !== 'hidden' && handedOff.some(showsPicture)) {
      contentful = true; handedOff = []; reading = false; endViewWatch();
      reportPaint();
      return;
    }
    setTimeout(readHandedOff, readAgain(250));
  };
  const lookAtCanvases = () => {
    if (contentful) { looking = false; endViewWatch(); return; }
    const again = () => setTimeout(lookAtCanvases, readAgain(1000));
    if (document.visibilityState === 'hidden') { again(); return; }
    probeFrame(() => {
      if (contentful) { looking = false; endViewWatch(); return; }
      // Eight a look, taking up where the last one stopped: a page that makes hundreds of
      // small canvases is not copied hundreds of times, and its stage, wherever it comes in
      // the document, is still reached.
      const canvases = document.getElementsByTagName('canvas');
      const count = canvases.length;
      for (let read = 0; read < count && read < 8; read++) {
        const canvas = canvases[(lookFrom + read) % count];
        if (handedOff.includes(canvas) || !showsPicture(canvas)) continue;
        contentful = true; looking = false; endViewWatch();
        reportPaint();
        return;
      }
      lookFrom = count > 8 ? (lookFrom + 8) % count : 0;
      again();
    });
  };
  const startLooking = () => {
    if (looking || contentful || !probeContext || !probeFrame || typeof setTimeout !== 'function') return;
    looking = true;
    setTimeout(lookAtCanvases, 1000);
  };
  try {
    if (typeof PerformanceObserver === 'function' && (PerformanceObserver.supportedEntryTypes || []).includes('paint')) {
      new PerformanceObserver((list, observer) => {
        const timed = list.getEntries().map((entry) => entry.name);
        if (!timed.includes('first-contentful-paint')) { if (timed.includes('first-paint')) startLooking(); return; }
        observer.disconnect();
        contentful = true;
        reportPaint();
      }).observe({ type: 'paint', buffered: true });
      paintTimed = true;
    }
  } catch { /* No paint timing: the report below says nothing about painting. */ }
  // Only where paints are timed, as everything about 'painted' is: elsewhere the parent lifts
  // its cover on parsing and waits for no report.
  if (paintTimed && probeContext && typeof nativeHandOff === 'function') {
    canvasProto.transferControlToOffscreen = function() {
      // The browser's own answer first, thrown or returned, so a refused hand-off is the
      // game's to hear exactly as it was and notes nothing.
      const offscreen = nativeHandOff.apply(this, arguments);
      if (!contentful && handedOff.length < 8) {
        handedOff.push(this);
        // Watched from now, so the browser's report on it is in by the first reading.
        try { if (ViewObserver) watchView(this); } catch { /* Not watchable: it is never counted. */ }
        if (!reading) { reading = true; setTimeout(readHandedOff, 250); }
      }
      return offscreen;
    };
  }
  // Only where paints are timed: a parent that cannot be told when the engine started lifts
  // its cover on parsing, and there Godot's own loader is better than a black frame.
  //
  // AND ONLY UNDER A PARENT WHOSE COVER STANDS IN FOR IT. Opened on its own, as
  // 'opengame dev --contract 2027-02' prints it, or framed by a page that is not one of ours,
  // nothing covers the frame, and hiding Godot's loader left a blank canvas for the whole
  // download (Greptile on #1718, 17 Nov 2026). So the loader is hidden once an allowed parent
  // is known: from the first byte where the browser lists ancestors (Chromium, WebKit and
  // Firefox since 2025), and otherwise when the page's probe names it, until which the
  // loader is under the page's cover anyway. The paint report waits for the engine either
  // way; this decides only what shows.
  let shellHidden = false;
  const hideShell = () => {
    if (shellHidden || !paintTimed || !documentParent) return;
    shellHidden = true;
    try {
      const sheet = new CSSStyleSheet();
      // Unreal's cover is hidden, not removed, because wasm-play.js keeps working on it, and
      // only while it is a loader: not once the game has ended, when the same cover carries
      // the end card, and not while it waits for the click a ue-start=click page asks for.
      // That wait is the game's own start screen, "Ready: click to play", and the click is
      // what gives the game its sound and pointer lock, so it shows, and the parent's cover
      // lifts onto it; a clear cover left the player a still frame and no reason to click
      // (code review, 17 Nov 2026). The error card shows through, as Godot's notice does.
      const ueHidden = UE_PAGE + ':not([data-cover="ended"]) > ' + UE_COVER + ':not(.click)';
      sheet.replaceSync(SHELL + '{visibility:hidden!important}' + SHELL + ' > #status-notice{visibility:visible!important}'
        + ueHidden + '{visibility:hidden!important}' + ueHidden + ' #error{visibility:visible!important}'
        // The checklist at top left, the browser, the graphics card and the settings Epic
        // picked, is the part the owner pointed at; it stays hidden on the start screen too.
        + UE_PAGE + ':not([data-cover="ended"]) > ' + UE_COVER + ' > #steps{visibility:hidden!important}'
        // And Epic's toast, a note wasm-play.js lays over the top left of the running game for
        // ten seconds after the lift: "TPPWeb590 plays best in Chrome: try it there." in a
        // browser wasm-compat.js does not take for Chrome (headless Chrome on production, 17 Nov
        // 2026), or word of a GPU restart, which goes too: only our interface goes around a
        // game on OpenGame (the owner, 17 Nov 2026), and the game plays on. Matched by its
        // markup, a child of the page's body holding the note's text and its dismiss button,
        // not by what it says, since the project's name and the note vary. Display, not
        // visibility: a visible child would show through.
        + UE_PAGE + ' > ' + UE_TOAST + '{display:none!important}'
        // wasm-loader.js writes the same advice on the cover as well, in #notice with the class
        // 'advice', and a ue-start=click page shows that cover as its start screen.
        + UE_PAGE + ' > ' + UE_COVER + ' #notice.advice{display:none!important}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch { /* No constructable stylesheets: the cover's wait is the whole of it. */ }
  };
  hideShell();
  const reportDocument = () => {
    if (documentParent && documentParsed) {
      host.postMessage(paintTimed ? { og: 1, type: 'document-loaded', painted } : { og: 1, type: 'document-loaded' }, documentParent);
    }
  };
  document.addEventListener('DOMContentLoaded', () => { documentParsed = true; if (paintTimed) { findShell(); reportPaint(); } reportDocument(); }, { once: true });
  // A game that moves its own frame to a second page, as Mario Colosseum does from its
  // ownership question to play.html, takes down the document the parent's cover was
  // lifted for. The next one starts blank, so the parent is told before this one goes,
  // and puts the cover back until the next document reports a paint. Only where paints
  // are timed: a browser that cannot say when the next page drew would leave the cover
  // waiting for a report that never comes.
  //
  // Every post here is to 'host', the parent captured before any game script ran, and
  // never to 'parent' read late: a game's own top-level 'var parent' replaces that name
  // for every script after it, and these all run after the game's (review, 29 Oct 2026).
  // A recording ends with the document; the recorder (RECORD AND INSTANT REPLAY) says so.
  addEventListener('pagehide', () => recordingLeft());
  addEventListener('pagehide', () => {
    if (documentParent && paintTimed) { try { host.postMessage({ og: 1, type: 'leaving' }, documentParent); } catch { /* The parent went first. */ } }
  });
  // Back from the back-forward cache, this document is exactly what it was, drawn, and
  // no paint will be timed again; say so, or the parent's cover waits out its allowance.
  addEventListener('pageshow', (event) => { if (event.persisted) reportDocument(); backInView(); });
  // A game page boots its frame under the poster before anybody presses Play, so that
  // Play is instant. Der Koloss started its menu music the moment it loaded, and a
  // visitor heard a game they had not started (25 Sep 2026). The page marks such a frame
  // with #og-hold in its src, and this starts silent before a single game script runs;
  // the parent's mute message on Play is what makes it audible. A postMessage alone was
  // too late: the first one can only be sent once the document exists, and a game that
  // plays on its first script has been heard by then. The fragment is removed at once so
  // the game never sees it, and a fragment never reaches the server or a cache key.
  let muted = typeof location !== 'undefined' && location.hash === '#og-hold';
  if (muted) {
    try { history.replaceState(history.state, '', location.pathname + location.search); } catch { /* A sandbox may refuse; the game then sees a fragment it can ignore. */ }
  }
  // THE PLAYER'S VOLUME, 0 to 1, set by the page's slider and by nothing else
  // (5 Nov 2026: the speaker opens a slider instead of muting). It scales the master gain
  // below and every media element's own volume; the game's levels underneath are left as
  // the game set them. It starts at 1 because the page sends the person's level on load,
  // on its document probe and on ready, and a page that never sends one (the embed shell,
  // an older page) should hear the game as it always did.
  //
  // The page says 0 as a mute as well, ahead of this message's arrival or not, so a host
  // built before this message existed, which a derived tree carries in its own
  // /_og/host.js, mutes at 0 and plays at full volume above it. That is the whole of the
  // compatibility story, and the reason the two messages stay separate.
  let level = 1;
  // Whether the page has said Play (the 'play' message), which a page of the game's own is
  // told along with the mute and the level.
  let played = false;
  // A page the game framed starts with its parent's sound, read from the parent's runtime and
  // not asked for, for the reason #og-hold is a fragment: an answer by message comes after this
  // page's first script, and a title page that starts its music there would be heard under the
  // poster (FRAMES OF THE GAME'S OWN, below). A parent with no runtime to read leaves the page
  // as it always was.
  if (fromParent) { muted = muted || fromParent.muted; level = fromParent.level; played = fromParent.played; }
  const silent = () => muted || level === 0;
  const outputs = new Map();
  // A FUNCTION THIS PUTS IN PLACE OF A BROWSER'S OWN SHOULD PASS FOR IT. The script is in
  // every uploaded game, ahead of the game's first line, and a game is entitled to look at
  // what it was handed: engines and their loaders read a function's name, its length or its
  // source to decide what a browser supports, and this has no way to know which ones do.
  // So each replacement below takes the native's name and length, and
  // Function.prototype.toString answers for it with the native's source. That one answer
  // is the part a wrapper cannot give itself: a Proxy reports "function () { [native
  // code] }", without its name, and a plain function reports this file. toString is
  // itself replaced to do it, so it is entered in the same table and answers as itself.
  // browser/audio-runtime.test.mts compares all of it with a document this script never
  // ran in. Known and left: createElement and createElementNS are own properties of
  // document rather than of Document.prototype, and a same-origin child frame has its own
  // untouched toString and Audio.
  //
  // Reflect.apply and WeakMap's get are kept now, because a game that wraps either in
  // something that turns a function into a string would otherwise make every toString in
  // the page recurse until the stack ran out.
  const natives = new WeakMap();
  const nativeToString = Function.prototype.toString;
  const apply = Reflect.apply;
  const lookup = WeakMap.prototype.get;
  const toString = new Proxy(nativeToString, {
    apply(target, self, args) { return apply(target, apply(lookup, natives, [self]) ?? self, args); }
  });
  // A stand-in realm can lack the native (a test's muted is a plain field, not an
  // accessor), and a throw here would take the parent handshake below down with it.
  const passFor = (replacement, native) => {
    if (typeof native !== 'function') return replacement;
    natives.set(replacement, native);
    for (const key of ['name', 'length']) {
      const own = Object.getOwnPropertyDescriptor(native, key);
      if (own) Object.defineProperty(replacement, key, own);
    }
    return replacement;
  };
  natives.set(toString, nativeToString);
  Function.prototype.toString = toString;
  // The scroll guard's attachShadow went in above, before this table existed, and passes
  // for the native the same way. Nothing a game runs can come between the two.
  if (nativeAttachShadow) passFor(Element.prototype.attachShadow, nativeAttachShadow);
  // And the FontFace stand-in, as a constructor whose name and length are the native's already.
  if (fontFaceStandIn) natives.set(fontFaceStandIn, nativeFontFace);
  // The same for the paint reading's transferControlToOffscreen, where it was replaced.
  if (canvasProto && typeof nativeHandOff === 'function' && canvasProto.transferControlToOffscreen !== nativeHandOff) passFor(canvasProto.transferControlToOffscreen, nativeHandOff);
  if (canvasProto && probeContext && canvasProto.getContext !== probeContext) passFor(canvasProto.getContext, probeContext);
  const nativeConnect = AudioNode.prototype.connect;
  const nativeDisconnect = AudioNode.prototype.disconnect;
  // Kept for the recorder's frame ordering (RECORD AND INSTANT REPLAY, below), which
  // replaces requestAnimationFrame here, ahead of every game script, passing for the native.
  const nativeRequestFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null;
  const nativeCancelFrame = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null;
  // Which frame's callbacks are running, by its timestamp, which every callback of one frame
  // shares; null between frames. Cleared by a timer, which cannot run until the frame's
  // callbacks have all run. Only kept while a recording session runs (captureTick).
  const nativeSetTimeout = typeof setTimeout === 'function' ? setTimeout : null;
  let inFrame = null;
  let clearing = false;
  // How many frames this document has run callbacks in, so a wait can tell whether the thread
  // was free during it (a decode that holds the thread holds every frame back with it).
  let framesRun = 0;
  // The timestamp of the frame whose game callbacks last ran, so a copy can tell a new
  // painting from the same one it already took (copyFrame's duplicate skip).
  let gameFrameAt = -Infinity;
  // The last frame the game itself asked for, the SDK's own sampler left out: the sampler asks
  // for every frame a display has while it samples, so by gameFrameAt a game drawing 30 a
  // second read as 60 for as long as a sample ran (Greptile on #2711). Read by the recording's
  // count of the game's frames (captureFrame) and nothing else.
  let gameDrewAt = -Infinity;
  const markFrame = (time) => {
    if (time !== inFrame) framesRun++;
    inFrame = time;
    if (clearing || !nativeSetTimeout) return;
    clearing = true;
    nativeSetTimeout(() => { inFrame = null; clearing = false; }, 0);
  };
  let captureTick = null;
  const queueCapture = (run) => {
    if (captureTick) nativeCancelFrame.call(globalThis, captureTick.id);
    const tick = { run: run, id: 0, queuedDuring: inFrame };
    tick.id = nativeRequestFrame.call(globalThis, (time) => { markFrame(time); if (captureTick === tick) captureTick = null; run(time); });
    captureTick = tick;
  };
  // EVERY GAME'S OWN FRAME RATE (28 Nov 2026). For windowMs, once every intervalMs while the
  // tab is visible and the frame on screen, each frame in which the game ran an animation
  // callback is counted here, by the timestamp every callback of one frame shares, and the
  // window goes to the page, which reports it as host_frame_rate (limits.analytics.frameRate).
  // That covers every game, with or without the SDK, so the platform can see which games miss
  // 60 and on what screens and machines. Windows open and close on the game's own requests for
  // a frame, so the sampler holds no timer, and a game that asks for none is never measured
  // (nor is one paced by a timer or drawn from a worker: framesMin). Only a callback asked for
  // during a window is wrapped, and it counts only while its window is open; outside one the
  // call passes straight through, as it always did. The numbers come from the game's own
  // document, which can change them, so they are its claim and decide nothing.
  const fr = __OG_FRAME_RATE__;
  const sampleClock = typeof performance === 'object' && performance && typeof performance.now === 'function' ? performance.now.bind(performance) : null;
  let sampling = false;
  let spoiled = false;
  let nextSampleAt = fr.windowMs;
  let sampleEndsAt = 0;
  let tallied = 0;
  let tallyFirst = 0;
  let tallyLast = 0;
  let tallyGaps = [];
  // A cross-origin frame scrolled out of view is throttled by the browser while its tab still
  // says visible; a window it spent any of out of view measured the throttle, not the game.
  let offscreen = false;
  const tallyFrame = (time) => {
    if (tallied && time === tallyLast) return;
    if (tallied) tallyGaps.push(time - tallyLast); else tallyFirst = time;
    tallyLast = time;
    tallied++;
  };
  const roundTo = (value, places) => Math.round(value * places) / places;
  // What the game draws on: the canvas with the most pixels behind it, its size in megapixels,
  // and how many of its pixels there are to each CSS pixel shown, beside the screen's own ratio,
  // so a slow game drawing at three times the pixels it needs can be told from one that is slow
  // at any size. Read once a window, as it ends.
  const describeCanvas = (message) => {
    let largest = null;
    let area = 0;
    try {
      for (const canvas of document.getElementsByTagName('canvas')) {
        const size = canvas.width * canvas.height;
        if (size > area) { area = size; largest = canvas; }
      }
      if (!largest || area / 1e6 > fr.megapixelsMax) return;
      message.canvasMp = roundTo(area / 1e6, 100);
      const shown = largest.clientWidth * largest.clientHeight;
      if (shown > 0) message.canvasScale = roundTo(Math.min(fr.pixelRatioMax, Math.sqrt(area / shown)), 100);
    } catch { /* No answer: the rate goes without it. */ }
  };
  // A game that froze across the window's end (a map load) asks for its next frame only once
  // the freeze is over, so the time since its last counted frame is part of the window too:
  // without it, five smooth seconds and then ten frozen ones read as 60.
  const endSample = (now) => {
    sampling = false;
    const frames = tallied;
    const gaps = tallyGaps;
    let span = tallyLast - tallyFirst;
    if (frames && now - tallyLast > 100) { gaps.push(now - tallyLast); span = now - tallyFirst; }
    if (spoiled || offscreen || !documentParent || document.visibilityState === 'hidden' || frames < fr.framesMin || span <= 0) return;
    gaps.sort((x, y) => x - y);
    const slow = gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * 0.95))];
    const message = { og: 1, type: 'frames', fps: roundTo(Math.min(fr.fpsMax, gaps.length * 1000 / span), 10), lowFps: roundTo(Math.min(fr.fpsMax, 1000 / slow), 10) };
    const ratio = Number(globalThis.devicePixelRatio);
    if (ratio > 0 && ratio <= fr.pixelRatioMax) message.pixelRatio = roundTo(ratio, 100);
    describeCanvas(message);
    const cores = Number(navigator.hardwareConcurrency);
    if (Number.isInteger(cores) && cores > 0) message.cores = Math.min(fr.coresMax, cores);
    try { host.postMessage(message, documentParent); } catch { /* The parent went first. */ }
  };
  const startSample = (now) => {
    nextSampleAt = now + fr.intervalMs;
    if (!documentParent || offscreen || document.visibilityState === 'hidden') { nextSampleAt = now + fr.windowMs; return; }
    sampling = true;
    spoiled = false;
    sampleEndsAt = now + fr.windowMs;
    tallied = 0;
    tallyFirst = 0;
    tallyLast = 0;
    tallyGaps = [];
  };
  // On each request the game makes for a frame: the window opens when one is due and closes
  // once it has run its length.
  const sampleTick = () => {
    if (!sampleClock) return;
    const now = sampleClock();
    if (!sampling) { if (now >= nextSampleAt) startSample(now); }
    else if (now >= sampleEndsAt) endSample(now);
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') spoiled = true; });
  try {
    if (ViewObserver && document.documentElement) {
      // A root with no area (every child positioned, as some engine templates are) sits on the
      // frame's top edge and reads as out of view once the page scrolls a little, so it says
      // nothing either way.
      new ViewObserver((entries) => {
        for (const entry of entries) {
          const box = entry.boundingClientRect;
          offscreen = !entry.isIntersecting && box.width * box.height > 0;
          if (offscreen) spoiled = true;
        }
      }).observe(document.documentElement);
    }
  } catch { /* No observer: the tab's visibility alone decides. */ }
  // The SDK samples the browser's frame cadence itself, one play in ten, with a loop of its own
  // through this same requestAnimationFrame: counted, it would read a game drawing at 30 as 60.
  // Its callback names the event it reports, which no game's would, so it is known by that,
  // read once for each function.
  const measuring = new WeakMap();
  const isSdkSampler = (callback) => {
    let known = measuring.get(callback);
    if (known === undefined) {
      try { const source = nativeToString.call(callback); known = source.includes('runtime_performance') && source.includes('sampleWindowMs'); } catch { known = false; }
      measuring.set(callback, known);
    }
    return known;
  };
  const counted = (callback) => isSdkSampler(callback) ? callback : (time) => { gameFrameAt = time; if (sampling) tallyFrame(time); return callback(time); };
  if (nativeRequestFrame && nativeCancelFrame) {
    globalThis.requestAnimationFrame = passFor(function requestAnimationFrame(callback) {
      if (typeof callback === 'function') sampleTick();
      if (!captureTick || typeof callback !== 'function') return nativeRequestFrame.call(globalThis, sampling && typeof callback === 'function' ? counted(callback) : callback);
      const own = !isSdkSampler(callback);
      const sampled = sampling && own;
      const id = nativeRequestFrame.call(globalThis, (time) => { markFrame(time); gameFrameAt = time; if (own) gameDrewAt = time; if (sampled && sampling) tallyFrame(time); return callback(time); });
      // The game's callback is due next frame. So is the capture if it was queued between
      // frames or during this one; then it moves behind the game's. A capture queued before
      // this frame began is due in this frame, after the game's callback, and stays.
      if (inFrame === null || captureTick.queuedDuring === inFrame) queueCapture(captureTick.run);
      return id;
    }, nativeRequestFrame);
  }
  // THE RECORDER'S EAR, BEFORE THE PLAYER'S VOLUME. Everything the game sends to the
  // speakers is also sent to one gain per context that reaches nothing: a recording taps it
  // (RECORD AND INSTANT REPLAY, below), so a clip sounds like the game whatever the slider
  // or the mute says, and no change of either is undone after the fact. Until a recording
  // attaches a tap, nothing pulls on it, so a browser does no work for it.
  const tapInputs = new Map();
  const tapInputFor = (context) => {
    let input = tapInputs.get(context);
    if (!input) {
      input = context.createGain();
      tapInputs.set(context, input);
      context.addEventListener('statechange', () => { if (context.state === 'closed') tapInputs.delete(context); });
    }
    return input;
  };
  const outputFor = (destination) => {
    let output = outputs.get(destination);
    if (!output) {
      const context = destination.context;
      output = context.createGain();
      output.gain.value = silent() ? 0 : level;
      nativeConnect.call(output, destination);
      outputs.set(destination, output);
      context.addEventListener('statechange', () => { if (context.state === 'closed') outputs.delete(destination); });
      unlockLater(context);
    }
    return output;
  };
  // AUDIO THAT WAS STARTED BEFORE ANYBODY PRESSED ANYTHING. A browser starts an
  // AudioContext suspended when it is made before a gesture, and SDL, OpenAL, miniaudio
  // and most engines compiled with Emscripten make theirs while booting, under the poster.
  // Some of them resume it on a click of their own and many never do, so the game plays
  // silent for good. So every context that reaches the speakers through the connect
  // above, and has never run, is resumed here on the first trusted press or key in this
  // document, or when the page says Play (ParentPlayMessage: the press on the page is a
  // gesture, and allow="autoplay" lets this frame use it). Never while the page has the
  // game muted: that waits for the unmute, so a held frame stays silent. A context that
  // has run once and that the game then paused itself stays paused.
  // One the game made before a gesture and keeps suspended on purpose, until its own
  // Start screen say, is resumed by the first press all the same: engines that suspend
  // theirs while booting and never resume it would be silent for good otherwise.
  //
  // AND AUDIO THE PHONE STOPPED. iOS interrupts a page's contexts when the
  // screen locks, a call comes in or another app takes the speakers. It gives some of them
  // back and leaves the rest 'interrupted', or 'suspended' with nobody having asked, and
  // most games look for 'suspended' alone and only once, so their sound went for good in
  // the middle of a match. So a context that has run and then stopped is resumed on the
  // next press, and as the page comes back into view, unless the game suspended it
  // itself: rested holds those, from the game's own suspend() until its own resume().
  // resume() is called again even when the game's is still waiting, because iOS leaves
  // one made outside a press waiting for ever and a second one inside a press settles both.
  //
  // A game is told 'suspended' where iOS says 'interrupted'. A game that rests its sound as
  // the page is hidden is then interrupted by the same lock, and wakes it with
  // if (state === 'suspended') resume(), which never ran: this could not tell that from a
  // game still paused, so the sound stayed off. The two mean the same to a game, that
  // nothing is heard until resume().
  const neverRan = new Set();
  const heard = new Set();
  const rested = new WeakSet();
  const nativeResume = typeof AudioContext === 'function' ? AudioContext.prototype.resume : undefined;
  const nativeSuspend = typeof AudioContext === 'function' ? AudioContext.prototype.suspend : undefined;
  const nativeState = typeof BaseAudioContext === 'function' ? Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state') : undefined;
  if (nativeState?.get && nativeState.configurable) {
    Object.defineProperty(BaseAudioContext.prototype, 'state', {
      ...nativeState,
      get: passFor(function() { const now = nativeState.get.call(this); return now === 'interrupted' ? 'suspended' : now; }, nativeState.get)
    });
  }
  if (nativeResume && nativeSuspend) {
    AudioContext.prototype.resume = passFor(function() { rested.delete(this); return nativeResume.call(this); }, nativeResume);
    AudioContext.prototype.suspend = passFor(function() { rested.add(this); return nativeSuspend.call(this); }, nativeSuspend);
  }
  let audioUnlocked = played;
  const unlockAudio = () => {
    if (!audioUnlocked || silent()) return;
    for (const context of heard) {
      if (context.state === 'running' || context.state === 'closed' || (rested.has(context) && !neverRan.has(context))) continue;
      try { context.resume().catch(() => {}); } catch { /* A closed context throws; its statechange removes it. */ }
    }
  };
  // NOT ONLY ON THE NEXT PRESS. A context that has run may be resumed without one, so a stop
  // nobody asked for is answered at once and again over the next few seconds: a call, Siri or
  // a headset going away ends on its own, and a player steering with a thumb already down makes
  // no new press for a long while. Each try does nothing when the sound is back, the game
  // paused it, or the page is hidden.
  const RETURN_MS = [250, 1000, 3000, 8000];
  // One round of tries at a time, however many contexts stopped, and never for a stop this
  // script made itself (restarting, below): that would answer each round with four more.
  let returning = 0;
  const restarting = new WeakSet();
  const bringBack = () => {
    if (returning) return;
    returning = RETURN_MS.length;
    for (const wait of RETURN_MS) setTimeout(() => { returning--; backInView(); }, wait);
  };
  const unlockLater = (context) => {
    heard.add(context);
    if (context.state !== 'running') neverRan.add(context);
    context.addEventListener('statechange', () => {
      if (context.state === 'running') neverRan.delete(context);
      else if (context.state === 'closed') { neverRan.delete(context); heard.delete(context); }
      else if (!neverRan.has(context) && !rested.has(context) && !restarting.has(context)) bringBack();
    });
    unlockAudio();
  };
  // RUNNING, AND SILENT. After an interruption iOS can say 'running' over a context whose clock
  // has stopped, and resume() does nothing to one that is running already. Stopped and started
  // again by this script it plays. Only in Safari, which is what has navigator.audioSession, and
  // only when the clock has not moved at all across CLOCK_MS.
  const phoneSession = typeof navigator === 'object' && Boolean(navigator.audioSession);
  const CLOCK_MS = 400;
  const clocks = new WeakSet();
  const startStoppedClocks = () => {
    if (!phoneSession || !nativeSuspend || !nativeResume || silent()) return;
    for (const context of heard) {
      if (context.state !== 'running' || clocks.has(context)) continue;
      const at = context.currentTime;
      clocks.add(context);
      setTimeout(() => {
        clocks.delete(context);
        if (context.state !== 'running' || context.currentTime !== at || rested.has(context) || document.visibilityState !== 'visible') return;
        // Its statechange is a task after the promise, so the mark outlives both.
        const restarted = () => setTimeout(() => restarting.delete(context), CLOCK_MS);
        restarting.add(context);
        try { nativeSuspend.call(context).then(() => rested.has(context) ? undefined : nativeResume.call(context)).then(restarted, restarted); } catch { restarted(); }
      }, CLOCK_MS);
    }
  };
  const backInView = () => { if (document.visibilityState === 'visible') { unlockAudio(); startStoppedClocks(); } };
  document.addEventListener('visibilitychange', backInView);
  // VOICE ON AN IPHONE. The page asks for a video's treatment of the game's sound, so the ring
  // switch does not mute it (use-touch-stage.ts), and while that is set WebKit refuses the
  // microphone outright. A frame that may have the microphone may also change the setting, so
  // a game asking to hear the player moves it to the one that plays and records. It is moved
  // whatever the frame reads there, which need not be what the page set, and put back if the
  // player says no.
  const nativeCapture = typeof MediaDevices === 'function' ? MediaDevices.prototype.getUserMedia : undefined;
  if (nativeCapture) {
    MediaDevices.prototype.getUserMedia = passFor(function(...args) {
      let putBack = null;
      try {
        const session = navigator.audioSession;
        const was = session && session.type;
        if (args[0] && args[0].audio && session && was !== 'play-and-record') {
          session.type = 'play-and-record';
          putBack = () => { try { session.type = was; } catch { /* Read-only here. */ } };
        }
      } catch { /* The browser answers the request as it would have. */ }
      const answer = apply(nativeCapture, this, args);
      if (putBack && answer && typeof answer.then === 'function') answer.then(undefined, putBack);
      return answer;
    }, nativeCapture);
  }
  const onGesture = (event) => {
    if (!event.isTrusted) return;
    audioUnlocked = true;
    unlockAudio();
    startStoppedClocks();
    if (event.type !== 'pointerdown') freeElements();
  };
  // The events that grant a gesture. Capture, so the resume happens inside the press
  // even when the game stops the event from reaching anything else. A finger going down
  // grants none, and click is the one every browser agrees does.
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click']) addEventListener(type, onGesture, { capture: true, passive: true });
  AudioNode.prototype.connect = passFor(function(destination, ...args) {
    // Offline rendering creates buffers rather than speaker output. Muting that
    // graph would permanently bake silence into assets generated during mute.
    const realtime = destination instanceof AudioDestinationNode &&
      !(typeof OfflineAudioContext !== 'undefined' && destination.context instanceof OfflineAudioContext);
    const actual = realtime ? outputFor(destination) : destination;
    const result = nativeConnect.call(this, actual, ...args);
    // The same output to the recorder's ear. A failure here is the recorder's alone and
    // never the game's connect, which has already happened.
    if (realtime) { try { nativeConnect.call(this, tapInputFor(destination.context), ...args); } catch { /* Not recorded. */ } }
    return result === actual ? destination : result;
  }, nativeConnect);
  AudioNode.prototype.disconnect = passFor(function(...args) {
    if (outputs.has(args[0])) {
      const input = tapInputs.get(args[0].context);
      if (input) { try { nativeDisconnect.call(this, input, ...args.slice(1)); } catch { /* Was never fanned out. */ } }
      args[0] = outputs.get(args[0]);
    }
    return nativeDisconnect.apply(this, args);
  }, nativeDisconnect);
  const media = new Set();
  const desired = new WeakMap();
  const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
  // An element's volume is the game's own level times the player's. The game reads back
  // the level it set, not the product, because a fade written as volume -= 0.05 against
  // the product would compound the player's level into every step of it.
  //
  // Not for an element the game has routed into Web Audio: its sound reaches the
  // speakers through the master gain, which already carries the level, and scaling the
  // element as well would apply it twice wherever the browser lets an element's volume
  // reach its source node.
  const volumeDescriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume');
  const ownVolume = new WeakMap();
  const routed = new WeakSet();
  // What this script last wrote to each element, so a change it did not make, the
  // person moving a <video controls> slider, can be told apart and kept (below).
  const written = new WeakMap();
  // ONE NATIVE WRITE PER ASSIGNMENT. A game's volume is checked and normalised on a
  // detached element of this script's own, which throws exactly as the element would, and
  // only the product reaches the game's element. Writing the raw value first fired a
  // volumechange per step, three for one assignment, and a game that sets its volume
  // again on volumechange spun on them for ever once the level was below 1 (code review,
  // 5 Nov 2026).
  const scratch = volumeDescriptor?.set ? (() => { try { return document.createElement('audio'); } catch { return null; } })() : null;
  const applyVolume = (element) => {
    if (!volumeDescriptor?.set || !ownVolume.has(element)) return;
    try {
      volumeDescriptor.set.call(element, ownVolume.get(element) * (routed.has(element) ? 1 : level));
      written.set(element, volumeDescriptor.get.call(element));
    } catch { /* A detached stand-in; nothing to scale. */ }
  };
  const track = (element) => {
    if (!desired.has(element)) {
      desired.set(element, descriptor.get.call(element));
      media.add(new WeakRef(element));
    }
    if (volumeDescriptor?.get && !ownVolume.has(element)) ownVolume.set(element, volumeDescriptor.get.call(element));
    descriptor.set.call(element, silent() || desired.get(element));
    applyVolume(element);
  };
  // A recording's copy of an element is taken before the element's own volume and mute
  // (SOUND FROM <audio> AND <video>, below), so the game's level for it is set again on the
  // recording's side. Told here the moment the game or the person changes it, so a fade or a
  // mute lands in the clip when the player heard it, not up to a second later at the
  // recorder's next look (Greptile on opengamehq/opengame#29, #2289).
  let heardLevel = null;
  const levelChanged = (element) => {
    if (heardLevel) { try { heardLevel(element); } catch { /* The recording's loss, never the game's. */ } }
  };
  Object.defineProperty(HTMLMediaElement.prototype, 'muted', {
    ...descriptor,
    set: passFor(function(value) { track(this); desired.set(this, !!value); descriptor.set.call(this, silent() || !!value); levelChanged(this); }, descriptor?.set)
  });
  if (volumeDescriptor?.get && volumeDescriptor.set) {
    Object.defineProperty(HTMLMediaElement.prototype, 'volume', {
      ...volumeDescriptor,
      get: passFor(function() { return ownVolume.has(this) ? ownVolume.get(this) : volumeDescriptor.get.call(this); }, volumeDescriptor.get),
      set: passFor(function(value) {
        const check = scratch || this;
        volumeDescriptor.set.call(check, value);
        ownVolume.set(this, volumeDescriptor.get.call(check));
        track(this);
        levelChanged(this);
      }, volumeDescriptor.set)
    });
    // A change nobody here made is the person's, through the element's own controls, and
    // becomes the game's level, so the next play() or slider move does not snap it back.
    // Capture on the window, since volumechange does not bubble; a detached element has
    // no controls to move.
    addEventListener('volumechange', (event) => {
      const element = event.target;
      if (!event.isTrusted || !(element instanceof HTMLMediaElement) || !ownVolume.has(element)) return;
      const now = volumeDescriptor.get.call(element);
      if (now === written.get(element)) return;
      written.set(element, now);
      const scale = routed.has(element) ? 1 : level;
      if (scale > 0) ownVolume.set(element, Math.min(1, now / scale));
      levelChanged(element);
    }, true);
  }
  // Both ways a game routes an element into Web Audio. The element goes back to its own
  // level, and the master gain on the graph carries the player's from then on.
  const route = (element) => {
    if (!(element instanceof HTMLMediaElement)) return;
    routed.add(element);
    track(element);
  };
  const nativeSource = typeof AudioContext === 'function' ? AudioContext.prototype.createMediaElementSource : undefined;
  if (nativeSource) {
    AudioContext.prototype.createMediaElementSource = passFor(function(element, ...args) {
      const node = nativeSource.call(this, element, ...args);
      route(element);
      return node;
    }, nativeSource);
  }
  if (typeof MediaElementAudioSourceNode === 'function') {
    const NativeSourceNode = MediaElementAudioSourceNode;
    // The element is read from the node the browser made, not from the game's options a
    // second time: a getter there could name one element to the browser and another here,
    // and the other would then escape the level (security review, 5 Nov 2026).
    const mediaElement = Object.getOwnPropertyDescriptor(NativeSourceNode.prototype, 'mediaElement')?.get;
    const sourceNode = new Proxy(NativeSourceNode, {
      construct(target, args, newTarget) {
        const node = Reflect.construct(target, args, newTarget);
        if (mediaElement) route(mediaElement.call(node));
        return node;
      }
    });
    natives.set(sourceNode, NativeSourceNode);
    globalThis.MediaElementAudioSourceNode = sourceNode;
  }
  // Detached autoplay elements need tracking before playback; neither a document
  // observer nor a play() override sees new Audio(url) with autoplay enabled. A Proxy
  // forwards prototype, name, length, instanceof and subclassing without restating any of
  // them: a subclass's super() arrives here with the subclass as newTarget, and passing it
  // on is what gives the element the subclass's prototype. Only the source needs the
  // table above.
  //
  // On 28 Oct 2026 this Proxy was blamed for World at War sticking at "Entering game 99%",
  // because removing it let one local run through. It was not the cause: a trap on every
  // operation recorded the game never touching Audio at all, and the same bundle stuck
  // with no host script whatsoever once its load was slow. One run per variant could not
  // tell a load-sensitive stall from this line. Look there before blaming this again.
  if (typeof Audio === 'function') {
    const NativeAudio = Audio;
    const audio = new Proxy(NativeAudio, {
      construct(target, args, newTarget) {
        const element = Reflect.construct(target, args, newTarget);
        track(element);
        return element;
      }
    });
    natives.set(audio, NativeAudio);
    globalThis.Audio = audio;
  }
  for (const name of ['createElement', 'createElementNS']) {
    const nativeCreate = document[name];
    if (!nativeCreate) continue;
    document[name] = passFor(function(...args) {
      const element = nativeCreate.apply(this, args);
      if (element instanceof HTMLMediaElement) track(element);
      return element;
    }, nativeCreate);
  }
  const nativePlay = HTMLMediaElement.prototype.play;
  // A recording hears a media element from its first play (SOUND FROM <audio> AND <video>,
  // below), so a gunshot shorter than the recorder's once-a-second look is not missed.
  let heardPlay = null;
  // AN IPHONE ASKS FOR A PRESS FOR EACH <audio>, not one for the page: every element plays only
  // once it has been touched by script inside a press, and a game that starts its music or a
  // shot from its own loop, as nearly all do, is refused with NotAllowedError. Setting muted
  // inside a press counts as that touch (WebKit's setMutedInternal), so each press frees every
  // element the game has made, by turning mute over and back in one step, which nobody can
  // hear. It is done once an element, and only in Safari.
  //
  // What was refused before the press is started then, if it is still wanted: music and
  // ambience, which loop or are long. A short sound's moment has gone, and a pause() from
  // the game since says it is not wanted.
  const LONG_S = 5;
  const REFUSED_MAX = 32;
  const freed = new WeakSet();
  const refused = new Set();
  const freeElements = () => {
    if (phoneSession) for (const reference of media) {
      const element = reference.deref();
      if (!element || freed.has(element)) continue;
      freed.add(element);
      try { const now = descriptor.get.call(element); descriptor.set.call(element, !now); descriptor.set.call(element, now); } catch { /* A stand-in element. */ }
    }
    startRefused();
  };
  // Also when the page says Play. That press was on the page, which allow="autoplay" makes this
  // frame's too in Chromium and Firefox. WebKit counts no press but one in here, so it refuses
  // again, and what it refuses is kept for that one.
  const keepRefused = (element, error) => {
    if (error && error.name === 'NotAllowedError' && element.paused && refused.size < REFUSED_MAX) refused.add(element);
  };
  const startRefused = () => {
    if (silent()) return;
    for (const element of [...refused]) {
      refused.delete(element);
      if (!element.paused || !(element.loop || !(element.duration <= LONG_S))) continue;
      try { nativePlay.call(element).catch((error) => keepRefused(element, error)); } catch { /* Nothing to play any more. */ }
    }
  };
  HTMLMediaElement.prototype.play = passFor(function(...args) {
    track(this);
    if (heardPlay) { try { heardPlay(this); } catch { /* The recording's loss, never the game's. */ } }
    refused.delete(this);
    const answer = nativePlay.apply(this, args);
    if (answer && typeof answer.then === 'function') answer.then(undefined, (error) => keepRefused(this, error));
    return answer;
  }, nativePlay);
  const nativePause = HTMLMediaElement.prototype.pause;
  if (nativePause) HTMLMediaElement.prototype.pause = passFor(function(...args) { refused.delete(this); return nativePause.apply(this, args); }, nativePause);
  const scan = () => document.querySelectorAll('audio,video').forEach(track);
  new MutationObserver(scan).observe(document, { childList: true, subtree: true });
  scan();

  // FULLSCREEN THROUGH THE PAGE. This frame is never allowed fullscreen itself
  // (the page's FrameFullscreenMessage says why), and a game
  // that asks the browser directly, which is what Emscripten, SDL, raylib, Godot and
  // Unity all do, is refused and stays small. So a request made here, with a live
  // gesture, becomes the platform's own fullscreen message, and the page fullscreens its
  // stage with the gesture that propagated up to it. Without a gesture it is refused
  // here exactly as the browser would refuse it, so a game cannot spend one it lacks.
  //
  // document.fullscreenEnabled answers true while a request can be passed on, because
  // Emscripten's html5 library, and SDL2 through it, never call requestFullscreen when
  // it is false: that check is the whole reason their fullscreen did nothing here. The
  // promise settles when the page reports the stage's state, as the native one settles
  // on the change. document.fullscreenElement stays null, because the element that went
  // fullscreen is the page's; a game that wants the state reads the SDK's fullscreen
  // event. Leaving is not passed on: protocol.ts says why there is no message for it,
  // and exitFullscreen keeps its native answer, which is that nothing here is fullscreen.
  //
  // ONLY ONCE THE PAGE HAS SAID IT TAKES THEM. Not every parent on the list does: the
  // embed shell has no stage to fullscreen and its own frame is not allowed fullscreen
  // either. The first version handed requests to any parent that had said anything, so
  // in the embed SDL games answered fullscreenEnabled true, sized their canvas for the
  // screen, waited out a request nobody would ever serve and snapped back two seconds
  // later. So a page that takes them says so ('fullscreen-available',
  // ParentFullscreenAvailableMessage in protocol.ts), and until then every answer here is
  // the browser's own: in a frame without the permission, false, and a request refused
  // at once, which is what the engine expects of a frame it cannot fullscreen.
  //
  // Each change of the stage is announced here as a fullscreenchange on the document,
  // which is the browser's own signal to read the state again. Emscripten's html5
  // library resizes the canvas to the screen when it asks, and puts it back only on that
  // event; without it, SDL drew a 640 by 400 game into the corner of a screen-sized
  // canvas, in and out of fullscreen, measured on 5 Nov 2026. On the event it
  // reads fullscreenElement, finds this document has none, and restores the canvas, which
  // the frame then scales with the stage. That is the truth for this document, so an
  // engine reading it is not misled; one that tracks fullscreen by its own flag sees it
  // as left, and asking again while the stage is fullscreen resolves at once.
  //
  // At the top level (a game opened outside OpenGame) or in a frame that is allowed
  // fullscreen, every call goes to the browser as before.
  //
  // The page answers every request it is handed with the stage's state once its own
  // attempt settles (use-frame-bridge.ts): true when the stage is fullscreen, false when
  // the browser refused, as iPhone Safari always does for anything but a video. A false
  // answer refuses the promise at once and fires fullscreenerror at the element that
  // asked, as the browser does, and then a fullscreenchange, so an engine that resized
  // its canvas before asking puts it back. FULLSCREEN_WAIT_MS is only for a page that
  // never answers, such as one built before the answer existed.
  const FULLSCREEN_WAIT_MS = 2000;
  let pageFullscreen = Boolean(fromParent && fromParent.active);
  // The origin of the page that said it takes fullscreen requests, and nobody else. In a page
  // the game framed, the game's own page, once that page has been told so (FRAMES OF THE GAME'S
  // OWN): its runtime passes the request on with the same checks as its own.
  let fullscreenParent = fromParent && fromParent.fullscreen ? ownOrigin : null;
  const fullscreenWaits = new Set();
  // A stand-in realm can lack Document or Element, as it can lack the natives above.
  const documents = typeof Document === 'function' ? Document.prototype : {};
  const elements = typeof Element === 'function' ? Element.prototype : {};
  const nativeEnabled = Object.getOwnPropertyDescriptor(documents, 'fullscreenEnabled');
  const nativeWebkitEnabled = Object.getOwnPropertyDescriptor(documents, 'webkitFullscreenEnabled');
  const nativeRequest = elements.requestFullscreen;
  const nativeWebkit = elements.webkitRequestFullscreen;
  const framed = () => { try { return window.top !== window; } catch { return true; } };
  const handBack = () => fullscreenParent !== null && framed() && !(nativeEnabled?.get?.call(document) || nativeWebkitEnabled?.get?.call(document));
  const askPage = () => {
    const activation = typeof navigator === 'object' ? navigator.userActivation : undefined;
    if (activation && !activation.isActive) return false;
    if (ownParent) { try { host.postMessage({ ogFrame: 1, type: 'fullscreen' }, ownOrigin); } catch { return false; } return true; }
    try { host.postMessage({ og: 1, type: 'fullscreen' }, fullscreenParent); } catch { return false; }
    return true;
  };
  const refusal = () => new TypeError('Permissions check failed');
  const dispatch = (target, types) => {
    for (const type of types) {
      try { target.dispatchEvent(new Event(type, { bubbles: true, composed: true })); } catch { /* A stand-in realm has no Event. */ }
    }
  };
  // Bubbling, as the browser's own does, so a listener on window hears it too.
  const announce = () => dispatch(document, nativeWebkit ? ['fullscreenchange', 'webkitfullscreenchange'] : ['fullscreenchange']);
  // At the element that asked, as the browser fires it, and so at the document too while
  // that element is in it.
  const announceError = (element) => dispatch(element && element.isConnected ? element : document,
    nativeWebkit ? ['fullscreenerror', 'webkitfullscreenerror'] : ['fullscreenerror']);
  // In a task of their own, as the browser fires its events after the promise settles,
  // so a game that reads the outcome from either sees the same order it would natively.
  const announceSoon = () => setTimeout(announce, 0);
  const refusedSoon = (element) => setTimeout(() => { announceError(element); announce(); }, 0);
  const settle = (wait, active) => {
    clearTimeout(wait.timer);
    fullscreenWaits.delete(wait);
    if (active) wait.resolve(); else wait.refuse(refusal());
  };
  const handOver = (element) => {
    if (pageFullscreen) { announceSoon(); return Promise.resolve(); }
    if (!askPage()) { refusedSoon(element); return Promise.reject(refusal()); }
    return new Promise((resolve, refuse) => {
      const wait = { resolve, refuse, element, timer: 0 };
      wait.timer = setTimeout(() => { settle(wait, false); refusedSoon(element); }, FULLSCREEN_WAIT_MS);
      fullscreenWaits.add(wait);
    });
  };
  for (const [key, descriptor] of [['fullscreenEnabled', nativeEnabled], ['webkitFullscreenEnabled', nativeWebkitEnabled]]) {
    if (!descriptor?.get) continue;
    Object.defineProperty(documents, key, {
      ...descriptor,
      get: passFor(function() { return descriptor.get.call(this) || (this === document && handBack()); }, descriptor.get),
    });
  }
  if (nativeRequest) {
    elements.requestFullscreen = passFor(function(...args) {
      return handBack() ? handOver(this) : apply(nativeRequest, this, args);
    }, nativeRequest);
  }
  // Safari before 16.4 has only the prefixed call, which returns nothing and reports
  // failure as an event; the hand-back is the same message.
  if (nativeWebkit) {
    elements.webkitRequestFullscreen = passFor(function(...args) {
      if (!handBack()) return apply(nativeWebkit, this, args);
      handOver(this).catch(() => {});
    }, nativeWebkit);
  }
  // A state the page reports, whether a change of its stage or its answer to a request.
  // Announced when it changed, and when it settled a request, since the engine that asked
  // may have resized its canvas and is waiting for the event to read the state again.
  const fullscreenChanged = (active) => {
    const waits = [...fullscreenWaits];
    const changed = active !== pageFullscreen;
    pageFullscreen = active;
    for (const wait of waits) settle(wait, active);
    if (!changed && !waits.length) return;
    setTimeout(() => {
      if (!active) for (const wait of waits) announceError(wait.element);
      if (handBack()) announce();
    }, 0);
  };
  // ESCAPE, TOLD TO THE PAGE. In fullscreen the page hides its strip and locks Escape so a
  // tap reaches the game (use-stage-fullscreen.ts), and a tap of Escape is how the player
  // brings the strip back (since 7 Dec 2026). The key goes to this document, which has the
  // focus, so the page hears nothing unless this says so. One bit, for a trusted press, and
  // passive: the game still gets the key for its own pause menu. Sent whether or not the page
  // has said its stage is fullscreen, because a document that loads while it already is (a
  // game that reloads or changes page mid-fullscreen) is never told, and the page ignores the
  // bit outside fullscreen anyway. A game can forge it, and the most a forged one does is show
  // the page's own strip.
  // In a page the game framed, the key is told to the game's page, which tells it on.
  const tellEscape = () => {
    if (ownParent) { try { host.postMessage({ ogFrame: 1, type: 'escape' }, ownOrigin); } catch { /* The parent went first. */ } return; }
    const to = fullscreenParent || documentParent;
    if (to) { try { host.postMessage({ og: 1, type: 'escape' }, to); } catch { /* The parent went first. */ } }
  };
  // ESCAPE FREES THE MOUSE. A browser lets go of a locked pointer on a tap of Escape by itself,
  // except while a page holds the Escape key, which is what the stage does in fullscreen: then
  // the tap is the game's alone, and a game that leaves the letting go to the browser, as most
  // do, kept the pointer. The page's Show menu came up with no pointer to press it with, and a
  // game that opens its pause menu when the lock ends never opened it.
  // So this lets go, as the browser would have. In a task of its own, once the game has had the
  // key, so a game that reads the lock in its own Escape handler still finds it held. Only a
  // lock held as the key went down: an Escape that closes the game's menu may take the pointer
  // back, and that one is the game's to keep. The natives are kept from before any game script.
  const nativeUnlock = documents.exitPointerLock;
  const lockedElement = Object.getOwnPropertyDescriptor(documents, 'pointerLockElement')?.get;
  const freePointer = () => {
    if (!nativeUnlock || !lockedElement || !nativeSetTimeout || !apply(lockedElement, document, [])) return;
    apply(nativeSetTimeout, globalThis, [() => { apply(nativeUnlock, document, []); }, 0]);
  };
  addEventListener('keydown', event => {
    if (!event.isTrusted || event.key !== 'Escape' || event.repeat) return;
    freePointer();
    tellEscape();
  }, { capture: true, passive: true });

  // SEND SCREENSHOT. The Studio page cannot read this document's pixels, which is the
  // point of serving it from another site, so when the creator asks for a screenshot the
  // page asks here and this draws the game's own canvases and posts the picture back.
  // Nothing crosses that the game could not already post itself: the request carries
  // only an id, and the answer is pixels the game drew. The page treats the answer as
  // the game's claim about what is on screen, because a game can forge it, and the
  // creator sees it before anything is sent.
  //
  // Three natives are kept from before any game script runs. The Studio template's
  // og-platform.js holds the game's animation frames while it rests, and a capture has
  // to be drawn in a frame the game has just rendered: WebGL clears its drawing buffer
  // once the frame is shown unless the game asked to preserve it, so the copy is taken
  // in an animation frame queued after the game's own, before the browser presents it.
  // A game that renders outside requestAnimationFrame can still come back blank, and
  // the answer then says so rather than sending an empty picture.
  const shot = __OG_CAPTURE__;
  const nextFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame.bind(globalThis) : (callback) => setTimeout(callback, 16);
  const makeCanvas = document.createElement.bind(document, 'canvas');
  const HTML_NS = 'http://www.w3.org/1999/xhtml';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const createHtml = document.createElement.bind(document);
  const nativeCreateNS = document.createElementNS;
  const createSvg = (tag) => nativeCreateNS.call(document, SVG_NS, tag);
  const shotId = /^[A-Za-z0-9_-]{16,64}$/;
  let shooting = 0;
  let lastShot = -Infinity;
  const answerShot = (origin, id, body) => {
    try { host.postMessage(Object.assign({ og: 1, type: 'capture', id: id }, body), origin); } catch { /* The page went away. */ }
  };
  // Every element of these kinds in the document and in the shadow roots its hosts hold.
  // An open root declared in markup (<template shadowrootmode>) never went through the
  // patched attachShadow, so it is not in liveRoots: hosts are looked through for one as
  // well, or a canvas in such a root is hidden in the page copy and never drawn live.
  const everywhere = (selector) => {
    const found = [...document.querySelectorAll(selector)];
    const roots = liveRoots();
    const seen = new Set(roots);
    const queue = [document, ...roots];
    for (let at = 0; at < queue.length; at++) {
      for (const element of queue[at].querySelectorAll('*')) {
        const root = element.shadowRoot;
        if (root && !seen.has(root)) { seen.add(root); roots.push(root); queue.push(root); }
      }
    }
    for (const root of roots) found.push(...root.querySelectorAll(selector));
    return found;
  };
  const visibleCanvases = () => {
    const found = [];
    everywhere('canvas').forEach((canvas, order) => {
      const rect = canvas.getBoundingClientRect();
      if (!canvas.width || !canvas.height || rect.width < 1 || rect.height < 1) return;
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) return;
      const style = getComputedStyle(canvas);
      if (style.visibility === 'hidden' || Number(style.opacity) === 0) return;
      found.push({ canvas: canvas, rect: rect, z: Number.parseInt(style.zIndex, 10) || 0, order: order });
    });
    return found.sort((a, b) => a.z - b.z || a.order - b.order);
  };
  const groundOf = () => {
    for (const element of [document.body, document.documentElement]) {
      const colour = element ? getComputedStyle(element).backgroundColor : '';
      if (colour && colour !== 'transparent' && !/^rgba\([^)]*,\s*0\)$/.test(colour)) return colour;
    }
    return '#000';
  };
  // A picture of one colour is a failed capture (a cleared buffer, a canvas not yet
  // drawn), never feedback anybody meant to send. Judged on a 16 by 9 reduction.
  const uniform = (source) => {
    const probe = makeCanvas(); probe.width = 16; probe.height = 9;
    const context = probe.getContext('2d', { willReadFrequently: true });
    context.drawImage(source, 0, 0, 16, 9);
    const pixels = context.getImageData(0, 0, 16, 9).data;
    const low = [255, 255, 255]; const high = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 4) {
      for (let c = 0; c < 3; c++) { low[c] = Math.min(low[c], pixels[i + c]); high[c] = Math.max(high[c], pixels[i + c]); }
    }
    return high.every((value, c) => value - low[c] <= 2);
  };
  const encode = (canvas, quality) => new Promise((resolve) => {
    try { canvas.toBlob(resolve, 'image/jpeg', quality); } catch { resolve(null); }
  });
  // WHAT THE PLAYER SEES, NOT ONLY WHAT THE CANVASES HOLD. Until 5 Oct 2026 this drew the
  // canvases and nothing else, so a game whose HUD is HTML laid over its scene (health
  // panels, a move menu, a message box, a pause button) sent the arena with every word of
  // it missing, and one came back from a playtest to show it. So the page itself is drawn now, the way a
  // browser draws an <img> of an SVG: each visible element is copied with its computed
  // style written onto it, every canvas is replaced by the copy of it taken in the frame
  // the game just rendered, and the whole of it goes into an SVG <foreignObject> that is
  // drawn onto one canvas at the frame's own size. Stacking, transforms and opacity are
  // the browser's own, so a canvas under a HUD or a HUD under a canvas come out as they
  // stand on screen.
  //
  // It reads only this document, and fetches what the page itself shows: from this origin,
  // data: addresses and blob: addresses this origin made, and, since 2 Dec 2026, from another
  // origin where the page has already loaded pictures, fonts or sheets from other origins and
  // that origin lets the file be read (FILES FROM OTHER ORIGINS, below). An image or font
  // the SVG cannot carry inline is left out. The page's own checks on the answer are
  // unchanged, and it still treats the picture as the game's claim, since the game shares
  // this realm and can forge it.
  //
  // One deadline covers the whole drawing, from copying the canvases to decoding the SVG,
  // and one byte budget covers everything carried in it, the copies, the inlined files
  // and the markup itself. Past either, or in a browser that will not read back a canvas
  // with a foreignObject drawn on it, the canvases go alone, which is the picture this
  // sent before. Known gaps, accepted: a font added only through the FontFace API or
  // served from another origin draws in the fallback face; text sitting directly in a
  // scrolled box, rather than in an element inside it, is drawn unscrolled.
  const serialize = (node) => new XMLSerializer().serializeToString(node);
  const SKIPPED = /^(script|style|link|meta|template|noscript|title|base|head|audio|iframe|object|embed|dialog)$/;
  const KEPT_ATTRIBUTES = ['colspan', 'rowspan', 'type', 'dir', 'lang', 'start', 'reversed', 'placeholder'];
  const sameSite = (value) => {
    try {
      const url = new URL(value, document.baseURI);
      if (url.protocol === 'data:') return url.href;
      // A blob: address carries the origin that made it, and only this one's will do.
      return url.origin === location.origin ? url.href : null;
    } catch { return null; }
  };
  // FILES FROM OTHER ORIGINS (2 Dec 2026). The copy carried files from the game's own origin
  // and nothing else, which was all a game could load when that was written. The contract
  // games are served under since 2027-03 lets a page load pictures, fonts and sheets from any
  // https origin, and connect there, and games do: OG Skate's creator portraits come from
  // opengame.io and its textures from a CDN, and any game set in a Google font names a sheet
  // on another origin. In a clip those pictures were blank boxes and that type was in the
  // fallback face, wider or narrower than the game's own, in every line.
  //
  // So a file from another origin is fetched too, the way the page could fetch it itself: no
  // credentials, and only where that origin allows the read (CORS), which is what makes it
  // the page's to copy. Only on a page served under a contract whose connect-src is open to
  // https, which the Worker says as it writes this script in (withGameAudio reads the policy
  // it is serving the page with): under an older contract a page may link a Google font and
  // still be refused the connection, and the refusal would be a policy violation in the
  // game's own console, and in every check that counts those. An address that is refused, or
  // that does not answer within CROSS_WAIT_MS, is not asked for again while the page lives.
  const crossRefused = new Set();
  const CROSS_WAIT_MS = 4000;
  const reachesOut = () => typeof __OG_OUTSIDE__ === 'boolean' ? __OG_OUTSIDE__ : false;
  const isCross = (href) => /^https?:/.test(href) && !href.startsWith(location.origin + '/') && href !== location.origin;
  // An address the copy may carry: this origin's, or another's as above.
  const fetchable = (value) => {
    const own = sameSite(value);
    if (own) return own;
    try {
      const url = new URL(value, document.baseURI);
      if (!/^https?:$/.test(url.protocol) || (location.protocol === 'https:' && url.protocol !== 'https:')) return null;
      return crossRefused.has(url.href) || !reachesOut() ? null : url.href;
    } catch { return null; }
  };
  const asDataUrl = (blob) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
  // Past the byte budget, or past the element cap, the page is too much to carry: its own
  // error, so a page with no canvas is told that rather than told it is still loading.
  const CROWDED = 'too much to carry';
  // A step of a recording's redraw that took longer than domStepMaxMs (refreshDom).
  const SLOW = 'slow';
  const PAUSED = 'paused';
  const UNFILLED = 'parts without pictures';
  const spend = (budget, size) => {
    budget.bytes += size;
    if (budget.bytes > shot.domBytesMax) throw new Error(CROWDED);
  };
  // A file is refused from its declared length, and cut off while it is read, past
  // domSourceBytesMax. Until 5 Oct 2026 it was read whole and measured afterwards, so one large
  // image cost its full download before being dropped. A file carried whole must also fit what
  // is left of the drawing's budget as base64 (room, checked where it is used); a file read to
  // be resampled need not, since only the small copy goes into the drawing (27 Nov 2026: held to
  // room, a large picture shown small was left out, where it can be drawn).
  const room = (job) => Math.floor((shot.domBytesMax - job.bytes) * 3 / 4);
  // The file, or TOO_LARGE once it passes most, or null for no body.
  const TOO_LARGE = 'too large';
  const readCapped = async (response, most) => {
    if (!response.body) return null;
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > most) { try { await response.body.cancel(); } catch { /* Gone already. */ } return TOO_LARGE; }
    const reader = response.body.getReader();
    const parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > most) { try { await reader.cancel(); } catch { /* Gone already. */ } return TOO_LARGE; }
      parts.push(value);
    }
    return new Blob(parts, { type: response.headers.get('content-type') || '' });
  };
  // At most domFetchesAtOnce requests in flight, so a page of a few hundred images does not
  // start a few hundred downloads from one press.
  const queued = (job, work) => new Promise((resolve) => {
    const run = () => {
      job.active++;
      work().catch(() => null).then((value) => {
        job.active--;
        const next = job.queue.shift();
        if (next) next();
        resolve(value);
      });
    };
    if (job.active < shot.domFetchesAtOnce) run(); else job.queue.push(run);
  });
  // One fetch per address per capture, and every use counted against the budget, since
  // each use is another copy in the markup.
  //
  // A recording keeps these between its redraws, so a page's files are fetched and its pictures
  // made once a session rather than once a redraw: a cache keeps its newest entries, up to a
  // count and a size in bytes, and forgets an answer that came back empty (a file cut off
  // mid-read, or refused for want of room in one redraw) so the next may try again. Until 27 Nov
  // 2026 the recording's cache was emptied whenever it passed 24 files, so a page of 30 icons
  // fetched every one of them each redraw.
  const cacheOf = (most, bytes) => { const cache = new Map(); cache.most = most; cache.bytesMax = bytes; cache.sizes = new Map(); cache.bytes = 0; return cache; };
  const forget = (cache, key) => {
    cache.delete(key);
    const size = cache.sizes.get(key);
    if (size) { cache.bytes -= size; cache.sizes.delete(key); }
  };
  const recall = (cache, key) => {
    const found = cache.get(key);
    if (found) { cache.delete(key); cache.set(key, found); }
    return found;
  };
  const sizeOf = (value) => !value ? 0 : typeof value === 'string' ? value.length : typeof value.size === 'number' ? value.size : 64;
  const remember = (cache, key, made) => {
    forget(cache, key);
    cache.set(key, made);
    // By count, the oldest answer already in; an ask still on its way is never dropped, or
    // the same file could be fetched twice in one drawing.
    while (cache.size > cache.most) {
      let oldest = null;
      for (const [held] of cache) if (cache.sizes.has(held)) { oldest = held; break; }
      if (oldest === null) break;
      forget(cache, oldest);
    }
    made.then((value) => {
      if (cache.get(key) !== made) return;
      if (!value) { forget(cache, key); return; }
      const size = sizeOf(value);
      cache.sizes.set(key, size);
      cache.bytes += size;
      // By size too, the oldest answer already in, never this one or an ask still on its way.
      while (cache.bytes > cache.bytesMax) {
        let oldest = null;
        for (const [held] of cache) if (held !== key && cache.sizes.has(held)) { oldest = held; break; }
        if (oldest === null) break;
        forget(cache, oldest);
      }
    }, () => { if (cache.get(key) === made) forget(cache, key); });
    return made;
  };
  // The caches a capture or a recording's redraws read: files fetched, files as data: addresses,
  // pictures resampled, the size of each picture file, and the files that could not be had.
  const pageCaches = () => ({ files: cacheOf(400, 32e6), cache: cacheOf(400, 16e6), pictures: cacheOf(400, 16e6), sizes: cacheOf(800, 1e6), refused: new Set() });
  // A file that could not be had (past domSourceBytesMax, not there, a redirect, a revoked
  // blob:) is not asked for again: in that drawing, by the path that falls back to carrying it
  // whole, and for the rest of the page's caches' life, so a recording does not download a file
  // it will refuse on every redraw.
  //
  // A file to be carried whole is read only within what is left of the drawing's room (most),
  // so one too large for it is refused from its declared length, never downloaded and encoded
  // to be dropped (Greptile on #2451). That refusal holds for the drawing alone, since the next
  // may have more room, and a file read that way is kept for every use, being the whole file.
  const fetchFile = (href, job, most = shot.domSourceBytesMax) => {
    if (job.refused.has(href)) return Promise.resolve(null);
    const held = recall(job.files, href);
    if (held) return held;
    const within = most < shot.domSourceBytesMax;
    const tight = job.tight || (job.tight = new Set());
    if (within && tight.has(href)) return Promise.resolve(null);
    const read = queued(job, async () => {
      if ((job.fetching || job.stop.signal).aborted) return null;
      let found = null;
      try {
        // Another origin's file may be behind a redirect (a portrait's address answers with
        // where the picture is); this origin's own never are.
        // A recording's fetches are stopped with the session and not with the drawing that
        // asked (job.fetching): several drawings share one answer, and one of them giving up
        // would cut the file off for the rest. Another origin's file has CROSS_WAIT_MS to
        // answer in, so a slow host costs a drawing that long once and never its deadline.
        const cross = isCross(href);
        const stop = cross ? new AbortController() : null;
        const signal = job.fetching || job.stop.signal;
        const timer = stop ? setTimeout(() => stop.abort(), CROSS_WAIT_MS) : 0;
        if (stop) signal.addEventListener('abort', () => stop.abort(), { once: true });
        try {
          const response = await fetch(href, { credentials: 'omit', redirect: cross ? 'follow' : 'error', signal: stop ? stop.signal : signal });
          found = response.ok ? await readCapped(response, Math.max(0, most)) : null;
        } finally { if (timer) clearTimeout(timer); }
      } catch { found = null; }
      if (found instanceof Blob) return found;
      if (!(job.fetching || job.stop.signal).aborted) {
        if (found === TOO_LARGE && within) tight.add(href);
        else {
          if (job.refused.size > 512) job.refused.clear();
          job.refused.add(href);
          if (isCross(href)) { if (crossRefused.size > 512) crossRefused.clear(); crossRefused.add(href); }
        }
      }
      return null;
    });
    return within ? read.then((blob) => { if (blob && !job.files.has(href)) remember(job.files, href, Promise.resolve(blob)); return blob; })
      : remember(job.files, href, read);
  };
  const used = (job) => (data) => { if (data) spend(job, data.length); return data; };
  const inline = (value, job) => {
    const href = fetchable(value);
    if (!href) return Promise.resolve(null);
    const data = href.startsWith('data:') ? Promise.resolve(href)
      : recall(job.cache, href) || remember(job.cache, href, fetchFile(href, job, room(job))
        .then((blob) => blob && blob.size <= room(job) ? asDataUrl(blob) : null));
    return data.then((found) => found && found.length <= room(job) * 4 / 3 ? used(job)(found) : null);
  };
  // PICTURES AT THE SIZE THEY ARE DRAWN (27 Nov 2026). An image went into the markup as its
  // whole file, and the browser decodes every picture inside a drawn page on the game's own
  // thread, in one go, as the page is drawn: twelve 256 px pictures shown at 48 px made a page
  // of 8 MB, and decoding it was 80 ms of a 126 ms stall, every redraw (measured headless on a
  // 1,080-element HUD, after a creator found a 100 ms hitch every 2 s while Replay ran). So a
  // picture drawn smaller than its file is resampled once to the pixels it covers in the
  // recording (its box on screen, transforms included, at the picture's scale, in steps of a
  // quarter octave so a box that grows a little reuses it) and carried as a WebP.
  //
  // Always from the file, fetched as every inlined file is (this origin only, no redirects),
  // and never from the <img> element: createImageBitmap decodes an element on this thread
  // before it returns, 177 ms for a 4096 px picture (review, 27 Nov 2026), where from a Blob
  // the decode and the scaling happen elsewhere, as convertToBlob's encoding does. A picture
  // drawn at its file's size or larger, or drawn pixelated, goes in as its file, as before.
  const STEP = Math.pow(2, 0.25);
  const stepUp = (factor) => factor >= 1 ? 1 : Math.max(1 / 64, Math.pow(STEP, Math.ceil(Math.log(Math.max(factor, 1e-6)) / Math.log(STEP))));
  const canResample = () => typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function';
  const resampled = async (blob, width, height) => {
    const bitmap = await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
    try {
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
      return await asDataUrl(await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 }));
    } finally { bitmap.close(); }
  };
  // A file resampled to width x height, made once and kept; null where it cannot be.
  const pictureOf = (href, width, height, job) => {
    const key = href + ' ' + width + 'x' + height;
    return recall(job.pictures, key) || remember(job.pictures, key, fetchFile(href, job)
      .then((blob) => blob ? queued(job, () => resampled(blob, width, height)) : null).catch(() => null));
  };
  const crisp = (style) => /pixelated|crisp-edges/.test(style.imageRendering);
  // How much bigger the box is drawn than laid out, from the transforms on it and above it.
  const magnification = (node, rect) => {
    const laidOut = Math.max(node.offsetWidth || 0, node.offsetHeight || 0);
    return laidOut > 0 ? Math.min(8, Math.max(rect.width, rect.height) / laidOut) : 1;
  };
  const imagePicture = (node, source, style, job) => {
    const href = fetchable(source);
    const width = node.naturalWidth;
    const height = node.naturalHeight;
    // object-fit none and scale-down draw the file at its own size, which a resampled copy
    // would change.
    if (!href || href.startsWith('data:') || !canResample() || !(job.scale > 0) || !width || !height || crisp(style)
      || /^(none|scale-down)$/.test(style.objectFit)) return inline(source, job);
    const rect = node.getBoundingClientRect();
    const factor = stepUp(job.scale * Math.max(rect.width / width, rect.height / height));
    if (factor >= 1) return inline(source, job);
    return pictureOf(href, Math.max(1, Math.round(width * factor)), Math.max(1, Math.round(height * factor)), job)
      .then((data) => data ? used(job)(data) : inline(source, job));
  };
  // A list of comma-separated values, with the commas inside brackets or quotes left alone.
  const splitList = (value) => {
    const items = [];
    let depth = 0;
    let quote = '';
    let from = 0;
    for (let i = 0; i < value.length; i++) {
      const c = value[i];
      if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === ',' && depth === 0) { items.push(value.slice(from, i).trim()); from = i + 1; }
    }
    items.push(value.slice(from).trim());
    return items;
  };
  // A background is resampled the same way, for which the size it is drawn at is worked out
  // from background-size and the box. Where that size depends on the file's own size (auto in
  // both directions), the copy is given the file's size in pixels outright, since the resampled
  // file's own size is another; everywhere else the size is left as the page wrote it. Only a
  // background that scrolls with its element: a fixed one is sized against the viewport, a
  // local one against its scrolled contents. What is read from the element is read here, in the
  // walk, with the rest of its style.
  const URL_ALONE = /^url\(\s*(['"]?)(.*)\1\s*\)$/;
  const backgroundPlan = (node, style) => {
    if (!(node instanceof HTMLElement) || !style.backgroundImage.includes('url(') || !canResample() || crisp(style)
      || splitList(style.backgroundAttachment).some((attachment) => attachment !== 'scroll')) return null;
    const rect = node.getBoundingClientRect();
    const pad = (side) => Number.parseFloat(style['padding' + side]) || 0;
    const boxes = {
      'border-box': [node.offsetWidth, node.offsetHeight],
      'padding-box': [node.clientWidth, node.clientHeight],
      'content-box': [node.clientWidth - pad('Left') - pad('Right'), node.clientHeight - pad('Top') - pad('Bottom')],
    };
    return { images: splitList(style.backgroundImage), sizes: splitList(style.backgroundSize), origins: splitList(style.backgroundOrigin),
      boxes: boxes, magnified: magnification(node, rect) };
  };
  const naturalSize = (href, job) => recall(job.sizes, href) || remember(job.sizes, href, fetchFile(href, job).then(async (blob) => {
    if (!blob) return null;
    const bitmap = await createImageBitmap(blob);
    const size = [bitmap.width, bitmap.height];
    bitmap.close();
    return size;
  }).catch(() => null));
  // The size one background is drawn at, in CSS pixels, or null where it cannot be worked out.
  const drawnSize = (token, box, natural) => {
    const [width, height] = natural;
    if (token === 'cover' || token === 'contain') {
      const fit = (token === 'cover' ? Math.max : Math.min)(box[0] / width, box[1] / height);
      return [width * fit, height * fit];
    }
    const [x, y = 'auto'] = token.split(/\s+/);
    const length = (value, whole) => value === 'auto' ? null : /^-?[\d.]+px$/.test(value) ? Number.parseFloat(value)
      : /^-?[\d.]+%$/.test(value) ? Number.parseFloat(value) / 100 * whole : NaN;
    let across = length(x, box[0]);
    let down = length(y, box[1]);
    if (Number.isNaN(across) || Number.isNaN(down)) return null;
    if (across === null && down === null) { across = width; down = height; }
    else if (across === null) across = down * width / height;
    else if (down === null) down = across * height / width;
    return across > 0 && down > 0 ? [across, down] : null;
  };
  const backgroundLayer = async (plan, at, job) => {
    const token = plan.images[at];
    const sizeToken = plan.sizes[at % plan.sizes.length] || 'auto';
    const whole = async () => [(await inlineCss(token, job)), sizeToken];
    const found = URL_ALONE.exec(token);
    if (!found) return whole();
    let href = null;
    try { href = fetchable(new URL(found[2], document.baseURI).href); } catch { /* Not an address. */ }
    if (!href || href.startsWith('data:')) return whole();
    const natural = await naturalSize(href, job);
    const box = plan.boxes[plan.origins[at % plan.origins.length]] || plan.boxes['padding-box'];
    const drawn = natural && box[0] > 0 && box[1] > 0 ? drawnSize(sizeToken, box, natural) : null;
    if (!drawn) return whole();
    const factor = stepUp(job.scale * plan.magnified * Math.max(drawn[0] / natural[0], drawn[1] / natural[1]));
    if (factor >= 1) return whole();
    const data = await pictureOf(href, Math.max(1, Math.round(natural[0] * factor)), Math.max(1, Math.round(natural[1] * factor)), job);
    if (!data) return whole();
    used(job)(data);
    return ['url("' + data + '")', /^auto( auto)?$/.test(sizeToken) ? natural[0] + 'px ' + natural[1] + 'px' : sizeToken];
  };
  const BACKGROUND_PROPERTIES = new Set(['background-image', 'background-size']);
  const backgroundText = async (plan, job) => {
    const layers = await Promise.all(plan.images.map((_, at) => backgroundLayer(plan, at, job)));
    return 'background-image:' + layers.map((layer) => layer[0]).join(', ') + ';background-size:' + layers.map((layer) => layer[1]).join(', ') + ';';
  };
  const URL_IN_CSS = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
  const inlineCss = async (text, job, base) => {
    const found = [...text.matchAll(URL_IN_CSS)];
    if (!found.length) return text;
    const swaps = await Promise.all(found.map((match) => {
      let target = match[2];
      try { target = new URL(target, base || document.baseURI).href; } catch { return null; }
      return inline(target, job);
    }));
    let at = 0;
    return text.replace(URL_IN_CSS, () => { const data = swaps[at++]; return data ? 'url("' + data + '")' : 'none'; });
  };
  // ONLY WHAT DIFFERS. Every computed longhand is about 475 properties and 11 KB an element,
  // so writing all of them refused any page past about 730 elements at the byte budget, a
  // third of domElementsMax, and a page with no canvas was then told it was still drawing
  // its first frame, which no retry fixes (review, 5 Oct 2026). A property is left out only
  // when the copy will get the same value without it: equal to what the browser gives this
  // kind of element on its own, equal to what a plain element gets (so no rule in the
  // browser's own sheet sets it for this kind, as h1's font-size), and equal to the
  // parent's, which is what an inherited property takes in the copy.
  //
  // What an element gets on its own is read from a probe of the same kind inside a closed
  // shadow root under a host reset with all: initial, so none of the page's rules reach it.
  // The host is in the document only while the copy runs, which is synchronous, and the
  // walk skips it. A custom element is probed as a span: it has no rules of its own in the
  // browser's sheet, and making one in this document would run the game's constructor.
  const probe = { host: null, root: null, cache: new Map() };
  const probeHosts = new WeakSet();
  const openProbe = (keepCache) => {
    const host = createHtml('div');
    // Every declaration important, or a page rule such as *{color:#fff !important} reaches the
    // host, the probes inherit it, and the root element, compared against them, is copied
    // without it. all does not reset direction or unicode-bidi, so those are named.
    host.setAttribute('style', ['all:initial', 'direction:ltr', 'unicode-bidi:normal', 'position:fixed', 'left:0', 'top:0', 'width:0', 'height:0',
      'overflow:hidden', 'visibility:hidden', 'contain:strict', 'pointer-events:none'].map((rule) => rule + ' !important').join(';'));
    // Through the browser's own attachShadow, so the probe is never taken for one of the page's.
    const shadow = (nativeAttachShadow || host.attachShadow).call(host, { mode: 'closed' });
    const root = createHtml('span');
    root.setAttribute('style', 'visibility:visible !important');
    shadow.appendChild(root);
    probeHosts.add(host);
    document.documentElement.appendChild(host);
    probe.host = host; probe.root = root;
    if (!keepCache) probe.cache = new Map();
  };
  const closeProbe = () => { if (probe.host) probe.host.remove(); probe.host = null; probe.root = null; };
  const defaultsOf = (namespace, tag) => {
    const key = namespace + ' ' + tag;
    let values = probe.cache.get(key);
    if (values) return values;
    values = new Map();
    if (probe.root) {
      const element = namespace === SVG_NS ? createSvg(tag) : createHtml(tag.includes('-') ? 'span' : tag);
      probe.root.appendChild(element);
      const style = getComputedStyle(element);
      for (let i = 0; i < style.length; i++) values.set(style[i], style.getPropertyValue(style[i]));
      element.remove();
    }
    probe.cache.set(key, values);
    return values;
  };
  const plainDefaults = () => defaultsOf(HTML_NS, 'span');
  // AND NOTHING THAT CANNOT CHANGE THE PICTURE (27 Nov 2026). A copied element came to about
  // 1 KB, and a page's copy is decoded on the game's thread, so its size is time taken from the
  // game. Half of it could not change what is drawn:
  //   - every logical property (block-size, inset-inline-start, border-block-end-color), which
  //     the computed style lists beside the physical one it is the same value as;
  //   - the colour of a border, outline, column rule or underline that is not drawn;
  //   - transform-origin with no transform, and perspective-origin with no perspective;
  //   - a property that is not inherited, written only because the parent's differs (a HUD's
  //     ticks each carried transform:none under a strip that moved), since the copy then takes
  //     the same value as the element's own default anyway. Only properties whose default does
  //     not hang on the font size or the direction: a paragraph's 1em margin read as 16 px from
  //     the probe is not the same default on a paragraph of 20 px type.
  //   - every custom property (27 Nov 2026, later). The computed value of every real property
  //     has its var() already filled in, so the copy never reads one, and an inherited one is on
  //     every element under where it was set. World at War Zombies sets --menu-art: url(...) on
  //     its root, and each url() was inlined as a data URL: every span and paragraph carried a
  //     495 KB picture, each layer came to 6 to 7 MB, and decoding one held the game's thread
  //     for up to 240 ms, four layers in a row, every 10 to 20 s (measured headless with an NVIDIA card).
  const LOGICAL = /(^|-)(block|inline)(-|$)|^border-(start|end)-(start|end)-radius$/;
  const customOf = (style) => {
    let text = '';
    for (let i = 0; i < style.length; i++) {
      const name = style[i];
      if (!name.startsWith('--')) continue;
      const value = style.getPropertyValue(name);
      if (value.length > 512 || /url\(/i.test(value)) continue;
      text += name + ':' + value + ';';
    }
    return text;
  };
  const needlessNames = new Map();
  const needless = (name) => {
    let found = needlessNames.get(name);
    if (found === undefined) { found = name.startsWith('--') || LOGICAL.test(name); needlessNames.set(name, found); }
    return found;
  };
  const NOT_INHERITED = new Set(['transform', 'translate', 'rotate', 'scale', 'background-image', 'background-color', 'opacity', 'filter',
    'box-shadow', 'z-index', 'position', 'top', 'right', 'bottom', 'left', 'overflow-x', 'overflow-y', 'clip-path', 'mix-blend-mode',
    'isolation', 'transform-style', 'perspective', 'will-change', 'contain', 'display']);
  const SIDES_LOWER = ['top', 'right', 'bottom', 'left'];
  const unusedOf = (style, prefix) => {
    const unused = new Set();
    for (const side of SIDES_LOWER) if (/^(none|hidden)$/.test(style.getPropertyValue('border-' + side + '-style'))) unused.add('border-' + side + '-color');
    if (style.outlineStyle === 'none') unused.add('outline-color');
    if (style.columnRuleStyle === 'none') unused.add('column-rule-color');
    if (style.textDecorationLine === 'none') unused.add('text-decoration-color');
    if (!prefix && style.transform === 'none' && style.rotate === 'none' && style.scale === 'none' && style.translate === 'none') unused.add('transform-origin');
    if (style.perspective === 'none') unused.add('perspective-origin');
    return unused;
  };
  // How an element inside an SVG is painted, as its computed style has it: the properties a
  // page's rules set on shapes and their text. An inherited one is written only where it is
  // not its parent's, and any of them only where it is not what the kind of element gets on
  // its own; a value that names another element is left to the element's attribute.
  const SVG_INHERITED = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
    'stroke-miterlimit', 'color', 'visibility', 'paint-order', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline'];
  const SVG_OWN = ['opacity', 'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity', 'vector-effect', 'mix-blend-mode', 'transform', 'transform-box'];
  const svgPaint = (style, parent, own) => {
    let text = '';
    for (const name of SVG_INHERITED) {
      const value = style.getPropertyValue(name);
      if (!value || value.includes('url(') || value === parent.getPropertyValue(name)) continue;
      text += name + ':' + value + ';';
    }
    for (const name of SVG_OWN) {
      const value = style.getPropertyValue(name);
      if (!value || value.includes('url(') || (own && value === own.get(name))) continue;
      if (!own && (value === 'none' || value === 'normal' || value === '1')) continue;
      text += name + ':' + value + ';';
    }
    if (style.transform !== 'none') text += 'transform-origin:' + style.transformOrigin + ';';
    return text;
  };
  const styleText = (style, prefix, own, parent, skipped) => {
    const plain = plainDefaults();
    const unused = unusedOf(style, prefix);
    let text = '';
    for (let i = 0; i < style.length; i++) {
      const name = style[i];
      if ((skipped && skipped.has(name)) || needless(name) || unused.has(name)) continue;
      let value = style.getPropertyValue(name);
      if (prefix && name === 'transform') value = prefix + (value === 'none' ? '' : value);
      else if (value === own.get(name) && (NOT_INHERITED.has(name)
        || (value === plain.get(name) && value === (parent ? parent.getPropertyValue(name) : plain.get(name))))) continue;
      text += name + ':' + value + ';';
    }
    return text;
  };
  const familyOf = (value) => value.trim().replace(/^['"]|['"]$/g, '');
  // The page's @font-face rules for the families it has loaded, with their files inlined,
  // including rules inside @media, @supports and @layer blocks and in @import-ed sheets.
  // A sheet from another origin cannot be read and is skipped; its text then draws in the
  // fallback face.
  // Only the faces the page actually loaded, matched on family, style, weight and range: a
  // family split into a hundred unicode-range files (any CJK web font) used to have every
  // file fetched and carried, which alone was past the budget (review, 5 Oct 2026). Where
  // no rule of a loaded family matches on all four, which only a difference in how the two
  // APIs spell a value would cause, every rule of that family goes, as before.
  const faceKey = (family, style, weight, range) => [family, style || 'normal', weight || 'normal', range || 'U+0-10FFFF']
    .map((part) => String(part).trim().toLowerCase().replace(/\s+/g, ' ')).join('|');
  // A face made in script (FONTS MADE IN SCRIPT, above) as a rule of its own, its bytes carried
  // as a data: address, read once per face and kept, since its bytes never change.
  const madeFaceData = new WeakMap();
  const madeFaceRule = async (face, job) => {
    const made = madeFaces.get(face);
    if (!made) return '';
    let source;
    if (made.bytes) {
      // A face larger than what is left of the drawing's budget draws in the fallback face, as
      // it did before, rather than leave the whole page out of the clip as too much to carry.
      if (made.bytes.byteLength > room(job) / 2) return '';
      source = madeFaceData.get(face);
      if (source === undefined) {
        source = await asDataUrl(new Blob([made.bytes]));
        madeFaceData.set(face, source);
      }
      // Checked again with nothing awaited before the spend, so two faces read side by side cannot
      // both pass the check and then overshoot the budget together.
      if (!source || made.bytes.byteLength > room(job) / 2) return '';
      spend(job, source.length);
      source = 'url(' + source + ')';
    } else source = made.text;
    const rule = '@font-face{font-family:' + JSON.stringify(familyOf(face.family)) + ';src:' + source + ';font-style:' + face.style + ';font-weight:' + face.weight
      + ';font-stretch:' + face.stretch + ';unicode-range:' + face.unicodeRange + '}';
    return made.bytes ? rule : inlineCss(rule, job, made.base);
  };
  const closedSheets = new Map();
  const fontFaces = async (job) => {
    const loaded = new Set();
    const faces = new Set();
    const made = [];
    try {
      document.fonts.forEach((face) => {
        if (face.status !== 'loaded') return;
        if (madeFaces.has(face)) { made.push(face); return; }
        const family = familyOf(face.family);
        loaded.add(family);
        faces.add(faceKey(family, face.style, face.weight, face.unicodeRange));
      });
    } catch { /* No font loading API. */ }
    // One after another, so each is measured against what the ones before it spent.
    const madeRules = (async () => {
      const rules = [];
      for (const face of made) rules.push(await madeFaceRule(face, job).catch(() => ''));
      return rules;
    })();
    if (!loaded.size) { const only = await madeRules; job.faceList = only.map((text) => ['', text]); return only.join('\n'); }
    const found = [];
    const walk = (list, base, depth) => {
      if (depth > 8) return;
      for (const rule of list) {
        if (rule instanceof CSSFontFaceRule) {
          const family = familyOf(rule.style.getPropertyValue('font-family'));
          if (loaded.has(family)) found.push({ rule: rule, base: base, family: family, key: faceKey(family, rule.style.getPropertyValue('font-style'),
            rule.style.getPropertyValue('font-weight'), rule.style.getPropertyValue('unicode-range')) });
        } else if (rule instanceof CSSImportRule) {
          let inner;
          try { inner = rule.styleSheet && rule.styleSheet.cssRules; } catch { continue; }
          if (inner) walk(inner, rule.styleSheet.href || base, depth + 1);
        } else if (rule.cssRules) {
          walk(rule.cssRules, base, depth + 1);
        }
      }
    };
    const closed = [];
    for (const sheet of document.styleSheets) {
      let list;
      try { list = sheet.cssRules; } catch { if (sheet.href) closed.push(sheet.href); continue; }
      walk(list, sheet.href || document.baseURI, 0);
    }
    // A sheet from another origin cannot be read where it stands (a Google font's sheet, linked
    // without crossorigin), so its text is fetched as any file from another origin is and read
    // as a sheet of this document's own: the faces in it are then carried as the rest are.
    // Read once per address.
    await Promise.all(closed.slice(0, 8).map(async (address) => {
      const href = fetchable(address);
      if (!href || typeof CSSStyleSheet !== 'function') return;
      let rules = closedSheets.get(href);
      if (rules === undefined) {
        rules = null;
        try {
          const blob = await fetchFile(href, job);
          if (blob) { const made = new CSSStyleSheet(); made.replaceSync(await blob.text()); rules = made.cssRules; }
        } catch { rules = null; }
        if (rules || crossRefused.has(href)) { if (closedSheets.size > 32) closedSheets.clear(); closedSheets.set(href, rules); }
      }
      if (rules) walk(rules, href, 0);
    }));
    const matched = new Set(found.filter((item) => faces.has(item.key)).map((item) => item.family));
    const kept = found.filter((item) => faces.has(item.key) || !matched.has(item.family));
    const texts = await Promise.all(kept.map((item) => inlineCss(item.rule.cssText, job, item.base)));
    const madeTexts = await madeRules;
    // By family as well, for a part to carry only its own (partSheet); a face made in script
    // has no rule to read a family from, and goes with every part.
    job.faceList = kept.map((item, at) => [item.family.toLowerCase(), texts[at]]).concat(madeTexts.map((text) => ['', text]));
    return texts.concat(madeTexts).join('\n');
  };
  // Whether an element's own box puts anything on screen, so a layer holding nothing but
  // transparent boxes is not drawn at all.
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
  const paints = (style) => !/^(transparent|rgba\([^)]*,\s*0\))$/.test(style.backgroundColor) || style.backgroundImage !== 'none' || style.boxShadow !== 'none'
    || SIDES.some((side) => Number.parseFloat(style['border' + side + 'Width']) > 0 && !/^(none|hidden)$/.test(style['border' + side + 'Style']))
    // An outline (a reticle, a selection box), a list's marker, a backdrop filter and a column
    // rule paint too: markupOf leaves a positioned box out of the layers it does not paint in.
    || (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0)
    || (style.display === 'list-item' && (style.listStyleType !== 'none' || style.listStyleImage !== 'none')) || (style.backdropFilter && style.backdropFilter !== 'none')
    || (style.columnRuleStyle !== 'none' && Number.parseFloat(style.columnRuleWidth) > 0);
  // Out of the flow, so leaving it out of a layer moves nothing else. display: contents makes no
  // box, and its children are laid out where it sits, so it is never out of the flow.
  const outOfFlow = (style) => (style.position === 'absolute' || style.position === 'fixed') && style.display !== 'contents';
  const walkWhole = (walk) => {
    for (;;) { const step = walk.next(); if (step.done) return step.value; }
  };
  // A promise whose failure is the caller's to read, never the page's console: one that failed
  // after the drawing had already given up (too much to carry, past the deadline) used to reach
  // the game's own console as an uncaught "too much to carry".
  const settled = (promise) => { promise.catch(() => {}); return promise; };
  // How long the game's own frames have been lately, a running mean kept by the capture.
  let frameGap = 1000 / 60;
  let frameSeen = 0;
  const idleSlice = () => new Promise((resolve) => {
    const idle = globalThis.requestIdleCallback;
    if (typeof idle === 'function') idle.call(globalThis, (deadline) => resolve(deadline), { timeout: 100 });
    else nativeSetTimeout.call(globalThis, () => resolve(null), 16);
  });
  // How long one slice may run: domSliceMs, or more of an idle period the browser says it has to
  // spare before its next frame, up to domSliceIdleMs. A slice the browser ran because its
  // timeout came, with no idle time at all, takes domSliceMs. So a page whose game leaves idle
  // time between frames is walked in a few frames rather than a few dozen, and the walk still
  // never runs into the next frame's time.
  // A game whose own frames are long (a machine that draws it ten times a second) leaves no idle
  // time at all, and at domSliceMs a tenth of a second its page was never walked to the end: a
  // slice with no idle time may take a twelfth of the game's own frame, which such a game does
  // not feel, and never more than domStepMaxMs.
  const sliceFor = (job, deadline) => !deadline || deadline.didTimeout ? Math.min(rec.domStepMaxMs, Math.max(job.sliceMs, frameGap / 12))
    : Math.max(job.sliceMs, Math.min(job.sliceIdleMs || job.sliceMs, deadline.timeRemaining() - 1));
  const walkSliced = async (walk, job, began, probed) => {
    job.spent = job.spent || 0;
    let budget = job.firstBudget !== undefined ? job.firstBudget : job.sliceMs;
    for (let started = began; ; started = performance.now()) {
      let step;
      job.sliceNo = (job.sliceNo || 0) + 1;
      // The probe is in the document only within a slice, never across the game's own code.
      if (probed) openProbe(true);
      try {
        do { step = walk.next(); } while (!step.done && performance.now() - started < budget);
      } finally {
        if (probed) closeProbe();
        job.spent += performance.now() - started;
      }
      if (step.done) return step.value;
      if (performance.now() > job.deadline || job.stop.signal.aborted) throw new Error('over budget');
      budget = job.turn ? await job.turn() : sliceFor(job, await idleSlice());
    }
  };
  // THE MARKUP, A FEW ELEMENTS AT A TIME (27 Nov 2026). XMLSerializer writes a whole page in one
  // call, and the escaping for a data: address was one more pass over all of it: 16 ms and 22 ms
  // on a page of 8 MB, in the same task as the decode. This writes the copy as XHTML, as
  // XMLSerializer would (an SVG inside it is still handed to XMLSerializer, which knows its
  // namespaces), escaped for the address as it goes, one element a step, so walkSliced can stop
  // it anywhere. A character XML refuses (a control character, half a surrogate pair) is dropped
  // or replaced rather than left to fail the whole picture.
  //
  // The parts come back as a list. A picture is carried only by the layer it paints in: an
  // element marked with a layer gets its src, or its style with the pictures in it, as a part
  // holding both versions, and every other layer takes the one without them, since that layer
  // hides the element anyway. A subtree out of the flow (marks.loose) is a group of its own,
  // kept only in the layers marks.paintsIn says it paints in. The slot (the style that picks
  // which layer shows) is a part each layer fills in. Each list's raw counts its own markup's
  // characters, for the byte budget.
  const XHTML_NS = 'http://www.w3.org/1999/xhtml';
  const VOID_ELEMENTS = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
  const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
  // Pairs are matched first and kept; what is left of the range is half a pair. No lookbehind,
  // which a Safari before 16.4 cannot parse, and a parse error here would take the whole
  // receiver with it.
  const SURROGATES = /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g;
  const xmlText = (value) => value.replace(NOT_XML, '').replace(SURROGATES, (found) => found.length === 2 ? found : '\uFFFD')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const xmlAttribute = (value) => xmlText(value).replace(/"/g, '&quot;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');
  // The element's own pictures, and only those that lay nothing out: a mask, a clip path or a
  // filter given by a url() reaches its descendants, which may paint in a layer the element
  // itself does not.
  // Not list-style-image: a marker inside the item is laid out by its picture's size.
  const OWN_PICTURES = /(background-image|border-image-source):((?:url\("[^"]*"\)|[^;"])*);/g;
  const PICTURE_URL = /url\("data:[^"]*"\)/g;
  const withoutPictures = (value) => value.replace(OWN_PICTURES, (whole, name, list) => name + ':' + list.replace(PICTURE_URL, 'none') + ';');
  const HEAVY_CHARS = 512;
  // A long string (the sheet of font faces, a picture carried whole) escaped a piece a step,
  // never splitting a surrogate pair: [escaped for the address, its length before that].
  const CHUNK_CHARS = 65536;
  const escapedSliced = function* (value, escape) {
    if (value.length <= CHUNK_CHARS) { const text = escape(value); return [encodeURIComponent(text), text.length]; }
    const pieces = [];
    let raw = 0;
    for (let from = 0; from < value.length;) {
      let to = Math.min(value.length, from + CHUNK_CHARS);
      const code = value.charCodeAt(to - 1);
      if (to < value.length && code >= 0xD800 && code <= 0xDBFF) to++;
      const text = escape(value.slice(from, to));
      raw += text.length;
      pieces.push(encodeURIComponent(text));
      from = to;
      yield;
    }
    return [pieces.join(''), raw];
  };
  const markupOf = function* (root, parts, tally, slot, marks) {
    const visit = function* (node, top, into) {
      const put = (text) => { into.raw += text.length; into.parts.push(encodeURIComponent(text)); };
      if (node.nodeType === 3) {
        const [text, raw] = yield* escapedSliced(node.nodeValue, xmlText);
        into.raw += raw;
        into.parts.push(text);
        return;
      }
      if (node.nodeType !== 1) return;
      yield;
      if (node === slot) { into.parts.push(null); return; }
      if (marks && !top && marks.loose.has(node)) {
        const group = { paintsIn: marks.paintsIn.get(node) || 0, parts: [], raw: 0 };
        into.parts.push(group);
        into = group;
      }
      if (node.namespaceURI !== XHTML_NS) { put(serialize(node)); return; }
      const layer = node.getAttribute('data-l');
      let open = '<' + node.localName + (top ? ' xmlns="' + XHTML_NS + '"' : '');
      for (const attribute of node.attributes) {
        const value = attribute.value;
        const name = ' ' + attribute.name + '="';
        if (value.length < HEAVY_CHARS) { open += name + xmlAttribute(value) + '"'; continue; }
        put(open);
        open = '';
        const quoted = function* (text) {
          const [escaped, raw] = yield* escapedSliced(text, xmlAttribute);
          return [encodeURIComponent(name) + escaped + '%22', name.length + raw + 1];
        };
        const [full, fullRaw] = yield* quoted(value);
        const carries = attribute.name === 'src' ? value.startsWith('data:') : attribute.name === 'style' && value.includes('url("data:');
        if (layer === null || !carries) { into.raw += fullRaw; into.parts.push(full); continue; }
        // A hidden element ('h') paints in no layer, so none carries its pictures. A layer that
        // does not show the element has its src left out, as an image still loading is.
        const [bare, bareRaw] = attribute.name === 'src' ? ['', 0] : yield* quoted(withoutPictures(value));
        into.parts.push({ at: layer === 'h' ? -1 : Number(layer), full: full, bare: bare, fullRaw: fullRaw, bareRaw: bareRaw });
      }
      if (!node.firstChild && VOID_ELEMENTS.test(node.localName)) { put(open + ' />'); return; }
      put(open + '>');
      for (let child = node.firstChild; child; child = child.nextSibling) yield* visit(child, false, into);
      put('</' + node.localName + '>');
    };
    const whole = { parts: parts, raw: 0 };
    yield* visit(root, true, whole);
    tally.raw = whole.raw;
  };
  // One layer's markup, as the tail of a data: address, with its length before escaping.
  const layerMarkup = (parts, tally, at, slotText) => {
    const chosen = [];
    let raw = 0;
    const take = (list) => {
      for (const part of list) {
        if (typeof part === 'string') chosen.push(part);
        else if (part === null) { raw += slotText.length; chosen.push(encodeURIComponent(slotText)); }
        else if (part.parts) { if (part.paintsIn & (at > 30 ? -1 : 1 << at)) { raw += part.raw; take(part.parts); } }
        else if (part.at === at) { raw += part.fullRaw; chosen.push(part.full); }
        else { raw += part.bareRaw; chosen.push(part.bare); }
      }
    };
    take(parts);
    return { text: chosen.join(''), raw: tally.raw + raw };
  };
  // LAYERS, FOR A RECORDING. Given layers (RECORD AND INSTANT REPLAY, below), the page is
  // copied once with every canvas and video left out, each element and run of text marked
  // with the layer it paints in (how many of the recorded canvases and videos paint under
  // it), and drawn once per layer that holds anything, every other layer hidden. Those
  // pictures go between the canvases and videos, which are drawn fresh every frame, so a
  // loading screen, a menu or a HUD in HTML sits where the player saw it, over or under them.
  // What the browser lays out under an element, which is the composed tree: a host's shadow
  // root in place of its own children (EVERY SHADOW ROOT, above), and a slot's assigned nodes
  // in place of its fallback, so a light-DOM child no slot takes is not drawn, as it is not shown.
  // A page whose shadow trees take it past the element cap is drawn from its light DOM, as before
  // audio-37, rather than not at all (job.lightOnly, refreshDom).
  const shownChildren = (node, job) => {
    const shadow = job && job.lightOnly ? null : shadowOf(node);
    if (shadow) { if (job) job.walkedShadow = true; return shadow.childNodes; }
    if (node.localName === 'slot' && typeof node.assignedNodes === 'function' && node.getRootNode() !== document) {
      const assigned = node.assignedNodes();
      if (assigned.length) return assigned;
    }
    return node.childNodes;
  };
  const drawPage = async (snapshots, width, height, job, layers) => {
    // A document with no window: elements made in it are never upgraded by the game's
    // custom element definitions and never load anything, so copying runs no game code.
    const inert = document.implementation.createHTMLDocument('');
    // The copying is synchronous, so a timer cannot interrupt it; it watches the job's
    // deadline itself, or a slow machine with a big page would hold the main thread past
    // the parent's whole wait and the creator would be told the game did not answer.
    const late = () => performance.now() > (job.walk || job.deadline);
    const began = performance.now();
    // Each still is already at the size it is drawn at (see takeShot), so encoding it costs
    // what the picture needs and no more.
    const stills = new Map();
    if (layers && !job.cachedClone) {
      // A recording's stills are encoded by the browser off this script's turn (toBlob), all at
      // once, rather than one after another on the game's thread.
      const made = await Promise.all([...snapshots].map(([node, still]) => new Promise((done) => {
        try { still.toBlob(done, 'image/webp', 0.92); } catch { done(null); }
      }).then((blob) => (blob ? asDataUrl(blob) : null)).then((data) => { still.width = 0; still.height = 0; return [node, data]; })));
      for (const [node, data] of made) {
        if (!data) continue;
        spend(job, data.length);
        stills.set(node, data);
      }
      if (late()) throw new Error('over budget');
    } else {
      for (const [node, still] of snapshots) {
        if (late()) throw new Error('over budget');
        const data = still.toDataURL('image/webp', 0.92);
        spend(job, data.length);
        stills.set(node, data);
      }
    }
    let elements = 0;
    const waits = [];
    const pseudo = [];
    // Which layers paint anywhere in each copied element, as bits, and which elements sit out
    // of the flow (absolute, fixed): markupOf leaves such a subtree out of every layer it paints
    // nothing in, which moves nothing else, since nothing else is laid out around it.
    const paintsIn = new WeakMap();
    const loose = new WeakSet();
    // Where each copied node sits in the copy, kept with the copy (refreshDom) so a change
    // to words alone can be written into it without walking the page again.
    const cloneMap = layers ? new WeakMap() : null;
    const bit = (at) => at > 30 ? -1 : 1 << at;
    // A generator, so a recording can walk the page a few milliseconds at a time (walkSliced,
    // below) while the screenshot still walks it in one go, exactly as before (walkWhole).
    const copy = function* (node, scrolled, parent) {
      if (node.nodeType === 3) { spend(job, node.nodeValue.length); const made = inert.createTextNode(node.nodeValue); if (cloneMap) cloneMap.set(node, made); return made; }
      if (node.nodeType !== 1 || node === probe.host) return null;
      const tag = node.localName;
      if (SKIPPED.test(tag)) return null;
      if (++elements > shot.domElementsMax) { job.crowdedBy = 'elements'; throw new Error(CROWDED); }
      yield;
      if (late()) throw new Error('over budget');
      const style = getComputedStyle(node);
      // What sits out of the flow and shows nothing, for a class on something above it to show
      // (dom.unseen, routePart).
      if (job.unseen && job.unseen.length < 64 && outOfFlow(style) && !showsNow(style)) job.unseen.push(node);
      if (style.display === 'none') return null;
      // A part of the page drawn on its own (THE PAGE IN PARTS, below) is left out of every
      // other drawing, and one this walk lifts is left out of it from here on.
      if (job.parts && node !== job.partRoot) {
        if (job.parts.byRoot.has(node)) return null;
        if (job.lift && (job.lift.all || job.lift.roots.has(node)) && outOfFlow(style) && liftHere(job, node, style)) return null;
      }
      if (job.partRoot) noteInk(job, node, style);
      // A scrolled box moves its children by its scroll, so a message log scrolled to its
      // newest line is drawn showing that line. Written into the child's own transform,
      // before anything else can rewrite its style; a fixed child is not moved by it.
      const prefix = scrolled && style.position !== 'fixed' ? scrolled : '';
      // An SVG is copied whole: its presentation is in its own attributes, and an SVG
      // drawn as an image runs none of its scripts or handlers.
      if (node instanceof SVGSVGElement) {
        // Copied whole, so every element inside it counts, and so does its size.
        elements += node.getElementsByTagName('*').length;
        if (elements > shot.domElementsMax) { job.crowdedBy = 'elements'; throw new Error(CROWDED); }
        const svg = inert.importNode(node, true);
        // Copied whole, its own style attributes and sheets keep their var(--x), which nothing
        // else in the copy defines now that copied elements carry no custom properties: so the
        // SVG's root carries the ones it inherits, short of any picture (styleText, above).
        const text = styleText(style, prefix, defaultsOf(SVG_NS, 'svg'), parent) + customOf(style);
        spend(job, text.length);
        svg.setAttribute('style', text);
        // What the page's own rules give each element inside it (2 Dec 2026). The copy has
        // the SVG's attributes and its own sheets, and none of the page's: a path filled by a
        // class (.icon path { fill: currentColor }, OG Skate's play button) was drawn in the
        // default fill, black, and an icon set styled from the page's sheet came out as black
        // shapes. Each element under it carries how the page has it painted, where that is
        // not what its kind gets anyway (svgPaint): what is inherited only where it differs
        // from its parent's, so a symbol's path still takes the colour of whatever uses it,
        // and never a reference to another element (a gradient, a clip path, a filter), which
        // the computed value may write as a whole address the copy cannot follow and the
        // element's own attribute already holds.
        const inside = [[node, svg, style]];
        while (inside.length) {
          const [real, made, above] = inside.pop();
          for (let a = real.firstElementChild, b = made.firstElementChild; a && b; a = a.nextElementSibling, b = b.nextElementSibling) {
            if (a.localName !== b.localName || SKIPPED.test(a.localName)) continue;
            yield;
            if (late()) throw new Error('over budget');
            const given = getComputedStyle(a);
            if (given.display === 'none') { b.setAttribute('style', (b.getAttribute('style') || '') + ';display:none'); continue; }
            const own = svgPaint(given, above, a.namespaceURI === SVG_NS ? defaultsOf(SVG_NS, a.localName) : null);
            if (own) { spend(job, own.length); b.setAttribute('style', (b.getAttribute('style') || '') + ';' + own); }
            if (a.firstElementChild) inside.push([a, b, given]);
          }
        }
        if (layers) {
          const at = style.visibility !== 'visible' ? 'h' : layers.of(node);
          svg.setAttribute('data-l', String(at));
          if (at !== 'h') layers.used.add(at);
          paintsIn.set(svg, at === 'h' ? 0 : bit(at));
          if (outOfFlow(style)) loose.add(svg);
        }
        if (cloneMap) cloneMap.set(node, svg);
        return svg;
      }
      if (node instanceof SVGElement) return null;
      let out;
      // A canvas or video drawn live paints in no layer of the page; one baked into it (A FEW LIVE
      // LAYERS, above) paints in the layer where it sits, as its picture.
      const live = (node instanceof HTMLCanvasElement || node instanceof HTMLVideoElement) && !stills.has(node);
      const own = !layers ? null : live || style.visibility !== 'visible' ? 'h' : layers.of(node);
      if (node instanceof HTMLCanvasElement || node instanceof HTMLVideoElement) {
        out = inert.createElement('img');
        const still = stills.get(node);
        if (still) out.setAttribute('src', still);
      } else if (node instanceof HTMLImageElement) {
        out = inert.createElement('img');
        // Only an image the page has finished loading: one still on its way is not on screen
        // yet, and asking for it again would be a second download of it.
        const source = node.complete && node.naturalWidth > 0 ? node.currentSrc || node.src : '';
        if (source) waits.push(settled(imagePicture(node, source, style, job).then((data) => { if (data) out.setAttribute('src', data); })));
      } else {
        out = inert.createElement(tag);
        for (const name of KEPT_ATTRIBUTES) if (node.hasAttribute(name)) out.setAttribute(name, node.getAttribute(name));
        if (node instanceof HTMLInputElement) {
          out.setAttribute('value', node.value);
          if (node.checked) out.setAttribute('checked', '');
        } else if (node instanceof HTMLTextAreaElement) {
          out.textContent = node.value;
        } else if (node instanceof HTMLOptionElement && node.selected) {
          out.setAttribute('selected', '');
        }
      }
      const backgrounds = backgroundPlan(node, style);
      const text = styleText(style, prefix, defaultsOf(HTML_NS, out.localName), parent, backgrounds ? BACKGROUND_PROPERTIES : null) + barless(node, style);
      spend(job, text.length);
      out.setAttribute('style', text);
      if (text.includes('url(') || backgrounds) {
        waits.push(settled(Promise.all([text.includes('url(') ? inlineCss(text, job) : text, backgrounds ? backgroundText(backgrounds, job) : ''])
          .then(([done, drawn]) => { out.setAttribute('style', done + drawn); })));
      }
      let mask = 0;
      const mark = (at) => { layers.used.add(at); mask |= bit(at); };
      if (layers) {
        out.setAttribute('data-l', String(own));
        if (own !== 'h' && (out.localName === 'img' || out.localName === 'input' || out.localName === 'textarea' || out.localName === 'select' || paints(style))) mark(own);
      }
      for (const which of ['::before', '::after']) {
        const generated = getComputedStyle(node, which);
        const content = generated.getPropertyValue('content');
        if (!content || content === 'none' || content === 'normal') continue;
        if (layers && own !== 'h') mark(own);
        if (job.inkFonts) job.inkFonts.add(generated.fontFamily);
        const name = 'og-shot-' + pseudo.length;
        out.classList.add(name);
        const rule = '.' + name + which + '{' + styleText(generated, '', plainDefaults(), style) + '}';
        spend(job, rule.length);
        pseudo.push(settled(inlineCss(rule, job)));
      }
      if (out.localName !== 'img' && !(node instanceof HTMLTextAreaElement)) {
        const inner = node.scrollTop || node.scrollLeft ? 'translate(' + -node.scrollLeft + 'px,' + -node.scrollTop + 'px) ' : '';
        const clipping = job.partRoot ? inkClipOf(job, node, style) : false;
        for (const child of shownChildren(node, job)) {
          const made = yield* copy(child, inner, style);
          if (!made) continue;
          if (layers && made.nodeType === 1) mask |= paintsIn.get(made) || 0;
          // Text paints in the layer of where it sits, which is its element's unless one of
          // the recorded canvases or videos comes between them; it then gets a span to carry it.
          if (layers && own !== 'h' && made.nodeType === 3 && /\S/.test(made.nodeValue)) {
            const at = layers.of(child);
            mark(at);
            if (at !== own) {
              const carrier = inert.createElement('span');
              carrier.setAttribute('data-l', String(at));
              carrier.appendChild(made);
              out.appendChild(carrier);
              continue;
            }
          }
          out.appendChild(made);
        }
        if (clipping) job.inkClips.pop();
      }
      if (layers) {
        paintsIn.set(out, mask);
        if (outOfFlow(style)) loose.add(out);
      }
      if (cloneMap) cloneMap.set(node, out);
      return out;
    };
    let root;
    let marks = { paintsIn: paintsIn, loose: loose };
    let shown = null;
    if (job.cachedClone) {
      // The held copy itself, its words already brought up to date by the caller: no walk,
      // no faces to fetch again, and its layer marks and used set as they were cut.
      root = job.cachedClone.root;
      marks = job.cachedClone.marks;
      shown = job.cachedClone.shown;
      for (const at of job.cachedClone.used) layers.used.add(at);
    } else if (layers) {
      // A recording walks in slices of domSliceMs in idle time, so no one step holds the game's
      // thread long enough to cost it a frame: a page of a hundred elements took 35 to 40 ms to
      // read whole on a machine without a GPU (OG Snipes' start screen, 23 Nov 2026). The page
      // may change between slices; the watch sees that and draws it again next time.
      root = await walkSliced(copy(job.partRoot || document.documentElement, '', null), job, began, true);
    } else {
      try { openProbe(); root = walkWhole(copy(document.documentElement, '', null)); }
      finally { closeProbe(); }
      job.spent = (job.spent || 0) + performance.now() - began;
    }
    if (!root) throw new Error('nothing to draw');
    job.walk = 0;
    job.elements = elements;
    // A part carries the faces and scrollbar rules the page's last whole drawing read (job.sheet),
    // rather than reading every sheet again for a speech bubble.
    const [faces, rules] = job.cachedClone ? ['', []] : await Promise.all([job.partRoot ? partSheet(job) : fontFaces(job), Promise.all(pseudo), Promise.all(waits)]);
    if (late() || job.stop.signal.aborted) throw new Error('over budget');
    // A part is drawn alone: its root at the corner of a box the size of everything it paints
    // (framePart), with its own move, turn and fade taken off, since those are read from the
    // page and put back on every picture (paintParts).
    if (job.partRoot) {
      const framed = framePart(job, root, inert);
      root = framed.root;
      width = framed.width;
      height = framed.height;
    }
    // The page's own scrollbar rules, unwrapped: a styled scrollbar (a thin brown one, in
    // Mega Galaxy Garden's Chronicle) is a pseudo-element no computed style carries, and
    // without its rules the copy draws the browser's own white one down the panel. A rule
    // inside a media block is taken out of it: whether the copy is hovered is nobody's to
    // ask, and the bar the player saw is the one to draw. A sheet that cannot be read (one
    // from another origin) is skipped, as with the font faces.
    if (!job.cachedClone) {
    const scrollRules = [];
    // A declaration may name a custom property (a theme's bar colour), which the copy
    // does not carry: the root's own value is written in, or the rule's fallback.
    const rootStyle = (() => { try { return getComputedStyle(document.documentElement); } catch { return null; } })();
    const resolveVars = (text) => text.replace(/var\(\s*(--[A-Za-z0-9-_]+)\s*(?:,\s*([^()]*))?\)/g, (whole, name, fallback) => {
      const value = rootStyle ? rootStyle.getPropertyValue(name).trim() : '';
      return value || (fallback && fallback.trim()) || whole;
    });
    const collectScroll = (list) => {
      for (const rule of list) {
        if (rule.cssRules) { collectScroll(rule.cssRules); continue; }
        if (!rule.selectorText || !rule.selectorText.includes('::-webkit-scrollbar')) continue;
        // The copy carries no class or id, so a rule written for one column's bar would
        // match nothing there: each selector is loosened to every element's bar, which is
        // the one bar nearly every page that styles one means.
        const loosened = rule.selectorText.split(',').map((part) => {
          const at = part.indexOf('::-webkit-scrollbar');
          return at < 0 ? null : '*' + part.slice(at).trim();
        }).filter(Boolean).join(',');
        if (loosened && rule.style && rule.style.cssText) scrollRules.push(loosened + '{' + resolveVars(rule.style.cssText) + '}');
      }
    };
    if (!job.partRoot) { try { for (const sheetFile of document.styleSheets) { try { collectScroll(sheetFile.cssRules); } catch { /* Not readable. */ } } } catch { /* No sheets. */ } }
    const scrolls = scrollRules.length ? '\n' + scrollRules.join('\n') : '';
    const shared = job.partRoot ? faces : faces + scrolls;
    if (!job.partRoot) { job.sheetMade = shared; job.scrollsMade = scrolls; }
    const sheet = inert.createElement('style');
    sheet.textContent = shared + '\n' + rules.join('\n');
    root.insertBefore(sheet, root.firstChild);
    }
    // Under a pinch zoom only the visual viewport's part of the copy is rasterized: the
    // viewBox is that part of the layout, and the foreignObject still holds the whole
    // copy at layout size under it.
    const open = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="' + (job.crop ? job.crop.x + ' ' + job.crop.y + ' ' + width + ' ' + height : '0 0 ' + width + ' ' + height) + '">'
      + '<foreignObject x="0" y="0" width="' + (job.crop ? job.crop.layoutW : '100%') + '" height="' + (job.crop ? job.crop.layoutH : '100%') + '">');
    const close = encodeURIComponent('</foreignObject></svg>');
    // A data: URL and not a blob: one. Chrome taints a canvas for a foreignObject drawn
    // from a blob: address and not from a data: one, measured in the test beside this.
    const address = (markup) => 'data:image/svg+xml;charset=utf-8,' + open + markup + close;
    if (layers) {
      // One copy of the page, drawn once per layer with every other layer hidden. Hidden by
      // visibility, so each element keeps its box and its children lay out as they did.
      if (layers.used.size > layers.maxLayers) { job.crowdedBy = 'layers'; throw new Error(CROWDED); }
      if (!shown) { shown = inert.createElement('style'); root.insertBefore(shown, root.firstChild); }
      if (!job.cachedClone && !job.partRoot) job.madeClone = { root: root, map: cloneMap, marks: marks, shown: shown, used: layers.used };
      const parts = [];
      const tally = { raw: 0 };
      // A part's markup is written in what is left of the turn its walk ran in.
      if (job.turn) job.firstBudget = Math.max(0.5, job.turnLeft());
      await walkSliced(markupOf(root, parts, tally, shown, job.partRoot ? null : marks), job, performance.now(), false);
      // Each layer is decoded in an idle task of its own, since the browser decodes a drawn
      // page on this thread in one go; each layer carries only its own pictures, so that go
      // is as short as the layer allows. job.windows keeps when each decode ran, for the
      // check that it did not cost the game a frame (refreshDom).
      const pictures = [];
      // No part is drawn while the page's own layers are decoded and painted (parts.hold): a
      // long frame is judged by when it fell, and a part's decode inside this one's time would
      // be counted against the page's, which after domStallsMax of them is not drawn again.
      if (!job.partRoot && job.parts) job.parts.hold = true;
      for (let at = 0; at <= layers.count; at++) {
        if (!layers.used.has(at)) { pictures.push(null); continue; }
        // A part drawing (affectedLayers) decodes only the layers that changed; the held
        // pictures of the rest stand, and the caller knows null here means keep, there.
        if (job.onlyLayers && !job.onlyLayers.has(at)) { pictures.push(null); continue; }
        if (job.turn) await job.turn(); else await idleSlice();
        if (late() || job.stop.signal.aborted) throw new Error('over budget');
        // The browser's report of the last decode has come in by now: a long frame it says was
        // neither the game's scripts nor its rendering ends the drawing here.
        if (job.windows && stalledDuring(job.windows)) throw new Error(SLOW);
        const markup = layerMarkup(parts, tally, at, '<style>[data-l]{visibility:hidden!important}[data-l="' + at + '"]{visibility:visible!important}</style>');
        // The markup is the copy that is actually held, so it is what the budget is checked
        // against last: inlined files counted once per use, plus every computed style.
        if (markup.raw > shot.domBytesMax) throw new Error(CROWDED);
        const picture = new Image();
        const decoding = performance.now();
        const framesBefore = framesRun;
        picture.src = address(markup.text);
        await picture.decode();
        // The decode is the browser's own work and nothing here can time it exactly. A long frame
        // the browser reports as neither the game's scripts nor its rendering counts it (checked
        // before the next layer, above, and at the next look, refreshDom). So does the wait for
        // it, but only a wait the game ran no frame during: a recording asks for every frame, so
        // a wait with none was the thread held. A wait the game's frames ran through was mostly
        // the game's time, and counting it stopped the HTML of a game spending 30 ms of every
        // frame on its thread within a minute (review, 27 Nov 2026). One past domStepMaxMs ends
        // the drawing there, rather than going on to decode the other layers one after another,
        // which was 0.6 to 0.8 s of World at War Zombies' thread at a time (measured 27 Nov 2026);
        // one past domStepSlowMs, a frame's worth, is kept but puts the next drawing domBackoffMs
        // off (refreshDom). The whole wait is counted in what the drawing cost, which spaces the
        // next one by domCostFactor: overcounted, it costs the clip freshness, never the game.
        const decoded = performance.now();
        const held = framesRun === framesBefore ? decoded - decoding : 0;
        job.slowest = Math.max(job.slowest || 0, held);
        job.spent = (job.spent || 0) + (decoded - decoding);
        if (job.windows) job.windows.push([decoding, decoded, held > rec.domStepMaxMs]);
        if (held > rec.domStepMaxMs) throw new Error(SLOW);
        pictures.push(picture);
      }
      if (late()) throw new Error('over budget');
      return pictures;
    }
    const parts = [];
    const tally = { raw: 0 };
    walkWhole(markupOf(root, parts, tally, null, null));
    if (tally.raw > shot.domBytesMax) throw new Error(CROWDED);
    if (late()) throw new Error('over budget');
    const picture = new Image();
    picture.src = address(parts.join(''));
    await picture.decode();
    return picture;
  };
  // The deadline is the job's, so whatever time the copies took comes out of it.
  const withBudget = (work, job) => new Promise((resolve, refuse) => {
    const timer = setTimeout(() => { job.stop.abort(); refuse(new Error('over budget')); }, Math.max(0, job.deadline - performance.now()));
    work.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); job.stop.abort(); refuse(error); });
  });
  const takeShot = (origin, id) => {
    const now = performance.now();
    if (shooting || now - lastShot < shot.intervalMs) { answerShot(origin, id, { ok: false, reason: 'busy' }); return; }
    const attempt = ++shooting;
    lastShot = now;
    const release = setTimeout(() => { if (shooting === attempt) shooting = 0; }, shot.timeoutMs);
    // The interval is for pictures actually taken. A capture that failed (blank, no
    // canvas) frees the next press at once, or the page would be told busy when it is not.
    const finish = (body) => { clearTimeout(release); if (shooting === attempt) shooting = 0; if (!body.ok) lastShot = -Infinity; answerShot(origin, id, body); };
    nextFrame(async () => {
      const started = performance.now();
      try {
        const canvases = visibleCanvases();
        const scale = Math.min(1, shot.edgePx / Math.max(innerWidth, innerHeight));
        const blankCanvas = () => {
          const made = makeCanvas();
          made.width = Math.max(1, Math.round(innerWidth * scale));
          made.height = Math.max(1, Math.round(innerHeight * scale));
          const context = made.getContext('2d');
          context.fillStyle = groundOf();
          context.fillRect(0, 0, made.width, made.height);
          return { canvas: made, context: context };
        };
        // Everything that has to be read in this frame is read before the first await: the
        // canvases alone, which is the picture if the page cannot be drawn, and a copy of
        // each canvas and each playing video for the page's drawing to use in its place.
        const alone = blankCanvas();
        const snapshots = new Map();
        // Each game canvas is read once, into its copy, and the canvases-alone picture is
        // drawn from the copies, so a WebGL buffer is only asked for its pixels the once.
        //
        // Each copy is made at the size it will be drawn, its box on screen at the picture's
        // scale, rather than at the canvas's own resolution: a 4096 px canvas shown in a small
        // box was copied and encoded whole, 2.65 s and 42 MB measured, so the budget ran out
        // and the HUD was lost (review, 5 Oct 2026). A video off screen is not copied at all.
        const reduced = (source, rect) => {
          const still = makeCanvas();
          const fit = Math.min(1, shot.edgePx / Math.max(rect.width * scale, rect.height * scale, 1));
          still.width = Math.max(1, Math.round(rect.width * scale * fit));
          still.height = Math.max(1, Math.round(rect.height * scale * fit));
          still.getContext('2d').drawImage(source, 0, 0, still.width, still.height);
          return still;
        };
        for (const item of canvases) {
          const still = reduced(item.canvas, item.rect);
          snapshots.set(item.canvas, still);
          alone.context.drawImage(still, item.rect.left * scale, item.rect.top * scale, item.rect.width * scale, item.rect.height * scale);
        }
        everywhere('video').forEach((video) => {
          if (video.readyState < 2 || !video.videoWidth) return;
          const rect = video.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) return;
          try { snapshots.set(video, reduced(video, rect)); } catch { /* Not drawable. */ }
        });
        let out = null;
        let drewBlankPage = false;
        let crowded = false;
        try {
          const job = { deadline: started + shot.domBudgetMs, bytes: 0, ...pageCaches(), scale: scale,
            stop: new AbortController(), active: 0, queue: [] };
          const page = await withBudget(drawPage(snapshots, innerWidth, innerHeight, job), job);
          const whole = blankCanvas();
          whole.context.drawImage(page, 0, 0, whole.canvas.width, whole.canvas.height);
          // Reading it back is also the test of whether the browser let it be read: one
          // that taints a canvas for a foreignObject throws here, and the canvases go alone.
          if (uniform(whole.canvas)) drewBlankPage = true; else out = whole.canvas;
        } catch (error) {
          // Over budget, refused, or too much to carry: the canvases alone.
          crowded = error instanceof Error && error.message === CROWDED;
        }
        if (!out) {
          if (!canvases.length) { finish({ ok: false, reason: drewBlankPage ? 'blank' : crowded ? 'crowded' : 'no-canvas' }); return; }
          if (uniform(alone.canvas)) { finish({ ok: false, reason: 'blank' }); return; }
          out = alone.canvas;
        }
        for (const quality of shot.jpegQualities) {
          const image = await encode(out, quality);
          if (image && image.size > 0 && image.size <= shot.bytesMax) {
            finish({ ok: true, image: image, width: out.width, height: out.height });
            return;
          }
        }
        finish({ ok: false, reason: 'too-large' });
      } catch {
        finish({ ok: false, reason: 'failed' });
      }
    });
  };

  // RECORD AND INSTANT REPLAY (22 Nov 2026). The page cannot read this document's pixels, so
  // when a player records, the page asks here and this encodes what the game draws. After
  // each of the game's animation frames, the visible canvases are drawn into one picture at
  // the size the page asked for and handed to the browser's video encoder (WebCodecs), which
  // on most machines is the hardware's own and costs the game almost nothing. The game's
  // sound is tapped where every realtime context reaches the speakers (outputFor above).
  // Encoded pieces go to the page every flushMs, and the page keeps them on the player's
  // device: an MP4 is only ever written there, from pieces already encoded, so Stop costs
  // no rendering. The page treats every piece as the game's claim, as it does a screenshot.
  //
  // Frames are paced to fpsMax and dropped, never queued, while the encoder is behind, so a
  // slow machine records fewer frames rather than playing slower. Canvases and videos are
  // drawn every frame and the page's HTML in layers between them, redrawn only as it changes
  // (WHAT THE PLAYER SEES, below), and media elements are heard as well as Web Audio (SOUND
  // FROM <audio> AND <video>). Known gap, accepted: a game that draws outside
  // requestAnimationFrame records its last frame.
  const rec = __OG_RECORDING__;
  const recordId = /^[A-Za-z0-9_-]{16,64}$/;
  let recording = null;
  // Starts waiting for the last recording to let go (startRecord), so a stop can reach one.
  const startsWaiting = new Set();
  // The part of this frame the player can see, as the parent last told it (its pinch
  // zoom crops the frame in ways this frame's own visualViewport never shows).
  let bridgeView = null;
  const parseBridgeView = (view) => {
    if (!view || typeof view !== 'object') return null;
    const { left, top, width, height, scale } = view;
    if (![left, top, width, height, scale].every((value) => typeof value === 'number' && Number.isFinite(value))) return null;
    if (width < 8 || height < 8 || left < 0 || top < 0 || scale < 0.2 || scale > 10) return null;
    return { left, top, width, height, scale, zoomed: true, fromBridge: true };
  };
  const tellRecord = (session, body, transfer) => {
    try { host.postMessage(Object.assign({ og: 1, type: 'record', id: session.id }, body), session.origin, transfer || []); } catch { /* The page went away. */ }
  };
  const evenOf = (value) => Math.max(2, Math.round(value / 2) * 2);
  // The long side gets the long edge whichever way the game faces: 1920x1080 for a wide
  // game, 1080x1920 for a tall one, and each shrinks until the short side fits too.
  // What the player is looking at: under a pinch zoom the visual viewport is a part of
  // the layout viewport, magnified, and a recording of the whole layout shows the game
  // shrunk in its top-left with the rest black (Rust Cannon in its frame, 29 Nov 2026).
  // Unzoomed, this is the layout viewport itself and nothing below behaves any differently.
  const viewRect = () => {
    if (bridgeView) return bridgeView;
    try {
      const vv = typeof visualViewport !== 'undefined' ? visualViewport : null;
      if (vv && vv.width > 0 && vv.height > 0 && Math.abs((vv.scale || 1) - 1) > 0.01) {
        return { left: vv.offsetLeft || 0, top: vv.offsetTop || 0, width: vv.width, height: vv.height, scale: vv.scale || 1, zoomed: true };
      }
    } catch { /* No visual viewport to ask: the layout is the view. */ }
    return { left: 0, top: 0, width: innerWidth, height: innerHeight, scale: 1, zoomed: false };
  };
  // A WIDE STAGE HOLDS ITS STEP'S PIXELS (6 Dec 2026). The long side took the step's edge and
  // the short side fell where the shape put it, so the wider the stage, the fewer pixels a step
  // held: The After Market across an ultrawide screen, 3.56 times as wide as tall, recorded
  // 1280x360 at the 720p step, half the pixels of 1280x720, and 1920x540 at the 1080p one. A
  // stage wider than 16:9 is now brought up to wideFill of the pixels its step holds at 16:9
  // (all of them, at 1), at the step's own bitrate, which was set for that many: 1812x508 and
  // 2716x764 there. Never past the pixels the stage is drawn at on this screen, so a stage
  // 1920 across still records 1920 across and nothing is enlarged to be encoded, and never
  // past 4096 on its long side, which is as wide as the page takes a picture (protocol.ts) and
  // as wide as most hardware H.264 encoders go. Only for a hardware encoder on a desktop: a
  // software encoder pays for every pixel in the game's own cores, and a phone is where the
  // encoder's work costs most, so both record the picture they always did, as a tall stage
  // does. And it is the first thing given back: a copy that costs the game too much takes
  // the picture back to the plain one before it takes anything else (govern).
  // The third argument asks for the picture as it was before this, for an encoder that will not take
  // the fuller one (videoConfigFor, reshape).
  const outputSize = (edge, shortEdge, plain) => {
    const view = viewRect();
    const aspect = Math.max(0.25, Math.min(4, (view.width || 16) / (view.height || 9)));
    let width = aspect >= 1 ? edge : edge * aspect;
    let height = aspect >= 1 ? edge / aspect : edge;
    if (Math.min(width, height) > shortEdge) {
      const scale = shortEdge / Math.min(width, height);
      width *= scale; height *= scale;
    }
    if (!plain && rec.wideFill > 0 && aspect > edge / shortEdge) {
      const drawn = (view.width || 0) * (view.scale || 1) * (devicePixelRatio || 1);
      const grow = Math.min(Math.sqrt(rec.wideFill * edge * shortEdge / (width * height)), drawn / width, 4096 / width);
      if (grow > 1) { width *= grow; height *= grow; }
    }
    return { width: evenOf(width), height: evenOf(height) };
  };
  // The pictures a step may be, the fuller first: two for a wide stage, one for any other.
  const sizesFor = (edges) => {
    const full = outputSize(edges[0], edges[1]);
    const plain = outputSize(edges[0], edges[1], true);
    return full.width === plain.width && full.height === plain.height ? [{ size: plain, plain: false }] : [{ size: full, plain: false }, { size: plain, plain: true }];
  };
  // AN ENCODER THE BROWSER SAID YES TO CAN STILL FAIL, and one that does is not asked for again
  // on this page (26 Nov 2026). isConfigSupported answers for the configuration, not for the
  // machine as it is now: a hardware HEVC encoder can refuse at configure, or error once it
  // has started, and until then the session ended "failed" and the page left Replay greyed
  // out for the rest of the play (seen on Gravebound). Now a configuration that errors before
  // its first frame, or twice after, is set aside, and the next start takes the next one down
  // the list, H.264 after HEVC. The browser's answers are kept too, so a start after the first
  // costs no probes, where the first can take seconds on a game busy loading.
  const encoderAnswers = new Map();
  const encoderFailures = new Map();
  const refusedEncoders = new Set();
  const encoderKey = (config) => config.codec + ' ' + config.width + 'x' + config.height + ' ' + config.hardwareAcceleration;
  const encoderFailed = (config, encoded) => {
    const key = encoderKey(config);
    const failures = (encoderFailures.get(key) || 0) + 1;
    encoderFailures.set(key, failures);
    if (!encoded || failures >= 2) refusedEncoders.add(key);
  };
  const videoConfigFor = async (compactOnly) => {
    if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function' || typeof OffscreenCanvas !== 'function') return null;
    const sizes = [];
    // HEVC FIRST, WHERE THE HARDWARE ENCODES IT (23 Nov 2026). About the picture H.264 gives at
    // half the bits, so 1440p fits in what 1080p H.264 took, and a stage drawn at 1440 or more
    // physical pixels records at 1440p. The browser's hardware encoder only, never software:
    // a software HEVC encoder at 1440p60 would cost the game its frames. Chosen deliberately over
    // the playback cost, since Firefox on Mac and Linux and some older Android phones cannot
    // play the file; the site, iPhone, Mac and Chrome or Edge on Windows can.
    if (!compactOnly) {
      const view = viewRect();
      const physical = Math.max(view.width || 0, view.height || 0) * view.scale * (devicePixelRatio || 1);
      const edges = physical >= rec.hevcScreenPx ? [rec.hevcEdge, rec.hevcShortEdge] : [rec.edge, rec.shortEdge];
      sizes.push({ edges: edges, bitrate: edges[0] === rec.hevcEdge ? rec.hevcBitsPerSecond : rec.hevcCompactBitsPerSecond,
        hardware: ['prefer-hardware'], codecs: ['hvc1.1.6.L153.B0', 'hvc1.1.6.L150.B0', 'hvc1.1.6.L123.B0'] });
      sizes.push({ edges: [rec.edge, rec.shortEdge], bitrate: rec.bitsPerSecond, hardware: ['prefer-hardware'] });
    }
    sizes.push({ edges: [rec.compactEdge, rec.compactShortEdge], bitrate: rec.compactBitsPerSecond, hardware: ['prefer-hardware', 'no-preference'] });
    // High, Main, then Constrained Baseline, at level 4.2, which covers 1080p at 60.
    const avc = ['avc1.64002A', 'avc1.4D002A', 'avc1.42E02A'];
    // For a hardware encoder on a desktop, a wide stage's fuller picture first and then the
    // plain one at the same step, before a software encoder or any smaller step: an encoder
    // that will not take the wider picture loses nothing by it. Anything else is asked for
    // the plain picture alone (A WIDE STAGE HOLDS ITS STEP'S PIXELS).
    for (const choice of sizes) for (const hardwareAcceleration of choice.hardware) {
      const fuller = hardwareAcceleration === 'prefer-hardware' && !compactOnly;
      for (const shape of fuller ? sizesFor(choice.edges) : [{ size: outputSize(choice.edges[0], choice.edges[1], true), plain: true }]) {
        for (const codec of choice.codecs || avc) {
          const hevc = codec.startsWith('hvc1');
          const config = { codec: codec, width: shape.size.width, height: shape.size.height, bitrate: choice.bitrate,
            framerate: hardwareAcceleration === 'prefer-hardware' ? rec.fpsMax : Math.min(rec.fpsMax, rec.softwareFpsMax),
            hardwareAcceleration: hardwareAcceleration, latencyMode: 'realtime' };
          if (hevc) config.hevc = { format: 'hevc' }; else config.avc = { format: 'avc' };
          const key = encoderKey(config);
          if (refusedEncoders.has(key)) continue;
          let supported = encoderAnswers.get(key);
          if (supported === undefined) {
            try {
              const answer = await VideoEncoder.isConfigSupported(config);
              supported = !!(answer && answer.supported);
            } catch { supported = false; }
            encoderAnswers.set(key, supported);
          }
          if (supported) return { config: config, edges: choice.edges, hardware: hardwareAcceleration === 'prefer-hardware', plain: shape.plain };
        }
      }
    }
    return null;
  };
  const audioConfigFor = async (sampleRate) => {
    if (typeof AudioEncoder !== 'function' || typeof AudioData !== 'function') return null;
    // AAC where the platform encodes it (macOS, Windows), at the game's own rate; Opus
    // elsewhere, which takes 48 kHz, so a 44.1 kHz game is resampled in the tap below.
    for (const codec of ['mp4a.40.2', 'opus']) {
      const config = { codec: codec, sampleRate: codec === 'opus' ? 48000 : sampleRate, numberOfChannels: 2, bitrate: rec.audioBitsPerSecond };
      try {
        const answer = await AudioEncoder.isConfigSupported(config);
        if (answer && answer.supported) return config;
      } catch { /* Try the next. */ }
    }
    return null;
  };
  // The tap is a worklet with no outputs, which a browser runs for as long as its context
  // runs, since process() keeps answering true. It hands the page about 2048 frames at a
  // time. Loaded from a blob: address, which every runtime contract's script-src allows.
  // SILENCE IS SENT TOO (27 Nov 2026). While nothing is connected to the ear, a browser hands
  // process() no channels at all, and the tap used to send nothing then. World at War Zombies
  // stops its menu music and leaves that context running when a map loads, and plays the map
  // through a second one: the quiet first context still set the track's pace (below) and sent
  // no blocks to pace by, so every block of the map's sound was queued and dropped, and the owner's
  // clip went silent at the load. A block of silence is a quantum of zeros, so a running
  // context always keeps time. Since a tap now always has something to say, untap tells it to
  // stop, or a recording's taps would post silence for the life of the page.
  // Each batch carries its context's time at its first frame, which is what places it on the
  // pictures' clock (soundAt, below), and the wall clock's reading there, which says on which
  // side of a stretch the context did not render the batch sounded.
  const TAP = "registerProcessor('og-record-tap', class extends AudioWorkletProcessor { constructor() { super(); this.parts = []; this.size = 0; this.at = 0; this.wall = 0; this.done = false; this.quiet = new Float32Array(typeof renderQuantumSize === 'number' ? renderQuantumSize : 128); this.port.onmessage = () => { this.done = true; }; } process(inputs) { if (this.done) return false; if (!this.size) { this.at = currentTime; this.wall = Date.now(); } const input = inputs[0]; if (input && input.length) { const left = input[0]; const right = input[1] || input[0]; this.parts.push([left.slice(), right.slice()]); this.size += left.length; } else { this.parts.push([this.quiet, this.quiet]); this.size += this.quiet.length; } if (this.size >= 2048) { this.port.postMessage({ at: this.at, wall: this.wall, sent: Date.now(), parts: this.parts }); this.parts = []; this.size = 0; } return true; } });";
  let tapUrl = null;
  // Linear resampling, carried across blocks so the joins do not click: phase is where
  // the next output sample falls, in input samples from the start of the next block.
  const resampler = (step) => {
    const carry = { phase: 0, last: [0, 0] };
    return (left, right) => {
      if (step === 1) return [left, right];
      const out = [[], []];
      const input = [left, right];
      let phase = carry.phase;
      while (phase < left.length - 1) {
        const index = Math.floor(phase);
        const fraction = phase - index;
        for (let c = 0; c < 2; c++) {
          const a = index < 0 ? carry.last[c] : input[c][index];
          const b = input[c][index + 1];
          out[c].push(a + (b - a) * fraction);
        }
        phase += step;
      }
      carry.phase = phase - left.length;
      carry.last = [left[left.length - 1], right[right.length - 1]];
      return [Float32Array.from(out[0]), Float32Array.from(out[1])];
    };
  };
  // ONE TRACK FROM EVERY CONTEXT. A game may play music on one context and effects on
  // another, or close one and make the next. Each context gets its own tap, resampled to the
  // track's rate; the first running one sets the pace, and the others' sound is added to it
  // as it arrives, up to half a second of it, so a context that stalls cannot drag the track.
  // Running, not merely open: a suspended context renders nothing, so pacing on one left
  // every other context queueing and dropping its sound, and the clip went silent while
  // the game played on (Greptile on opengamehq/opengame#27). The pace is chosen again for
  // every block, so a context suspended or resumed mid-recording hands it on.
  const takeFrames = (tap, count) => {
    const left = new Float32Array(count);
    const right = new Float32Array(count);
    let at = 0;
    while (at < count && tap.queue.length) {
      const [l, r] = tap.queue[0];
      const take = Math.min(count - at, l.length);
      left.set(l.subarray(0, take), at); right.set(r.subarray(0, take), at);
      at += take;
      if (take === l.length) tap.queue.shift(); else tap.queue[0] = [l.subarray(take), r.subarray(take)];
    }
    tap.queued -= at;
    return [left, right];
  };
  const paceTap = (session) => {
    // A running context first: one the game suspended (often while a cutscene video plays)
    // never runs its worklet.
    let open = null;
    for (const tap of session.taps.values()) {
      if (!tap) continue;
      if (tap.context.state === 'running') return tap;
      if (!open && tap.context.state !== 'closed') open = tap;
    }
    return open;
  };
  // WHEN A BLOCK SOUNDED, ON THE PICTURES' CLOCK. By the context's own time at the block's
  // first frame, not by when its message reached this thread: a main thread held by the game
  // hands over a burst of blocks that sounded one after another, and timed on arrival they
  // read as late. The context's time stands still while it is suspended or its device stalls,
  // so the wall time it did not render is read off getOutputTimestamp, whose two clocks drift
  // apart by exactly that. Where the context's time sits on the page's clock is read from
  // arrivals, the earliest any block implies, since a message can only be held up and never
  // arrive early. Where the output gives no timestamp, a suspended stretch goes unseen and its
  // sound follows straight on, as it did before.
  //
  // WHICH SIDE OF THE STRETCH A BLOCK SOUNDED ON (Greptile on #3451). The output's timestamp is
  // read when a block's message is handled, not when the block sounded. A thread the game held
  // across a suspend and a resume hands over, together, blocks from before the stretch and
  // blocks from after it, and read with the newest offset the ones from before were placed
  // after a silence that belongs behind them. So a step in the offset is not applied at once.
  // It happened somewhere between the context time of the last reading without it and that of
  // the first with it: a block from before that span keeps the old offset, one from after it
  // takes the new, and one inside it is told by the tap's own wall clock, which moved on by the
  // stretch between the last block before it and the first after. That clock only chooses the
  // side; the size of the stretch is still the output's. A tap that sends no wall clock takes
  // the step at once, as before.
  //
  // HOW LONG A MESSAGE WAITED IS TAKEN OFF ITS ARRIVAL (#4199). The earliest arrival is only
  // right once one block has reached this thread unheld, and a game is busiest where a session
  // starts: with every block of the first second or two held up by a different amount, the
  // sound's place moved earlier a few tens of milliseconds at a time, and each time that came
  // to a tenth of a second encodeMix left that much sound out, a second or more into the clip.
  // So the tap says when it sent each batch, by its own wall clock, and the same clock read
  // here says how long the message waited: taken off, every block arrives as if the thread
  // had been free, the first included. A tap that sends no such time is placed by its
  // arrivals alone, as before.
  //
  // A WALL CLOCK THAT WAS SET IS NOT BELIEVED (the reviews of #4211). Set forward a second
  // while a batch waits, it would read as a second's wait, and the sound's place only ever
  // moves earlier, so that second of sound would be left out for good. The wall clock less the
  // page's own, which cannot be set, is read as each tap begins and at every arrival: when it
  // has moved, the clock was set since the last reading, and no batch sent before this one
  // noticed it is believed, since any of them may have been sent by the old clock. A wait
  // that comes out negative is not one either. Not believed, a batch is placed by its arrival.
  //
  // AN OUTPUT THAT SAYS IT IS AT ZERO IS NOT READ (#4667). On a busy machine Chrome answers, for
  // one reading in the middle of play, a context time of 0 beside the time of day now. Read, it
  // is the whole of the context's life not rendered: the sound's place moved earlier by seconds,
  // for good, and encodeMix left that much of the game's sound out of the clip.
  // Only a block that begins at zero itself can sound while the output is there.
  const IDLE_STEP_MS = 50;
  const WALL_SLACK_MS = 100;
  const WALL_SET_MS = 5;
  let wallAhead = null;
  let wallSetAt = -Infinity;
  const heldFor = (sent) => {
    const now = performance.now();
    const ahead = Date.now() - now;
    if (wallAhead === null) wallSetAt = now;
    else if (Math.abs(ahead - wallAhead) > WALL_SET_MS) wallSetAt = now;
    wallAhead = ahead;
    if (typeof sent !== 'number' || !Number.isFinite(sent)) return 0;
    const sentAt = sent - ahead;
    return sentAt > wallSetAt && sentAt < now ? now - sentAt : 0;
  };
  const soundAt = (tap, at, spanMs, wall, sent) => {
    if (typeof at !== 'number' || !Number.isFinite(at)) return performance.now() - spanMs;
    let stamp = null;
    try { stamp = typeof tap.context.getOutputTimestamp === 'function' ? tap.context.getOutputTimestamp() : null; } catch { stamp = null; }
    if (stamp && stamp.performanceTime > 0 && (stamp.contextTime > 0 || at === 0)) {
      const offset = stamp.performanceTime - stamp.contextTime * 1000;
      if (tap.outputOffset === null) tap.outputOffset = offset;
      const read = offset - tap.outputOffset;
      if (tap.ahead) {
        if (Math.abs(read - tap.ahead.idle) > IDLE_STEP_MS) tap.ahead.by = stamp.contextTime;
        tap.ahead.idle = read;
      } else if (Math.abs(read - tap.idle) > IDLE_STEP_MS) tap.ahead = { idle: read, by: stamp.contextTime };
      else {
        tap.idle = read;
        tap.seenAt = stamp.contextTime;
        // The output has passed a block whose wall clock had leapt and shows no stretch: the
        // clock was set, so its next reading is taken as it comes.
        if (tap.leapAt !== null && stamp.contextTime >= tap.leapAt) { tap.wall = null; tap.leapAt = null; }
      }
    }
    const reading = typeof wall === 'number' && Number.isFinite(wall) ? wall - at * 1000 : null;
    let idle = tap.idle;
    if (tap.ahead) {
      const size = tap.ahead.idle - tap.idle;
      const moved = reading === null || tap.wall === null ? Infinity : reading - tap.wall;
      if (at >= tap.ahead.by || (at > tap.seenAt && (size < 0 || moved >= size - WALL_SLACK_MS))) {
        idle = tap.idle = tap.ahead.idle;
        tap.seenAt = tap.ahead.by;
        tap.ahead = null;
        tap.wall = reading;
        tap.leapAt = null;
      }
      // Two stretches inside one held burst: the sound between them sits after the first.
      else if (at > tap.seenAt && moved > WALL_SLACK_MS) idle = tap.idle + moved;
    }
    else if (reading !== null) {
      // A leap with no step read yet is the stretch itself, seen by the tap before the output
      // says so: the reading from before it is kept, to measure the step against.
      if (tap.wall === null || reading - tap.wall <= WALL_SLACK_MS) tap.wall = reading;
      else if (tap.leapAt === null) tap.leapAt = at;
    }
    const arrived = performance.now() - spanMs - heldFor(sent);
    const base = arrived - at * 1000 - idle;
    // So no block is placed after it arrived, a leap in the output's timestamp included.
    if (tap.base === null || base < tap.base) tap.base = base;
    return tap.base + at * 1000 + idle;
  };
  const sendSound = (mix, at, frames, data) => {
    try {
      const audio = new AudioData({ format: 'f32-planar', sampleRate: mix.config.sampleRate, numberOfFrames: frames, numberOfChannels: 2, timestamp: Math.round(at), data: data });
      mix.encoder.encode(audio);
      audio.close();
    } catch { /* One lost block is a click, not a failed recording. */ }
  };
  // Silence owed is sent a second at a time and at most this much of it per block that
  // arrives, so a long stretch is paid off over the next few seconds rather than queued at
  // the encoder all at once, a third of a megabyte a second. Sound that arrives meanwhile
  // waits behind it, in order. A save and a stop pay off what still waits before they drain
  // the encoder (payWaiting).
  const SILENCE_PER_BLOCK_SECONDS = 2;
  const sendWaiting = (mix) => {
    const rate = mix.config.sampleRate;
    let budget = rate * SILENCE_PER_BLOCK_SECONDS;
    while (mix.waiting.length) {
      const item = mix.waiting[0];
      if (item.data) { sendSound(mix, item.at, item.frames, item.data); mix.waiting.shift(); continue; }
      if (budget <= 0) return;
      const frames = Math.min(item.frames, budget, rate);
      if (!mix.quiet || mix.quiet.length < frames * 2) mix.quiet = new Float32Array(rate * 2);
      sendSound(mix, item.at, frames, mix.quiet.subarray(0, frames * 2));
      item.at += frames / rate * 1e6;
      item.frames -= frames;
      budget -= frames;
      if (!item.frames) mix.waiting.shift();
    }
  };
  // A SAVE TAKES WHAT WAITS (Greptile on #3451). What waits goes only when another block
  // arrives, and after a long stretch a context that is suspended again sends none: a save or
  // a stop then drained the encoder and cut the clip without the sound waiting behind the
  // silence. So both pay it off first, two seconds of silence at a time with the encoder given
  // room between, until the time they are given runs out. What is left then is let go at a
  // stop, and goes on being paid after a save.
  const payWaiting = async (mix, until) => {
    while (mix.waiting && mix.waiting.length && mix.encoder.state === 'configured') {
      sendWaiting(mix);
      while (mix.waiting.length && mix.encoder.state === 'configured' && mix.encoder.encodeQueueSize > 2 && performance.now() < until) await new Promise((resolve) => nativeSetTimeout.call(globalThis, resolve, 4));
      if (performance.now() >= until) return;
    }
  };
  const encodeMix = (session, tap, left, right, at) => {
    const mix = session.mix;
    if (!mix || mix.encoder.state !== 'configured') return;
    const frames = left.length;
    if (!frames) return;
    if (paceTap(session) !== tap) {
      tap.queue.push([left, right]);
      tap.queued += frames;
      while (tap.queued > mix.config.sampleRate / 2 && tap.queue.length) tap.queued -= tap.queue.shift()[0].length;
      return;
    }
    // What this tap queued while another set the pace is older than this block: dropped,
    // or it would be mixed in later, out of time, should the pace move back.
    if (tap.queued) { tap.queue = []; tap.queued = 0; }
    const data = new Float32Array(frames * 2);
    data.set(left, 0); data.set(right, frames);
    for (const other of session.taps.values()) {
      if (!other || other === tap) continue;
      const [l, r] = takeFrames(other, frames);
      for (let i = 0; i < frames; i++) { data[i] += l[i]; data[frames + i] += r[i]; }
    }
    const rate = mix.config.sampleRate;
    const span = frames / rate * 1e6;
    // A STRETCH NOTHING RENDERED IS SILENCE IN THE TRACK, NOT A JUMP IN ITS STAMPS. Timed on
    // the same clock as the pictures (soundAt), and when the sound falls a tenth of a second
    // behind them (a context the game suspended, a hidden tab) the gap is filled with
    // silence. Until 12 Dec 2026 the block's stamp was moved forward instead, and Chrome's
    // AudioEncoder throws that away: it stamps what it hands back from its first input and
    // the frames it has counted since, so every gap came out of the track and the sound after
    // it played early by that much for the rest of the clip: a 7:58 clip lost 1.64 s that way
    // and sounded every shot 1.64 s before its picture. Filled, the frames the encoder counts
    // and the pictures' clock stay one. The other way, sound placed ahead of its time (a
    // context's first message held up, so its place was read late) catches up by leaving out
    // frames once it is a tenth of a second ahead, until it is level: a short hole in the
    // sound rather than a whole clip late. No stamp is ever moved back: the encoder keeps its
    // first and counts from there.
    const due = ((typeof at === 'number' ? at : performance.now() - span / 1000) - session.start) * 1000;
    if (!mix.waiting) mix.waiting = [];
    if (mix.next < 0) mix.next = Math.max(0, due);
    else if (due - mix.next > 1e5) {
      const owed = Math.round((due - mix.next) / 1e6 * rate);
      mix.waiting.push({ at: mix.next, frames: owed, data: null });
      mix.next += owed / rate * 1e6;
    }
    else if (mix.next - due > 1e5 || (mix.catching && mix.next > due)) {
      mix.catching = true;
      const skip = Math.min(frames, Math.round((mix.next - due) / 1e6 * rate));
      if (skip === frames) return;
      const kept = new Float32Array((frames - skip) * 2);
      kept.set(data.subarray(skip, frames), 0); kept.set(data.subarray(frames + skip), frames - skip);
      mix.catching = false;
      mix.waiting.push({ at: mix.next, frames: frames - skip, data: kept });
      mix.next += (frames - skip) / rate * 1e6;
      sendWaiting(mix);
      return;
    }
    mix.waiting.push({ at: mix.next, frames: frames, data: data });
    mix.next += span;
    sendWaiting(mix);
  };
  const untap = (session) => {
    for (const tap of session.taps.values()) {
      if (!tap) continue;
      try { nativeDisconnect.call(tap.input, tap.node); } catch { /* Already gone. */ }
      tap.node.port.onmessage = null;
      try { tap.node.port.postMessage('stop'); } catch { /* Already gone. */ }
    }
    session.taps.clear();
  };
  const tapContext = async (session, context) => {
    if (session.taps.has(context) || session.mix === false || !context.audioWorklet || typeof AudioWorkletNode !== 'function') return;
    session.taps.set(context, null);
    try {
      if (!session.mix) {
        const config = await audioConfigFor(context.sampleRate);
        if (!config) { session.mix = false; return; }
        if (!session.mix) {
          // An encoder that fails takes every tap with it, or the worklets run for the life
          // of the document posting blocks nobody encodes.
          const encoder = new AudioEncoder({
            output: (chunk, meta) => queueChunk(session, 'a', chunk, meta),
            error: () => { untap(session); session.mix = false; },
          });
          encoder.configure(config);
          session.mix = { encoder: encoder, config: config, next: -1 };
        }
      }
      tapUrl = tapUrl || URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
      await context.audioWorklet.addModule(tapUrl);
      if (session.stopped || !session.mix || context.state === 'closed') { session.taps.delete(context); return; }
      heldFor();
      const node = new AudioWorkletNode(context, 'og-record-tap', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
      const tap = { context: context, node: node, input: tapInputFor(context), queue: [], queued: 0, resample: resampler(context.sampleRate / session.mix.config.sampleRate),
        base: null, idle: 0, outputOffset: null, ahead: null, seenAt: -Infinity, wall: null, leapAt: null };
      node.port.onmessage = (event) => {
        if (session.stopped || !session.mix) return;
        const parts = event.data.parts.map((part) => tap.resample(part[0], part[1]));
        const frames = parts.reduce((sum, part) => sum + part[0].length, 0);
        const left = new Float32Array(frames);
        const right = new Float32Array(frames);
        let at = 0;
        for (const part of parts) { left.set(part[0], at); right.set(part[1], at); at += part[0].length; }
        encodeMix(session, tap, left, right, soundAt(tap, event.data.at, frames / session.mix.config.sampleRate * 1000, event.data.wall, event.data.sent));
      };
      nativeConnect.call(tap.input, node);
      session.taps.set(context, tap);
      context.addEventListener('statechange', () => { if (context.state === 'closed') session.taps.delete(context); });
    } catch {
      session.taps.delete(context);
    }
  };
  // SOUND FROM <audio> AND <video> (23 Nov 2026). OG Snipes plays its loading music, its menu
  // sounds and its cutscenes' sound through media elements, which never pass through a Web
  // Audio context, so none of it was in the track. Each one the game plays (tracked by play
  // and muted above, detached new Audio() included) is captured with captureStream, which
  // copies the element's sound without changing what reaches the speakers, into one context
  // of the recording's own that the tap below listens to like any other. An element the game
  // routed into Web Audio itself is already heard there and is left alone. A file from
  // another origin cannot be captured and stays out. Firefox's mozCaptureStream moves the
  // sound off the speakers rather than copying it, so it is not used.
  // The game's own level for the element, which the player's volume never touches (the
  // receiver scales the element by the player's level on top, and the copy is taken before
  // that): a muted cutscene stays silent and music at 0.2 stays at 0.2.
  // For a stream an element plays, heard from the stream itself (below), paused is silent too:
  // a capture goes quiet by itself when its element pauses, and the stream goes on sounding
  // (Greptile on #2453). Only there, since a capture is made from inside play(), before the
  // element stops being paused, and its first sound must not wait for the play event.
  const ownLevel = (element, borrowed) => desired.get(element) || (borrowed && element.paused) ? 0 : ownVolume.has(element) ? ownVolume.get(element) : 1;
  const levelTap = (session, element) => {
    const entry = session.mediaTaps.get(element);
    if (entry) entry.level.gain.value = ownLevel(element, entry.borrowed);
  };
  const tapElement = (session, element) => {
    if (session.mix === false || session.stopped || routed.has(element) || session.mediaTaps.has(element)) return;
    if (typeof AudioContext !== 'function') return;
    // AN ELEMENT PLAYING A STREAM IS HEARD FROM THAT STREAM (27 Nov 2026). Chrome's capture of
    // such an element shares the stream's own tracks, so stopping what it returned stopped the
    // game's: a video showing a canvas's stream went black when a recording let it go. Its sound
    // tracks are listened to as they are, and never stopped here; only a capture made here is.
    // By its shape rather than instanceof, so a stream made in another frame counts too.
    const own = element.srcObject;
    const borrowed = Boolean(own) && typeof own.getAudioTracks === 'function' && typeof own.addEventListener === 'function';
    if (!borrowed && typeof element.captureStream !== 'function') return;
    let stream;
    try { stream = borrowed ? own : element.captureStream(); } catch { return; }
    if (!session.mediaContext) {
      try { session.mediaContext = new AudioContext(); } catch { return; }
    }
    const context = session.mediaContext;
    const level = context.createGain();
    level.gain.value = ownLevel(element, borrowed);
    nativeConnect.call(level, tapInputFor(context));
    const entry = { stream: stream, borrowed: borrowed, level: level, sources: new Map(), done: null, added: null, removed: null, attach: null, detach: null, playing: null };
    session.mediaTaps.set(element, entry);
    // ONLY THE SOUND (27 Nov 2026). A captured <video> carries a video track too, and Chrome
    // copies every decoded frame of it into that track on the game's own thread for as long as
    // the track lives, which was the whole recording: World at War Zombies' menu plays its map
    // previews as muted videos, each copied every frame for nothing. The pictures are drawn from
    // the element itself (drawMedia), so a video track captured here is stopped the moment it
    // appears.
    const attach = (track) => {
      if (track.kind === 'video') { if (!borrowed) { try { track.stop(); } catch { /* Gone. */ } } return; }
      if (session.stopped || track.kind !== 'audio' || entry.sources.has(track)) return;
      try {
        const source = context.createMediaStreamSource(new MediaStream([track]));
        nativeConnect.call(source, level);
        entry.sources.set(track, source);
      } catch { /* Not capturable; the rest of the track goes on. */ }
    };
    const detach = (track) => {
      const source = entry.sources.get(track);
      if (source) { try { source.disconnect(); } catch { /* Gone. */ } entry.sources.delete(track); }
    };
    stream.getTracks().forEach(attach);
    entry.attach = attach;
    entry.detach = detach;
    entry.playing = () => levelTap(session, element);
    element.addEventListener('pause', entry.playing);
    element.addEventListener('play', entry.playing);
    entry.added = (event) => attach(event.track);
    entry.removed = (event) => detach(event.track);
    stream.addEventListener('addtrack', entry.added);
    stream.addEventListener('removetrack', entry.removed);
    // An element that finished lets go of its copy, so a game that makes a new Audio() for
    // every shot does not pile them up over a long recording; playing again taps it again.
    entry.done = () => releaseElement(session, element);
    element.addEventListener('ended', entry.done);
    element.addEventListener('emptied', entry.done);
    if (context.state === 'suspended') context.resume().catch(() => {});
    void tapContext(session, context);
  };
  const releaseElement = (session, element) => {
    const entry = session.mediaTaps.get(element);
    if (!entry) return;
    session.mediaTaps.delete(element);
    element.removeEventListener('ended', entry.done);
    element.removeEventListener('emptied', entry.done);
    element.removeEventListener('pause', entry.playing);
    element.removeEventListener('play', entry.playing);
    for (const source of entry.sources.values()) { try { source.disconnect(); } catch { /* Gone. */ } }
    try { entry.level.disconnect(); } catch { /* Gone. */ }
    entry.stream.removeEventListener('addtrack', entry.added);
    entry.stream.removeEventListener('removetrack', entry.removed);
    if (!entry.borrowed) for (const track of entry.stream.getTracks()) { try { track.stop(); } catch { /* Gone. */ } }
  };
  const tapMedia = (session) => {
    if (session.mix === false || session.stopped) return;
    for (const reference of media) {
      const element = reference.deref();
      if (element && !element.paused) tapElement(session, element);
    }
    for (const element of session.mediaTaps.keys()) levelTap(session, element);
    // A track the game adds to or takes from its own stream by script raises no addtrack or
    // removetrack: each look takes any it has not heard yet and lets go of any the stream no
    // longer has, without stopping it, since it is the game's.
    for (const entry of session.mediaTaps.values()) {
      if (!entry.borrowed || !entry.attach) continue;
      const tracks = entry.stream.getAudioTracks();
      tracks.forEach(entry.attach);
      for (const track of [...entry.sources.keys()]) if (!tracks.includes(track)) entry.detach(track);
    }
    const context = session.mediaContext;
    if (context && context.state === 'suspended') context.resume().catch(() => {});
  };
  const untapMedia = (session) => {
    for (const element of [...session.mediaTaps.keys()]) releaseElement(session, element);
    if (session.mediaContext) { try { void session.mediaContext.close(); } catch { /* Closed. */ } session.mediaContext = null; }
  };
  // Every context that has sent sound to the speakers, now and as the game makes more, and
  // every media element it plays.
  const tapAudio = (session) => {
    for (const context of tapInputs.keys()) if (context.state !== 'closed' && context !== session.mediaContext) void tapContext(session, context);
    tapMedia(session);
  };
  const queueChunk = (session, kind, chunk, meta) => {
    if (session.closed) return;
    const data = new ArrayBuffer(chunk.byteLength);
    chunk.copyTo(data);
    const item = { k: kind, key: chunk.type === 'key', t: chunk.timestamp, d: chunk.duration || 0, data: data };
    if (meta && meta.decoderConfig) {
      const config = meta.decoderConfig;
      let description = null;
      if (config.description) {
        const view = ArrayBuffer.isView(config.description) ? config.description : new Uint8Array(config.description);
        description = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
      }
      item.config = { codec: config.codec, width: config.codedWidth || 0, height: config.codedHeight || 0,
        sampleRate: config.sampleRate || 0, channels: config.numberOfChannels || 0, description: description };
    }
    session.pending.push(item);
  };
  // Every flush says something, an empty list when nothing was encoded (a game that drew
  // nothing and played nothing for half a second), so the page can tell a quiet game from a
  // document that went away without a word.
  // A SAVE WAITS FOR THE ENCODERS. A hardware encoder hands back a frame within a frame;
  // a software one under load can hold a second or two, and a save cut before they come out
  // loses its end (measured on 23 Nov 2026: a 4 s recording on a software encoder came back
  // 2 s long). So a save drains both encoders before it answers. The next picture after a
  // drain is a keyframe, since an encoder may start afresh once flushed.
  const drainRecord = async (session) => {
    const began = performance.now();
    // A picture asked of the stage's stream is a moment on its way (THE STAGE'S OWN STREAM).
    try { await streamSettled(session); } catch { /* Keep what came. */ }
    try { if (session.encoder && session.encoder.state === 'configured') await session.encoder.flush(); } catch { /* Keep what came out. */ }
    // What waits is paid off first (payWaiting), for half of what the page waits for a drain,
    // so the flush after it still has its time.
    try { if (session.mix && session.mix.encoder.state === 'configured') { await payWaiting(session.mix, began + rec.drainTimeoutMs / 2); await session.mix.encoder.flush(); } } catch { /* Keep what came out. */ }
    session.lastKey = -1;
    if (session.closed) return;
    flushRecord(session);
    // With what the session has seen so far, for the clip's row: the pictures that came due and
    // those turned away at a full encoder, the frames a second the game itself drew, and what
    // handling one of a stream's pictures cost the game's thread, in milliseconds. A clip that
    // plays at 15 a second beside a game that drew 15 is the game's; beside 60, the recorder's.
    // The counts are kept a look at a time (govern), so the look in progress is added here: a
    // save a moment after a burst of pictures turned away says so (Greptile on #2711).
    tellRecord(session, { op: 'flushed', asked: session.asked, streamed: session.streamed, due: session.dueAll + session.dueCount, behind: session.behindAll + session.behindCount,
      gameFps: session.frameMs > 0 ? Math.round(session.frames * 10000 / session.frameMs) / 10 : null,
      streamMs: session.streamed > 0 ? Math.round(session.streamMs * 100 / session.streamed) / 100 : null });
  };
  const flushRecord = (session) => {
    const items = session.pending;
    session.pending = [];
    const transfer = [];
    for (const item of items) {
      transfer.push(item.data);
      if (item.config && item.config.description) transfer.push(item.config.description);
    }
    tellRecord(session, { op: 'chunks', items: items }, transfer);
  };
  // WHAT THE PLAYER SEES, EVERY FRAME (23 Nov 2026). Until audio-23 a recording drew the
  // canvases and nothing else, so OG Snipes' cutscenes (videos laid over its canvas) and its
  // loading screen (HTML over it) came out as the bare canvas colour, a grey rectangle for
  // as long as they ran. Now every canvas and video on screen is drawn each frame, in the
  // order the browser paints them, with its opacity, filter, blend mode and object-fit, and
  // the page's HTML is drawn into the layers between them (drawPage, above).
  //
  // The HTML is the costly part: a walk of the whole document on the game's own thread. So
  // it is redrawn only when the page has changed (a mutation, a running CSS animation, or
  // every domRefreshMs in case something like :hover changed it), in idle time, no sooner
  // than domCostFactor times what the last walk took, in steps none of which holds the thread
  // for long, and within domDeadlineMs: a page that takes longer is left out for domBackoffMs
  // rather than allowed to stutter the game. A game that is one canvas and nothing else walks
  // once, finds nothing to draw, and costs no more than it did.
  //
  // And it is checked. Where the browser reports long frames (long-animation-frame, or
  // longtask), a redraw during whose decoding or painting the game had one that its own scripts
  // do not account for is followed by a wait of domBackoffMs, doubling each time it happens
  // again, up to domStallMaxMs. So a page whose drawing still costs a frame on some machine
  // loses its HTML's freshness in the recording, never the game's smoothness.
  //
  // Paint order is approximated. Each canvas, video and element paints at the z-index of the
  // outermost stacking context it sits in (negative under what flows, positioned or z 0 over
  // it, positive over those), and in document order within one. Rotations and skews are not
  // drawn (a box is drawn where it sits, at its size), and a blend mode set on HTML blends
  // only within its own layer.
  const FOLLOWS = 4;
  // An element's parent in the composed tree: a shadow root's top elements sit in its host.
  const parentOf = (node) => node.parentElement || (node.parentNode && isShadow(node.parentNode) ? node.parentNode.host : null);
  // Whether b comes after a in paint order across shadow trees, which compareDocumentPosition
  // does not answer for nodes in two trees. Each node is followed up through the hosts of the
  // roots it sits in, and the two are compared in the deepest tree they share: a host paints
  // before what its own shadow root holds, and two nodes in one tree compare as they stand.
  // A node shown through a slot paints where the slot sits, not where it sits in the light
  // tree, so the slot stands for it: compared against its host instead, a slotted canvas
  // would paint over a HUD the root places after the slot, and the HUD would vanish.
  const slotOf = (node) => {
    for (let up = node; up && up.nodeType === 1; up = up.parentElement) if (up.assignedSlot) return up.assignedSlot;
    return null;
  };
  const hostsOf = (node) => {
    const first = slotOf(node) || node;
    const chain = [first];
    for (let root = first.getRootNode(); isShadow(root); root = root.host.getRootNode()) chain.push(root.host);
    return chain;
  };
  const follows = (a, b) => {
    const chainA = hostsOf(a), chainB = hostsOf(b);
    for (let i = 0; i < chainA.length; i++) {
      const tree = chainA[i].getRootNode();
      for (let j = 0; j < chainB.length; j++) {
        if (chainB[j].getRootNode() !== tree) continue;
        if (chainA[i] === chainB[j]) return j > i;
        return Boolean(chainA[i].compareDocumentPosition(chainB[j]) & FOLLOWS);
      }
    }
    return false;
  };
  const stackOf = (element, memo) => {
    if (!element || element === document.documentElement) return { tier: 0, fixed: false };
    if (memo.has(element)) return memo.get(element);
    const above = stackOf(parentOf(element), memo);
    let state = above;
    if (!above.fixed) {
      const style = getComputedStyle(element);
      const positioned = style.position !== 'static';
      const z = Number.parseInt(style.zIndex, 10);
      if (positioned && Number.isFinite(z)) state = { tier: z < 0 ? z - 1 : z > 0 ? z + 1 : 1, fixed: true };
      else if (style.opacity !== '1' || style.transform !== 'none' || style.filter !== 'none' || style.mixBlendMode !== 'normal' || style.isolation === 'isolate') state = { tier: 1, fixed: true };
      else if (positioned) state = { tier: 1, fixed: false };
    }
    memo.set(element, state);
    return state;
  };
  const paintsBefore = (a, b) => a.tier < b.tier || (a.tier === b.tier && a.node !== b.node && follows(a.node, b.node));
  const layersFor = (scene) => {
    const memo = new Map();
    const marks = scene.map((item) => ({ node: item.el, tier: item.tier }));
    return {
      count: marks.length,
      used: new Set(),
      maxLayers: LAYERS_MAX,
      of: (node) => {
        // The root and the body paint the page's ground, under everything.
        if (node === document.documentElement || node === document.body) return 0;
        const mine = { node: node, tier: stackOf(node.nodeType === 1 ? node : parentOf(node), memo).tier };
        let at = 0;
        // The marks are in paint order, so those that paint before a node are the first so many
        // of them: with the parts of a page among them (THE PAGE IN PARTS) there can be dozens,
        // and the place is searched for rather than counted out.
        if (marks.length > 8) {
          let low = 0, high = marks.length;
          while (low < high) { const mid = (low + high) >> 1; if (paintsBefore(marks[mid], mine)) low = mid + 1; else high = mid; }
          return low;
        }
        for (const mark of marks) if (paintsBefore(mark, mine)) at++;
        return at;
      },
    };
  };
  // A FEW LIVE LAYERS, AND THE REST OF THE CANVASES IN THE PAGE (28 Nov 2026). Each canvas or
  // video drawn live cuts the HTML into one more layer, and each layer is one more decode of the
  // whole page; past LAYERS_MAX the page was too much to carry and its HTML was left out of the
  // clip entirely. Mega Galaxy Garden draws each cardboard panel's texture on a canvas of its
  // own under the panel's words, and on its naming screen six of them took every word, icon
  // and button out of the clip. So once a drawing has run out of layers, the smallest canvases are
  // drawn into the page instead (rescan), as pictures taken right after the game's frame, where
  // they sit in the paint order exactly; the largest canvas is always live, and videos go last. What is drawn into
  // the page moves only as often as the page is drawn, which a panel's texture never needs.
  const LAYERS_MAX = 6;
  const fitLayers = (scene) => {
    // A turned one is always drawn into the page (turnedOf): in the copy the browser turns
    // it as the player sees it, where drawing it live would set it straight.
    const baked = new Set(scene.filter((item) => item.turned));
    const rest = scene.filter((item) => !baked.has(item));
    if (rest.length + 1 <= LAYERS_MAX) return { live: rest, baked: scene.filter((item) => baked.has(item)) };
    const area = (item) => item.rect.width * item.rect.height;
    const largest = rest.reduce((best, item) => (!best || area(item) > area(best) ? item : best), null);
    const order = rest.filter((item) => item !== largest)
      .sort((a, b) => Number(a.el instanceof HTMLVideoElement) - Number(b.el instanceof HTMLVideoElement) || area(a) - area(b));
    for (const item of order.slice(0, rest.length + 1 - LAYERS_MAX)) baked.add(item);
    return { live: scene.filter((item) => !baked.has(item)), baked: scene.filter((item) => baked.has(item)) };
  };
  // The baked canvases and videos as they stand, each copied at the size it is drawn in the
  // recording, taken right after the game's frame (copyFrame) so a WebGL canvas still holds it.
  const takeStills = (session, within) => {
    const stills = new Map();
    for (const item of session.baked) {
      const el = item.el;
      if (within && !within.contains(el)) continue;
      try {
        if (el instanceof HTMLVideoElement && el.readyState < 2) continue;
        const rect = el.getBoundingClientRect();
        const still = makeCanvas();
        still.width = Math.max(1, Math.round(rect.width * session.scale));
        still.height = Math.max(1, Math.round(rect.height * session.scale));
        // A video from a VideoFrame of it, as drawMedia does, so no still leaves its picture in
        // the browser's image cache.
        const frame = el instanceof HTMLVideoElement ? plainFrameOf(el) : null;
        try {
          still.getContext('2d').drawImage(frame || (el instanceof HTMLVideoElement ? el : pickSource(session, item, performance.now(), false).src), 0, 0, still.width, still.height);
        } finally { if (frame) frame.close(); }
        stills.set(el, still);
      } catch { /* Not drawable now; left out of this drawing. */ }
    }
    return stills;
  };
  // Asked of the next frame the recording copies, or, where no frame comes (a game holding its
  // loop on a menu), taken in a moment as the canvases stand.
  const stillsFor = (session, within) => {
    if (!session.baked.length) return Promise.resolve(new Map());
    return new Promise((resolve) => {
      // The page's drawing and a part's may both be waiting on the same frame: each is
      // answered with stills of its own (a drawing lets its stills go once it has encoded
      // them), a part's of the canvases inside it only.
      const waiting = session.stillsWaiting || (session.stillsWaiting = []);
      waiting.push([resolve, within || null]);
      if (session.stillsDue) return;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        session.stillsDue = null;
        const list = session.stillsWaiting || [];
        session.stillsWaiting = null;
        for (const [answer, inside] of list) answer(takeStills(session, inside));
      };
      session.stillsDue = finish;
      nativeSetTimeout.call(globalThis, finish, 250);
    });
  };
  const BLENDS = new Set(['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity']);
  // A video from another origin would mark the picture as one the page may not read, and
  // every frame after it would be refused; one the game made itself, or fetched with CORS, is
  // drawn.
  const drawable = (video) => !video.currentSrc || video.crossOrigin !== null || Boolean(sameSite(video.currentSrc));
  // Turned: the element or an ancestor turns it (a rotation or a skew, its own rotate, or a
  // 3D transform), which drawing it into its box axis-aligned (drawMedia) would undo: a
  // cardboard sheet skewed inside its panel would sit straight while its words lean, and a
  // turned one would read the wrong way round. A moved or scaled one is not turned: its box
  // already says where its picture goes. Once turned in a session, always: an animation that
  // passes through straight must not set it trading places between baked and live.
  const turnedOf = (session, el) => {
    // A video stays live even turned: set straight it still plays, where baked it would
    // change picture only as often as the page is drawn.
    if (el instanceof HTMLVideoElement) return false;
    if (session.turned.has(el)) return true;
    for (let up = el; up; up = parentOf(up)) {
      const style = getComputedStyle(up);
      if (style.rotate && style.rotate !== 'none') { session.turned.add(el); return true; }
      const matrix = /^(matrix|matrix3d)\(([^)]*)\)$/.exec(style.transform || '');
      if (!matrix) continue;
      const parts = matrix[2].split(',').map(Number);
      // A shear or a flip: a half turn is a negative scale, with no shear in it. In a
      // matrix3d (column-major) the parts that turn the picture in its plane or tilt it out
      // of it count; a plain move in or out (translateZ(0), the wrapper half the web puts
      // round a game canvas) does not, and neither does a scale.
      const turned = matrix[1] === 'matrix3d'
        ? Math.abs(parts[1]) > 1e-4 || Math.abs(parts[4]) > 1e-4 || parts[0] < 0 || parts[5] < 0
          || Math.abs(parts[2]) > 1e-4 || Math.abs(parts[6]) > 1e-4 || Math.abs(parts[8]) > 1e-4 || Math.abs(parts[9]) > 1e-4 || Math.abs(parts[11]) > 1e-6
        : Math.abs(parts[1]) > 1e-4 || Math.abs(parts[2]) > 1e-4 || parts[0] < 0 || parts[3] < 0;
      if (turned) { session.turned.add(el); return true; }
    }
    return false;
  };
  const sceneOf = (session) => {
    const memo = new Map();
    const found = [];
    everywhere('canvas,video').forEach((el) => {
      const video = el instanceof HTMLVideoElement;
      if (session.skip.has(el) || (video ? !el.videoWidth || !drawable(el) : !el.width || !el.height)) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight) return;
      const style = getComputedStyle(el);
      if (style.visibility !== 'visible') return;
      // Opacity multiplies down the tree, so a fading container fades the video in it.
      let alpha = Number(style.opacity);
      for (let up = parentOf(el); up && alpha > 0.004; up = parentOf(up)) alpha *= Number(getComputedStyle(up).opacity);
      if (!(alpha > 0.004)) return;
      found.push({ el: el, rect: rect, alpha: Math.min(1, alpha), tier: stackOf(el, memo).tier, turned: turnedOf(session, el), fit: style.objectFit, place: style.objectPosition,
        filter: style.filter && style.filter !== 'none' && !style.filter.includes('url(') ? style.filter : 'none',
        blend: BLENDS.has(style.mixBlendMode) ? style.mixBlendMode : 'source-over' });
    });
    return found.sort((a, b) => a.tier - b.tier || (follows(a.el, b.el) ? -1 : 1));
  };
  const placeOf = (value) => {
    const parts = String(value || '').split(/\s+/);
    const at = (part) => /%$/.test(part || '') ? Math.min(1, Math.max(0, Number.parseFloat(part) / 100)) : 0.5;
    return [at(parts[0]), at(parts[1] || parts[0])];
  };
  // THE LAST PICTURE OF A CANVAS. A canvas the browser clears once it has been shown (every
  // WebGL and WebGPU canvas that does not preserve its drawing buffer) reads as nothing in a
  // frame the game did not paint it: at a menu a game may paint a few times a second, and on a
  // 120 Hz screen a game running at 60 paints every other frame, so most copies of it would be
  // black or empty and its scene would strobe out of the clip (OG Snipes' menu, 29 Nov 2026).
  // On screen such a canvas goes on showing its last picture, so the recording keeps that
  // picture too, for as long as that lasts.
  //
  // Which frames the game painted is counted from the game's own calls (WHEN A CANVAS WAS
  // PAINTED, above), once a frame, in the recording's own callback, which runs after every
  // callback of the game's (notePaints). Nothing is read back from the GPU.
  //
  // THE PICTURE KEPT IS THE PICTURE RECORDED. A painting is copied to a canvas of the
  // recording's own, on the GPU, and the recording's picture is drawn from that copy, never
  // from the game's canvas beside it: so the last picture a clip showed of a canvas is the one
  // it goes on showing once the game stops painting, and a clip can never step back to an
  // older one. (Copied only every so often, a game that drew its result screen once and then
  // rested was recorded on the frame before it, for as long as it rested: Greptile on #2516.)
  // A painting in a frame no picture is due in is copied too, while a copy is cheap
  // (heldCheapMs: a canvas on the GPU), so the game's very last painting is the one kept
  // whatever frame it fell in; where a copy is dear (no GPU behind a 2D canvas) only the
  // pictures recorded are copied, so a recording brought down to fewer pictures a second to
  // spare the game does spare it. One canvas wrapped straight for the encoder (copyFrame's
  // fast path) keeps that frame itself, which costs nothing. A canvas looked at for the first
  // time, or back in the scene after a while out of it, may or may not hold a picture in that
  // frame: it is drawn as it reads, and nothing is kept of it until a painting has been
  // counted frame to frame. A 2D canvas, one that keeps its drawing buffer and one handed to
  // a worker are never cleared by being shown, and are read as they stand.
  //
  // AND THE COUNT IS CHECKED, RARELY. A painting made some way the count cannot see (a draw
  // called straight off the prototype, an extension not known here) would leave the recording
  // drawing an old picture of a canvas that is in fact moving: a frozen clip, the worst this
  // can do. So a canvas that has counted no painting for heldCheckMs is read, 8x8, in four
  // frames running, and again after twice as long each time while it stays that way. A canvas with a picture on it
  // then, though nothing was counted since the browser last showed and cleared it, is one the
  // count is wrong about: it is read as it stands from then on, every frame, as before any of
  // this. That is four read-backs two seconds into a canvas's rest, four more four seconds
  // on, and none at all while a game paints.
  let capturing = false;
  let checkCanvas = null;
  const paintedUnseen = (el) => {
    try {
      const check = checkCanvas || (checkCanvas = (() => { const made = new OffscreenCanvas(8, 8); return { canvas: made, ctx: made.getContext('2d', { willReadFrequently: true }) }; })());
      check.ctx.clearRect(0, 0, 8, 8);
      check.ctx.drawImage(el, 0, 0, 8, 8);
      const data = check.ctx.getImageData(0, 0, 8, 8).data;
      for (let i = 0; i < data.length; i += 4) if (data[i] || data[i + 1] || data[i + 2] || (data[i + 3] && data[i + 3] !== 255)) return true;
      return false;
    } catch {
      // A canvas that will not be read marks the shared canvas too: a new one next time.
      checkCanvas = null;
      return null;
    }
  };
  const holdOf = (session, el, st) => {
    const held = session.heldMedia || (session.heldMedia = new WeakMap());
    let hold = held.get(el);
    if (!hold) {
      hold = { canvas: null, ctx: null, frame: null, frameAt: -Infinity, broken: false, at: -Infinity, seen: st.n, painted: true, known: false, tick: -2, idleSince: 0, checkAt: 0, checkEvery: 0, checkTries: 0 };
      held.set(el, hold);
      (session.holds || (session.holds = [])).push(hold);
    }
    return hold;
  };
  // On the GPU, where both canvases live: a canvas made for reading back would be copied out
  // of it instead, which is the wait this replaced.
  const keepPicture = (hold, el, st, now) => {
    if (hold.broken) return;
    try {
      if (!hold.canvas) { hold.canvas = new OffscreenCanvas(el.width, el.height); hold.ctx = hold.canvas.getContext('2d'); }
      else if (hold.canvas.width !== el.width || hold.canvas.height !== el.height) { hold.canvas.width = el.width; hold.canvas.height = el.height; }
      else if (!st.opaque) hold.ctx.clearRect(0, 0, el.width, el.height);
      hold.ctx.drawImage(el, 0, 0);
      hold.at = now;
    } catch { hold.canvas = null; hold.ctx = null; hold.broken = true; /* Read as it stands from now on. */ }
  };
  const notePaints = (session, now) => {
    const tick = session.tick = (session.tick || 0) + 1;
    const look = (item) => {
      const el = item.el;
      const st = canvasPaints.get(el);
      if (!st || !st.tracked || !el.width || !el.height) return;
      const hold = holdOf(session, el, st);
      // Not looked at in the last frame (new to the scene, or back in it): what was counted
      // since may have been shown and cleared already, so nothing is known of this frame.
      hold.known = hold.tick === tick - 1;
      hold.tick = tick;
      hold.painted = !hold.known || st.n !== hold.seen;
      hold.seen = st.n;
      if (!hold.known) return;
      if (hold.painted) { hold.idleSince = 0; return; }
      if (!hold.idleSince) { hold.idleSince = now; hold.checkEvery = rec.heldCheckMs; hold.checkAt = now + hold.checkEvery; hold.checkTries = 0; }
      else if (now >= hold.checkAt && !document.hidden) {
        const unseen = paintedUnseen(el);
        if (unseen === null) hold.checkAt = Infinity;
        else if (unseen) {
          // The count is wrong about this canvas (AND THE COUNT IS CHECKED): as it stands, always.
          st.tracked = false;
          hold.canvas = null;
          hold.ctx = null;
          hold.painted = true;
        } else if (++hold.checkTries < 4) {
          // A canvas painted unseen in every other frame reads cleared in the frames
          // between: the next three frames are read too before the wait doubles.
          hold.checkAt = now;
        } else {
          hold.checkTries = 0;
          hold.checkEvery *= 2;
          hold.checkAt = now + hold.checkEvery;
        }
      }
    };
    for (const item of session.scene) if (item.el instanceof HTMLCanvasElement) look(item);
    for (const item of session.baked) if (item.el instanceof HTMLCanvasElement) look(item);
  };
  // The paintings of this frame that no picture will draw: every one in a frame no picture is
  // due in, and a canvas baked into the page's drawing in any frame (it is drawn only when the
  // page is). Kept while a copy is cheap, and a baked canvas's, which is small, always.
  const keepPaintings = (session, now, due) => {
    const cheap = (session.cost || 0) < rec.heldCheapMs;
    const keep = (item, always) => {
      const el = item.el;
      const st = canvasPaints.get(el);
      const hold = st && st.tracked && session.heldMedia ? session.heldMedia.get(el) : null;
      if (hold && hold.known && hold.painted && hold.at !== now && (always || cheap)) keepPicture(hold, el, st, now);
    };
    if (!due) for (const item of session.scene) if (item.el instanceof HTMLCanvasElement) keep(item, false);
    for (const item of session.baked) if (item.el instanceof HTMLCanvasElement) keep(item, due);
  };
  // What a picture of this canvas is drawn from. "direct" is copyFrame's fast path, which wraps
  // the game's canvas itself and keeps the frame it made (keepFrame).
  const pickSource = (session, item, now, direct) => {
    const el = item.el;
    const st = canvasPaints.get(el);
    const fresh = { src: el, w: el.width, h: el.height, alpha: !(st && st.opaque) };
    if (!st || !st.tracked) return fresh;
    const hold = session.heldMedia && session.heldMedia.get(el);
    if (!hold) return fresh;
    // Inside the recording's callback the frame's count stands. Outside it (stills taken from a
    // timer), whatever was painted in the last frame has been shown and cleared since, and only
    // a painting after that count is still on the canvas.
    const painted = capturing ? hold.painted : st.n !== hold.seen;
    if (painted) {
      if (!capturing || direct || !hold.known) return fresh;
      if (hold.at !== now) keepPicture(hold, el, st, now);
      return hold.canvas ? { src: hold.canvas, w: hold.canvas.width, h: hold.canvas.height, alpha: fresh.alpha } : fresh;
    }
    if (hold.frame && hold.frameAt > hold.at) return { src: hold.frame, w: hold.frame.displayWidth, h: hold.frame.displayHeight, alpha: fresh.alpha };
    return hold.canvas ? { src: hold.canvas, w: hold.canvas.width, h: hold.canvas.height, alpha: fresh.alpha } : fresh;
  };
  // The frame the fast path wrapped from the game's own canvas is that painting, kept for
  // nothing: the next frames the game does not paint are wrapped from it.
  const keepFrame = (session, el, frame, now) => {
    const hold = session.heldMedia && session.heldMedia.get(el);
    if (!hold) return;
    try {
      const kept = frame.clone();
      if (hold.frame) hold.frame.close();
      hold.frame = kept;
      hold.frameAt = now;
    } catch { /* The copy on a canvas stands instead. */ }
  };
  // THE LAST PICTURE OF A VIDEO, WHILE IT SEEKS. A video that seeks has no picture to give
  // until the seek lands (readyState falls to 1, and drawImage of it draws nothing), while on
  // screen it goes on showing the picture it had. A looping video seeks at every turn of its
  // loop, so a loading screen's video dropped out of a frame of the clip each time round,
  // which showed whatever lay under it: black (issue #3094). So the picture each video was
  // last drawn with is kept, as a VideoFrame of the element, which copies nothing, and is
  // what a frame draws while that video seeks within the same file. A video that has not
  // been drawn, or was given another file since, has nothing on screen either and is left out.
  const videoHoldOf = (session, el) => {
    const held = session.heldVideos || (session.heldVideos = new WeakMap());
    let hold = held.get(el);
    if (!hold) {
      // broken: the file a VideoFrame could not be made of, or null.
      hold = { frame: null, src: '', drawn: 0, broken: null };
      held.set(el, hold);
      (session.videoHolds || (session.videoHolds = [])).push(hold);
      (session.holds || (session.holds = [])).push(hold);
    }
    return hold;
  };
  // One decoded picture a video in use: before each picture of the clip, with or without a
  // video in it, those of videos that were not in the picture before are let go. Counted in the
  // clip's pictures, not in the display's frames, most of which draw none.
  const dropIdleVideos = (session) => {
    const drawn = session.videoDrawn = (session.videoDrawn || 0) + 1;
    for (const hold of session.videoHolds || []) if (hold.frame && hold.drawn < drawn - 1) { try { hold.frame.close(); } catch { /* Closed. */ } hold.frame = null; }
  };
  //
  // AND THE PICTURE IS DRAWN FROM THAT FRAME (10 Dec 2026). A video drawn into a canvas straight
  // from the element leaves each of its pictures in the browser's image cache, a whole decoded
  // picture apiece, until the cache is full: with a 1280x720 video playing under a game, replay
  // on held 128 of them, 450 MB of the tab, beside 7 MB with it off (measured headless on an
  // NVIDIA card, in 4 of 6 runs and every run whose game played a video). Drawn from a
  // VideoFrame of the element, which is made here anyway, nothing goes into that cache, and the
  // picture drawn is the same pixel for pixel. A video the frame cannot be made of (one from
  // another origin without CORS) is drawn from the element, as before, until it is given another
  // file. So is a turned or flipped video (a phone's portrait clip): its VideoFrame gives the
  // turned size but is drawn unturned, where the element is drawn as the player sees it.
  const turnedFrame = (frame) => !!(frame.rotation || frame.flip);
  const plainFrameOf = (el) => {
    if (typeof VideoFrame !== 'function') return null;
    let frame = null;
    try { frame = new VideoFrame(el); } catch { return null; }
    if (!turnedFrame(frame)) return frame;
    frame.close();
    return null;
  };
  const keepVideo = (session, el) => {
    if (typeof VideoFrame !== 'function') return null;
    const hold = videoHoldOf(session, el);
    if (hold.broken === el.currentSrc) return null;
    try {
      const kept = new VideoFrame(el);
      if (hold.frame) hold.frame.close();
      hold.frame = kept;
      hold.src = el.currentSrc;
      hold.drawn = session.videoDrawn || 0;
      return kept;
    } catch { hold.broken = el.currentSrc; return null; /* Left out while it seeks, as before. */ }
  };
  const seekingPicture = (session, el) => {
    const hold = session.heldVideos && session.heldVideos.get(el);
    if (!hold || !hold.frame || !el.seeking || el.readyState !== 1 || hold.src !== el.currentSrc) return null;
    hold.drawn = session.videoDrawn || 0;
    return hold.frame;
  };
  const drawMedia = (session, now, context, item, left, top, scale) => {
    const el = item.el;
    const video = el instanceof HTMLVideoElement;
    const kept = video && el.readyState < 2 ? seekingPicture(session, el) : null;
    if (video && el.readyState < 2 && !kept) return false;
    const fresh = !kept && video ? keepVideo(session, el) : null;
    const frame = kept || (fresh && !turnedFrame(fresh) ? fresh : null);
    const picked = frame ? { src: frame, w: frame.displayWidth, h: frame.displayHeight } : video ? { src: el, w: el.videoWidth, h: el.videoHeight } : pickSource(session, item, now, false);
    const src = picked.src;
    const sw = picked.w;
    const sh = picked.h;
    if (!sw || !sh) return false;
    const dx = left + item.rect.left * scale;
    const dy = top + item.rect.top * scale;
    const dw = item.rect.width * scale;
    const dh = item.rect.height * scale;
    context.globalAlpha = item.alpha;
    context.globalCompositeOperation = item.blend;
    context.filter = item.filter;
    try {
      if (item.fit === 'cover' || item.fit === 'contain' || item.fit === 'scale-down' || item.fit === 'none') {
        const [px, py] = placeOf(item.place);
        const contain = Math.min(dw / sw, dh / sh);
        const ratio = item.fit === 'cover' ? Math.max(dw / sw, dh / sh) : item.fit === 'none' ? scale : item.fit === 'scale-down' ? Math.min(contain, scale) : contain;
        if (item.fit === 'cover' || ratio * sw > dw || ratio * sh > dh) {
          // Larger than its box (cover, or none on a small box): the part that shows.
          const cw = Math.min(sw, dw / ratio);
          const ch = Math.min(sh, dh / ratio);
          context.drawImage(src, (sw - cw) * px, (sh - ch) * py, cw, ch, dx + (dw - cw * ratio) * px, dy + (dh - ch * ratio) * py, cw * ratio, ch * ratio);
        } else {
          context.drawImage(src, dx + (dw - sw * ratio) * px, dy + (dh - sh * ratio) * py, sw * ratio, sh * ratio);
        }
      } else {
        context.drawImage(src, dx, dy, dw, dh);
      }
    } finally {
      context.globalAlpha = 1;
      context.globalCompositeOperation = 'source-over';
      context.filter = 'none';
    }
    return true;
  };
  // Whether the browser lets a picture holding this source leave the document.
  const readable = (source) => {
    try {
      const probe = new OffscreenCanvas(1, 1);
      probe.getContext('2d').drawImage(source, 0, 0, 1, 1);
      new VideoFrame(probe, { timestamp: 0 }).close();
      return true;
    } catch { return false; }
  };
  // A LAYER KEEPS ONLY ITS INK (10 Dec 2026). Each of the page's layers was a canvas the size
  // of the picture, 2560x1440 on a Retina Mac recording HEVC: 15 MB a layer, three or four of
  // them on a game with a HUD, and twice that while a new drawing stood beside the held one,
  // for a HUD that is a score in one corner and a bar in another. The ask of 9 Dec 2026, after a
  // tab at 1.89 GB: the recorder should cost under 50 MB. So a layer is now the pieces of it that
  // hold anything: its picture is drawn once at a quarter of the size into a small canvas
  // read back here, the 64-pixel tiles with ink in them or at their edge are gathered into a
  // few boxes, and only those boxes are drawn at full size, each from the same picture shifted
  // to its place, which measured pixel for pixel the same as that part of a whole drawing. A
  // layer with no ink has no pieces, so a page whose HTML over the game is all hidden takes the
  // straight wrap again. A box keeps a tile's clear margin round its ink, so the boxes never
  // touch and no seam can show where they meet. A layer mostly inked (a menu, a page's ground),
  // and every layer where the small canvas cannot be read back (WebKit counts a canvas a drawn
  // page was painted into as foreign), is one piece, which is what every layer was before.
  // Measured headless at 2560x1443: a corner HUD 2 to 3 ms and under a tenth of the
  // pixels; a layer inked all over stops scanning at INK_WHOLE and costs the probe and a whole
  // drawing, as before plus the probe.
  const INK_CELL = 4;
  const INK_TILE = 64;
  const INK_BOXES = 12;
  // A layer whose inked tiles come to more than this share of it is kept whole: it saves little,
  // and the scan stops there rather than paying for the rest of a full menu or ground.
  const INK_WHOLE = 0.7;
  // Once a read-back is refused, every layer of the page is kept whole without trying again.
  let inkRefused = false;
  const inkBoxes = (picture, width, height) => {
    if (inkRefused) return null;
    const pw = Math.max(1, Math.ceil(width / INK_CELL)), ph = Math.max(1, Math.ceil(height / INK_CELL));
    // Made for this layer and let go after it: a canvas kept for the page's life would be
    // memory this is here to save.
    const probe = makeCanvas();
    probe.width = pw;
    probe.height = ph;
    let data;
    try {
      const ctx = probe.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(picture, 0, 0, pw, ph);
      data = ctx.getImageData(0, 0, pw, ph).data;
    } catch (error) {
      if (error && error.name === 'SecurityError') inkRefused = true;
      return null;
    } finally {
      probe.width = 0;
      probe.height = 0;
    }
    const per = INK_TILE / INK_CELL;
    const cols = Math.ceil(pw / per), rows = Math.ceil(ph / per);
    const ink = new Uint8Array(cols * rows);
    const wholeAt = cols * rows * INK_WHOLE;
    let marked = 0;
    const mark = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= cols || ty >= rows) return;
      const at = ty * cols + tx;
      if (!ink[at]) { ink[at] = 1; marked++; }
    };
    // A probe pixel with ink marks its tile, and the tiles next door when it lies on the tile's
    // edge, so ink at a tile's edge is never cut by the box round that tile. Inside a tile
    // already marked, only its edge pixels are still read; the scan ends past INK_WHOLE.
    for (let y = 0; y < ph; y++) {
      const ty = (y / per) | 0, top = y % per === 0, bottom = y % per === per - 1;
      for (let x = 0; x < pw; x++) {
        const tx = (x / per) | 0, left = x % per === 0, right = x % per === per - 1;
        if (ink[ty * cols + tx] && !top && !bottom && !left && !right) { x = (tx + 1) * per - 2; continue; }
        if (!data[(y * pw + x) * 4 + 3]) continue;
        mark(tx, ty);
        const dx = left ? -1 : right ? 1 : 0, dy = top ? -1 : bottom ? 1 : 0;
        if (dx) mark(tx + dx, ty);
        if (dy) mark(tx, ty + dy);
        if (dx && dy) mark(tx + dx, ty + dy);
      }
      if (marked > wholeAt) return null;
    }
    if (!marked) return [];
    // Each run of touching tiles is a box, in tiles; boxes that then overlap or touch are one.
    const seen = new Uint8Array(cols * rows);
    let boxes = [];
    for (let at = 0; at < ink.length; at++) {
      if (!ink[at] || seen[at]) continue;
      const box = { x0: at % cols, y0: (at / cols) | 0, x1: at % cols, y1: (at / cols) | 0 };
      const stack = [at];
      seen[at] = 1;
      while (stack.length) {
        const k = stack.pop(), kx = k % cols, ky = (k / cols) | 0;
        if (kx < box.x0) box.x0 = kx; if (kx > box.x1) box.x1 = kx; if (ky < box.y0) box.y0 = ky; if (ky > box.y1) box.y1 = ky;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = kx + dx, ny = ky + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const n = ny * cols + nx;
          if (ink[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
        }
      }
      boxes.push(box);
    }
    const area = (b) => (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1);
    const union = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
    const near = (a, b) => a.x0 <= b.x1 + 1 && b.x0 <= a.x1 + 1 && a.y0 <= b.y1 + 1 && b.y0 <= a.y1 + 1;
    // Ink in more runs than four times the boxes allowed is one box round all of it: merging
    // that many a pair at a time would cost a frame's worth on a slow machine.
    if (boxes.length > INK_BOXES * 4) boxes = [boxes.reduce(union)];
    for (let merged = true; merged;) {
      merged = false;
      for (let i = 0; i < boxes.length && !merged; i++) for (let j = i + 1; j < boxes.length && !merged; j++) {
        if (near(boxes[i], boxes[j])) { boxes[i] = union(boxes[i], boxes[j]); boxes.splice(j, 1); merged = true; }
      }
      // Past INK_BOXES, the two whose box together adds least are one: each box is a draw a frame.
      if (!merged && boxes.length > INK_BOXES) {
        let best = null;
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const cost = area(union(boxes[i], boxes[j])) - area(boxes[i]) - area(boxes[j]);
          if (!best || cost < best.cost) best = { i, j, cost };
        }
        boxes[best.i] = union(boxes[best.i], boxes[best.j]);
        boxes.splice(best.j, 1);
        merged = true;
      }
    }
    if (boxes.reduce((sum, b) => sum + area(b), 0) > wholeAt) return null;
    return boxes.map((b) => {
      const x = b.x0 * INK_TILE, y = b.y0 * INK_TILE;
      return { x: x, y: y, w: Math.min(width, (b.x1 + 1) * INK_TILE) - x, h: Math.min(height, (b.y1 + 1) * INK_TILE) - y };
    });
  };
  // The layer of a decoded picture: { width, height, pieces: [{ canvas, x, y }] } in the
  // picture's pixels. A layer with nothing on it has no pieces and is still a layer: a page
  // with nothing on it is recorded as its ground, as it always was, not as no picture at all.
  const layerOf = (picture, width, height) => {
    let boxes = null;
    try { boxes = inkBoxes(picture, width, height); } catch { boxes = null; }
    // Each piece is the whole picture drawn shifted by whole pixels, so it is rasterized on the
    // same grid as the whole layer was: a source rectangle starts the picture at a fraction of a
    // pixel of its own and moved an edge's antialiasing by a level.
    const pieces = [];
    for (const box of boxes || [{ x: 0, y: 0, w: width, h: height }]) {
      const canvas = makeCanvas();
      canvas.width = box.w;
      canvas.height = box.h;
      canvas.getContext('2d').drawImage(picture, -box.x, -box.y, width, height);
      pieces.push({ canvas: canvas, x: box.x, y: box.y });
    }
    return { width: width, height: height, pieces: pieces };
  };
  // Whether a layer puts anything over what is under it: the straight wrap of a lone canvas
  // needs nothing painted above it.
  const inked = (layer) => Boolean(layer && layer.pieces.length);
  const freeLayer = (layer) => { if (layer) for (const piece of layer.pieces) { piece.canvas.width = 0; piece.canvas.height = 0; } };
  const layerReadable = (layer) => layer.pieces.every((piece) => readable(piece.canvas));
  const releaseDom = (dom) => {
    for (const layer of dom.images) freeLayer(layer);
    for (const layer of dom.dropped) freeLayer(layer);
    dom.dropped.clear();
    dom.leaving.clear();
    dom.mustGo.clear();
    dom.left.clear();
    dom.images = [];
    dom.any = false;
  };
  // THE PAGE IN PARTS (2 Dec 2026). Until audio-41 the page's HTML was one picture a layer: any
  // change walked the whole document again and decoded the whole of it, on the game's thread,
  // no sooner than domCostFactor times what that cost. A light HUD paid a few milliseconds. OG
  // Skate's page is 1,700 elements under 27 canvases: a drawing took a second of sliced work, a
  // layer's decode ran past domStepMaxMs and the next was put domBackoffMs off, so on an M4 Max
  // the HUD in a clip was 11 s old, the stage's change of shape stretched that old picture for
  // as long, a line of dialogue typed and gone in four seconds never reached the clip, and its
  // speech bubble's words sat where the bubble had been (a canvas, drawn fresh every frame,
  // followed the speaker; the words, drawn with the page, did not).
  //
  // So what changes or moves is drawn apart from the page. A part is one element that sits out
  // of the flow (absolute or fixed), with everything under it: leaving it out of the page's
  // drawing moves nothing else, and drawn alone at its own size it lays out as it did. Each
  // part is a small picture of its own, a few milliseconds to draw where the page is tens, and
  // every frame it is put where the browser has it now: its box, its own move, turn and scale,
  // its fade and its ancestors', read from the page and applied as the picture is composed. A
  // label following a character is then exact in every frame without being drawn again, and a
  // change inside a part draws that part again and nothing else.
  //
  // What becomes a part:
  // - an element out of the flow that arrives while a recording runs (a popup, a damage number,
  //   a menu), at once, since the page's held drawing never had it;
  // - one that changes twice within partHeatMs, or runs a CSS animation or transition, with the
  //   page drawn once more without it;
  // - on a page past partsElements elements, every one that sits straight under the page's
  //   own full-size containers, so the page's own drawing is what is left and no one decode
  //   is long.
  // Never an element that covers half the view (its children are looked at instead), but for a
  // veil (A VEIL OVER THE VIEW, below), one under
  // an ancestor that filters, blends, masks, turns or scales what is in it, or one turned in
  // three dimensions: those stay in the page's drawing, as before. At most partsMax at a time.
  //
  // What is given up: parts in one layer paint over the page's own picture of that layer, in
  // the order the browser stacks them among themselves; an ancestor's clip is applied as its
  // box, square-cornered; and a change that reaches a part only through an ancestor's style
  // (a custom property set on the body) is seen at the part's next timed drawing, partRefreshMs.
  const MOVES = new Set(['transform', 'translate', 'rotate', 'scale', 'opacity', 'left', 'top', 'right', 'bottom']);
  const PLAIN_MOVE = /^matrix\(1, 0, 0, 1, [^)]*\)$/;
  const SCROLLS = /^(auto|scroll)$/;
  const UNLIFT = 'not a part';
  // A scrollbar that takes no room on the page (an overlay one, which shows only while it is
  // scrolled, or none at all) takes none in the copy: a drawn page has classic bars, so a
  // column the player never saw a bar on came out with a grey strip down its side, and OG
  // Skate's whole page with one down the right edge of every clip.
  const barless = (node, style) => {
    if (!SCROLLS.test(style.overflowY) && !SCROLLS.test(style.overflowX)) return '';
    // A bar the page styles itself is the page's to draw (its rules are carried, loosened, in
    // the copy's sheet), and the standard property would switch those rules off.
    try { const bar = getComputedStyle(node, '::-webkit-scrollbar'); if (bar && (bar.width !== 'auto' || bar.height !== 'auto' || bar.backgroundColor !== 'rgba(0, 0, 0, 0)')) return ''; } catch { /* No such pseudo-element here. */ }
    if (style.scrollbarWidth && style.scrollbarWidth !== 'auto') return '';
    if (node === document.documentElement) return innerWidth - node.clientWidth < 1 && innerHeight - node.clientHeight < 1 ? 'scrollbar-width:none;' : '';
    const across = node.offsetWidth - node.clientWidth - Number.parseFloat(style.borderLeftWidth) - Number.parseFloat(style.borderRightWidth);
    const down = node.offsetHeight - node.clientHeight - Number.parseFloat(style.borderTopWidth) - Number.parseFloat(style.borderBottomWidth);
    return across < 1 && down < 1 ? 'scrollbar-width:none;' : '';
  };
  const numbersIn = (text) => (String(text).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/g) || []).map(Number);
  const lengthIn = (text, whole) => { const value = Number.parseFloat(text) || 0; return /%$/.test(text || '') ? value * whole / 100 : value; };
  const zoomedBy = (style) => Boolean(style.zoom) && style.zoom !== '1' && style.zoom !== 'normal';
  // Where an element's box is and how it is turned: the matrix of its own translate, rotate,
  // scale and transform (in that order, as the browser applies them) about its origin, its
  // size before any of it, and where that unturned box starts in the view, worked back from
  // the box the browser reports. Null for anything that leaves the plane.
  const boxOf = (el, given) => {
    const style = given || getComputedStyle(el);
    const w = el.offsetWidth, h = el.offsetHeight;
    let a = 1, b = 0, c = 0, d = 1, e = 0, f = 0, ox = 0, oy = 0;
    if (style.transform !== 'none' || (style.translate && style.translate !== 'none') || (style.rotate && style.rotate !== 'none') || (style.scale && style.scale !== 'none')) {
      const origin = numbersIn(style.transformOrigin);
      ox = origin[0] || 0; oy = origin[1] || 0;
      let matrix;
      try {
        matrix = new DOMMatrix();
        if (style.translate && style.translate !== 'none') { const by = style.translate.split(/\s+/); matrix.translateSelf(lengthIn(by[0], w), lengthIn(by[1], h)); }
        if (style.rotate && style.rotate !== 'none') {
          const by = style.rotate.split(/\s+/);
          const axis = by.slice(0, -1).join(' ');
          if (axis && axis !== 'z' && axis !== '0 0 1') return null;
          const turn = by[by.length - 1];
          matrix.rotateSelf(/rad$/.test(turn) ? Number.parseFloat(turn) * 180 / Math.PI : /turn$/.test(turn) ? Number.parseFloat(turn) * 360 : /grad$/.test(turn) ? Number.parseFloat(turn) * 0.9 : Number.parseFloat(turn) || 0);
        }
        if (style.scale && style.scale !== 'none') { const by = numbersIn(style.scale); matrix.scaleSelf(by[0], by.length > 1 ? by[1] : by[0]); }
        if (style.transform !== 'none') {
          const own = new DOMMatrix(style.transform);
          if (!own.is2D && (Math.abs(own.m13) > 1e-4 || Math.abs(own.m23) > 1e-4 || Math.abs(own.m31) > 1e-4 || Math.abs(own.m32) > 1e-4 || Math.abs(own.m14) > 1e-6 || Math.abs(own.m24) > 1e-6 || Math.abs(own.m34) > 1e-6)) return null;
          matrix.multiplySelf(own);
        }
      } catch { return null; }
      a = matrix.a; b = matrix.b; c = matrix.c; d = matrix.d; e = matrix.e; f = matrix.f;
      if (![a, b, c, d, e, f].every(Number.isFinite)) return null;
    }
    const rect = el.getBoundingClientRect();
    const px = (x, y) => ox + a * (x - ox) + c * (y - oy) + e;
    const py = (x, y) => oy + b * (x - ox) + d * (y - oy) + f;
    const minX = Math.min(px(0, 0), px(w, 0), px(0, h), px(w, h));
    const minY = Math.min(py(0, 0), py(w, 0), py(0, h), py(w, h));
    const spanX = Math.max(px(0, 0), px(w, 0), px(0, h), px(w, h)) - minX;
    const spanY = Math.max(py(0, 0), py(w, 0), py(0, h), py(w, h)) - minY;
    return { a: a, b: b, c: c, d: d, e: e, f: f, ox: ox, oy: oy, w: w, h: h, minX: minX, minY: minY, spanX: spanX, spanY: spanY, x0: rect.left - minX, y0: rect.top - minY, rect: rect };
  };
  // Whether a box is one of the page's own full-size containers: over half the view, counting
  // what spills out of it where nothing clips that. A wrapper of no size at the page's corner
  // with the whole HUD placed inside it is such a container, and its children are the parts.
  const coversView = (el, style, rect) => {
    const open = style.overflowX === 'visible' && style.overflowY === 'visible';
    return Math.max(rect.width, open ? el.scrollWidth || 0 : 0) * Math.max(rect.height, open ? el.scrollHeight || 0 : 0) >= innerWidth * innerHeight * 0.5;
  };
  // Whether an element can be drawn apart, and the ancestors whose boxes clip it. An ancestor
  // clips only where it is in the chain of boxes the element is laid out against: a column
  // with overflow hidden does not clip a fixed tooltip inside it.
  //
  // A VEIL OVER THE VIEW (25 Dec 2026). A sniper scope's black surround, a hurt flash, a vignette,
  // a fade between maps: one element over the whole view with little or nothing in it, which a
  // game shows and hides many times a minute. Covering the view, it was never a part, so it was
  // in the page's own drawing, and on a page of hundreds of elements that is made again only
  // seconds later: one shooter's scope came into a clip after the player had let go of it, stayed
  // over the play that followed, and was missing while they aimed. A veil is now a part like any
  // other: its picture is drawn once and how faint it is is read from the page in every frame.
  //
  // It has at most VEIL_ELEMENTS elements in it, no canvas or video, and is no larger than half as
  // much again as the view (a map panned under the camera is not one: its picture would be cut).
  // One that holds pieces a HUD would have (small positioned boxes of their own) may be the HUD's
  // own container, whose pieces are better drawn each on its own, so it is a veil only once it has
  // been seen to come or go twice, and one with words among more than VEIL_WORDS elements never is.
  // Each is a picture the size of the view, so there are at most VEILS_MAX, and the one longest
  // out of sight gives its place to a new one.
  const VEILS_MAX = 4;
  const VEIL_ELEMENTS = 24;
  const VEIL_WORDS = 8;
  const VEIL_IDLE_MS = 1500;
  const showsNow = (style) => style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0.01;
  const idleVeil = (parts, now) => {
    let found = null;
    for (const part of parts.list) if (part.veil && now - part.shownAt > VEIL_IDLE_MS && (!found || part.shownAt < found.shownAt)) found = part;
    return found;
  };
  const veilLike = (el) => !shadowOf(el) && el.offsetWidth <= innerWidth * 1.5 && el.offsetHeight <= innerHeight * 1.5
    && el.getElementsByTagName('*').length <= VEIL_ELEMENTS && !el.querySelector('canvas,video');
  // Whether what is in it is stacked within it: where it is not, its pieces' own z-indexes are the
  // page's, and one picture of them all cannot stand at each.
  const stacksAlone = (style) => style.position === 'fixed' || style.zIndex !== 'auto' || Number(style.opacity) < 1 || holdsFixed(style) || style.isolation === 'isolate' || /opacity|z-index/.test(style.willChange || '');
  const mayVeil = (session, el) => {
    const parts = session.parts;
    // Not while veils are put off for a slow one (pauseFor), nor where the page is not cut around
    // them (partCuts), which would leave each of them under the HUD, a pause screen among them.
    if (session.partCuts === 0 || performance.now() < parts.veilsPausedUntil || !veilLike(el)) return false;
    if (parts.list.filter((part) => part.veil).length >= VEILS_MAX && !idleVeil(parts, performance.now())) return false;
    const inside = el.getElementsByTagName('*');
    if (!inside.length) return true;
    if (inside.length > VEIL_WORDS && /\S/.test(el.textContent || '')) return false;
    const flips = parts.flips.get(el);
    const known = Boolean(flips) && flips.count >= 2;
    const own = getComputedStyle(el);
    const alone = stacksAlone(own);
    const open = own.overflowX === 'visible' || own.overflowY === 'visible';
    for (const inner of inside) {
      const style = getComputedStyle(inner);
      const box = inner.getBoundingClientRect();
      if (open && (box.width > innerWidth * 1.5 || box.height > innerHeight * 1.5)) return false;
      if (style.position === 'static') continue;
      if (!alone && style.zIndex !== 'auto') return false;
      if (!known && !coversView(inner, style, box)) return false;
    }
    return true;
  };
  const holdsFixed = (style) => style.transform !== 'none' || (style.translate && style.translate !== 'none') || style.filter !== 'none' || style.perspective !== 'none'
    || /transform|perspective|filter/.test(style.willChange || '') || /paint|layout|strict|content/.test(style.contain || '');
  const liftCheck = (el, style, veil) => {
    if (!(el instanceof HTMLElement) || el instanceof HTMLCanvasElement || el instanceof HTMLVideoElement || el === document.body) return null;
    if (!outOfFlow(style) || style.mixBlendMode !== 'normal' || zoomedBy(style)) return null;
    const place = boxOf(el, style);
    if (!place) return null;
    // A box over half the view is a container of the page, not a part of it, unless it is a veil.
    const covers = coversView(el, style, place.rect);
    if (covers && !(veil && veilLike(el))) return null;
    const clips = [];
    let position = style.position;
    for (let up = parentOf(el); up && up !== document.documentElement; up = parentOf(up)) {
      const above = getComputedStyle(up);
      if (above.display === 'contents') continue;
      if (above.filter !== 'none' || above.mixBlendMode !== 'normal' || (above.clipPath && above.clipPath !== 'none') || above.perspective !== 'none' || above.transformStyle === 'preserve-3d' || zoomedBy(above)
        || (above.maskImage && above.maskImage !== 'none') || (above.webkitMaskImage && above.webkitMaskImage !== 'none')) return null;
      if ((above.rotate && above.rotate !== 'none') || (above.scale && above.scale !== 'none') || (above.transform !== 'none' && !PLAIN_MOVE.test(above.transform))) return null;
      const holds = position === 'fixed' ? holdsFixed(above) : position === 'absolute' ? above.position !== 'static' || holdsFixed(above) : true;
      if (!holds) continue;
      if (above.overflowX !== 'visible' || above.overflowY !== 'visible' || /paint|strict|content/.test(above.contain || '')) clips.push(up);
      position = above.position;
    }
    return { clips: clips, veil: covers };
  };
  // What the element is laid out against is the view or one of the page's own full-size
  // containers: what sits against those is the page's furniture (a HUD's corners, a panel, a
  // bubble), where a badge placed inside a card is the card's, and stays with it.
  const underFrames = (el, memo, style) => {
    if (style.position === 'fixed') return true;
    for (let up = parentOf(el); up && up !== document.body && up !== document.documentElement; up = parentOf(up)) {
      let state = memo.get(up);
      if (state === undefined) {
        const above = getComputedStyle(up);
        if (above.position === 'static' && !holdsFixed(above)) state = 0;
        else state = coversView(up, above, up.getBoundingClientRect()) ? 1 : 2;
        memo.set(up, state);
      }
      if (state) return state === 1;
    }
    return true;
  };
  const liftPart = (session, el, check, gen) => {
    const parts = session.parts;
    if (check.veil && parts.list.filter((each) => each.veil).length >= VEILS_MAX) {
      const idle = idleVeil(parts, performance.now());
      if (idle) dropPart(session, idle, false);
    }
    const part = { root: el, veil: check.veil, shownAt: performance.now(), hushed: false, hushAt: -Infinity, inside: false, clips: check.clips, gen: gen, images: [], ink: null, dirty: true, dirtyAt: performance.now(), next: 0, drawn: -Infinity, cost: 0, animUntil: 0, tier: 1,
      failed: 0, windows: null, gone: false, hidden: false, baked: false, size: null, recheck: false, checked: 0, drawing: false, place: null, alpha: 1, clip: null, key: null, visibility: '', scale: 0, sceneId: -1 };
    parts.byRoot.set(el, part);
    parts.list.push(part);
    parts.sorted = false;
    parts.version++;
    return part;
  };
  const dropPart = (session, part, never) => {
    const parts = session.parts;
    part.gone = true;
    for (const image of part.images) { image.canvas.width = 0; image.canvas.height = 0; }
    part.images = [];
    if (parts.byRoot.get(part.root) === part) parts.byRoot.delete(part.root);
    const at = parts.list.indexOf(part);
    if (at >= 0) parts.list.splice(at, 1);
    parts.version++;
    if (never) parts.never.add(part.root);
  };
  const liftHere = (job, node, style) => {
    const session = job.lift.session, parts = session.parts;
    if (parts.off || parts.never.has(node) || parts.list.length >= rec.partsMax) return false;
    if (!job.lift.roots.has(node) && !underFrames(node, job.lift.big, style)) return false;
    const check = liftCheck(node, style, job.lift.roots.has(node) && mayVeil(session, node));
    if (!check) return false;
    liftPart(session, node, check, job.gen);
    job.lifted = true;
    return true;
  };
  // The part of the view a part's own pictures cover, noted as its copy is walked: every box
  // under it, set against the root's, both read in the same slice since the root may move
  // between two. Shadows, glows and outlines paint past their boxes, and are given room.
  const noteInk = (job, node, style) => {
    if (job.inkSlice !== job.sliceNo) { job.inkSlice = job.sliceNo; job.inkRoot = job.partRoot.getBoundingClientRect(); }
    const rect = node.getBoundingClientRect();
    const box = job.inkBox;
    if (rect.width || rect.height) {
      let left = rect.left - job.inkRoot.left, top = rect.top - job.inkRoot.top, right = rect.right - job.inkRoot.left, bottom = rect.bottom - job.inkRoot.top;
      // What a box under the root scrolls out of sight paints nothing: a message log at its
      // newest line has thousands of pixels of older ones above its box, and counting those
      // put the part's picture where none of what shows was.
      const clip = node !== job.partRoot && job.inkClips.length ? job.inkClips[job.inkClips.length - 1] : null;
      if (clip) { left = Math.max(left, clip[0]); top = Math.max(top, clip[1]); right = Math.min(right, clip[2]); bottom = Math.min(bottom, clip[3]); }
      if (right > left && bottom > top) {
        box[0] = Math.min(box[0], left);
        box[1] = Math.min(box[1], top);
        box[2] = Math.max(box[2], right);
        box[3] = Math.max(box[3], bottom);
      }
    }
    if (job.inkFonts) job.inkFonts.add(style.fontFamily);
    if (!job.inkGlow && (style.boxShadow !== 'none' || style.filter !== 'none' || style.textShadow !== 'none' || style.outlineStyle !== 'none')) job.inkGlow = true;
  };
  // A box under a part's root that clips what is in it, for as long as its children are walked.
  const inkClipOf = (job, node, style) => {
    if (style.overflowX === 'visible' && style.overflowY === 'visible') return false;
    if (job.inkSlice !== job.sliceNo) { job.inkSlice = job.sliceNo; job.inkRoot = job.partRoot.getBoundingClientRect(); }
    const rect = node.getBoundingClientRect();
    const left = rect.left + node.clientLeft - job.inkRoot.left, top = rect.top + node.clientTop - job.inkRoot.top;
    let box = [left, top, left + node.clientWidth, top + node.clientHeight];
    const above = job.inkClips.length ? job.inkClips[job.inkClips.length - 1] : null;
    if (above) box = [Math.max(box[0], above[0]), Math.max(box[1], above[1]), Math.min(box[2], above[2]), Math.min(box[3], above[3])];
    job.inkClips.push(box);
    return true;
  };
  // The faces a part's own words are set in, of those the page's last whole drawing read: a
  // part's picture is decoded each time it changes, and a sheet of every face on the page,
  // each carried whole, is most of what a small one would have to decode.
  const partSheet = (job) => {
    const used = new Set();
    for (const list of job.inkFonts || []) for (const name of splitList(list)) used.add(familyOf(name).toLowerCase());
    let text = '';
    for (const [family, css] of job.faceList || []) if (!family || used.has(family)) text += css + '\n';
    return text + (job.scrollRules || '');
  };
  const framePart = (job, root, inert) => {
    const place = boxOf(job.partRoot, null);
    if (!place) throw new Error(UNLIFT);
    const box = job.inkBox;
    let x0 = 0, y0 = 0, x1 = place.w, y1 = place.h;
    const det = place.a * place.d - place.b * place.c;
    if (box[2] >= box[0] && Math.abs(det) > 1e-6) {
      for (const [vx, vy] of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]) {
        // From the view, set against the reported box's corner, back to the root's own unturned box.
        const qx = vx + place.minX - place.ox - place.e, qy = vy + place.minY - place.oy - place.f;
        const lx = place.ox + (place.d * qx - place.c * qy) / det, ly = place.oy + (place.a * qy - place.b * qx) / det;
        x0 = Math.min(x0, lx); y0 = Math.min(y0, ly); x1 = Math.max(x1, lx); y1 = Math.max(y1, ly);
      }
    }
    // What turns out to paint over most of the view is no part of the page but the page: it
    // goes back into the page's own drawing.
    if ((x1 - x0) * (y1 - y0) > innerWidth * innerHeight * (job.veil ? 2.25 : 0.75)) throw new Error(UNLIFT);
    // Held to twice the view a side, about the root's own box and never from a far corner.
    const limit = 2 * Math.max(innerWidth, innerHeight, 1);
    if (x1 - x0 > limit) { x0 = Math.max(x0, place.w / 2 - limit / 2); x1 = Math.min(x1, x0 + limit); }
    if (y1 - y0 > limit) { y0 = Math.max(y0, place.h / 2 - limit / 2); y1 = Math.min(y1, y0 + limit); }
    const pad = job.inkGlow ? 96 : 24;
    x0 = Math.floor(x0 - pad); y0 = Math.floor(y0 - pad);
    const w = Math.max(1, Math.ceil(x1 + pad) - x0), h = Math.max(1, Math.ceil(y1 + pad) - y0);
    job.ink = { x: x0, y: y0, w: w, h: h };
    job.rootSize = [place.w, place.h];
    // The root's own size is written in pixels; a limit on it given as a share of its
    // container would be worked out against this box instead, and wrap its words anew.
    root.setAttribute('style', (root.getAttribute('style') || '') + ';position:absolute;left:' + (-x0) + 'px;top:' + (-y0) + 'px;right:auto;bottom:auto;margin:0px;transform:none;translate:none;rotate:none;scale:none;'
      + 'opacity:1;animation:none;transition:none;max-width:none;max-height:none;min-width:0px;min-height:0px;');
    const wrap = inert.createElement('div');
    wrap.setAttribute('style', 'position:relative;width:' + w + 'px;height:' + h + 'px;margin:0;padding:0;border:0;');
    wrap.appendChild(root);
    return { root: wrap, width: w, height: h };
  };
  const partOf = (session, node) => {
    const byRoot = session.parts.byRoot;
    if (!byRoot.size) return null;
    // Up the tree as the browser lays it out: a node shown through a slot sits where the slot is.
    for (let up = node; up; up = up.assignedSlot || up.parentNode || (isShadow(up) ? up.host : null)) {
      if (up.nodeType !== 1) continue;
      const part = byRoot.get(up);
      if (part) return part;
    }
    return null;
  };
  const markPart = (part, now) => { if (!part.dirty) { part.dirty = true; part.dirtyAt = now; } };
  // A part is shown once the page's own drawing has landed without it; where that drawing
  // has been given up for good, at once, or it would wait for a landing that never comes.
  const landed = (session, part) => session.dom.broken || part.gen <= session.dom.partsGen;
  // What an element's own style attribute says beyond where it sits and how faint it is: a
  // root whose style changes only in those is put somewhere else, never drawn again. A custom
  // property counts as a change, since anything under the root may read it.
  const inlineKey = (el) => {
    const style = el.style;
    let key = el.className && typeof el.className === 'string' ? el.className + '|' : '|';
    if (!style) return key;
    for (let i = 0; i < style.length; i++) { const name = style[i]; if (!MOVES.has(name)) key += name + ':' + style.getPropertyValue(name) + ';'; }
    return key;
  };
  // An animation that only moves or fades the element it runs on.
  const movers = new WeakMap();
  const movesOnly = (animation) => {
    let found = movers.get(animation);
    if (found !== undefined) return found;
    found = false;
    try {
      if (typeof animation.transitionProperty === 'string') found = MOVES.has(animation.transitionProperty);
      else {
        const frames = animation.effect.getKeyframes();
        found = frames.length > 0 && frames.every((frame) => Object.keys(frame).every((name) => name === 'offset' || name === 'computedOffset' || name === 'easing' || name === 'composite' || MOVES.has(name)));
      }
    } catch { found = false; }
    movers.set(animation, found);
    return found;
  };
  // The page drawn next, ahead of its spacing, for a veil it holds or is to be cut around. Once
  // for each veil in a recording, once in three seconds for all of them or half the page's usual
  // spacing where that is longer (a game may make a new one each time it shows it), and never
  // where the last drawing failed or cost the game a frame. Asked while the page is being drawn,
  // it is kept until that drawing lands, which may have copied the veil as it was.
  const soonForVeil = (session, el) => {
    const dom = session.dom, parts = session.parts, now = performance.now();
    if (parts.hurried.has(el) || dom.stalls || dom.broken) return;
    if (dom.busy) { parts.hurryFor = el; return; }
    if (dom.failed || now - parts.hurriedAt < Math.max(3000, dom.spent * rec.domCostFactor / 2)) return;
    parts.hurried.add(el);
    parts.hurriedAt = now;
    dom.next = Math.min(dom.next, now);
  };
  // AN ELEMENT HIDDEN IS A DEPARTURE (27 Dec 2026). A pause screen, a scoreboard, a menu: a game
  // shows one over the play and puts it away again, and one of more than VEIL_ELEMENTS elements
  // over the whole view is not a part, so it was in the page's held drawing, and stayed there
  // until the page was drawn again. That is seconds on a large page, and up to domStallMaxMs on a
  // busy one: a Cats vs. Dogs replay had the pause menu and its scoreboard over all sixteen
  // seconds of play, with the menu long closed. Its pieces are parts only where a drawing of the
  // page lifts them while it is open, and not at all once the HUD holds partsMax.
  //
  // So an element the held drawing paints that the page has hidden by a class or a style is taken
  // out of the held copy (faded to nothing there, and marked as painting in no layer), and the
  // layers it painted in are decoded again from that copy, with no walk of the page: a words
  // turn's cost, spaced as words are (dom.leaving, refreshDom). One shown again while the copy
  // still has it is put back the same way, so a screen opened a second time is in the clip
  // without waiting for the page's next drawing. Until the decode lands the held pictures still
  // show the element, which is a frame or two. Where it cannot be had soon (a drawing in flight,
  // drawings put off after a stall) and the element covered half the view or more, its layers
  // are not drawn at all until it lands (dom.mustGo): the HUD that shares them is out of the clip
  // for that while, where a closed menu over the play spoils it. An element taken out of the page
  // counts only where it covered half the view and nothing came in its place, since a HUD redrawn
  // by replacing its elements would otherwise be blank between drawings. One that is moving (a
  // transition or an animation on it) is left to the page's own drawing, as before.
  //
  // Each layer owed a decode carries when it was asked for: a drawing that lands settles only what
  // was asked before it began, since its copy may have been written before the element went. A
  // departure's turn never moves the page's own next drawing, so an element that blinks by a class
  // costs decodes at the words' spacing and never holds the page's drawing off. One over half the
  // view may go ahead of that spacing once a second while no stall is being waited out: a menu
  // closed just after a line of words was drawn would otherwise take the HUD out with it.
  const LEFT_MAX = 64;
  const LEFT_HURRY_MS = 1000;
  // Whether the held copy can be decoded again as it stands: cut for these canvases, this size of
  // view and these parts, with no drawing around new parts owed.
  const heldFits = (session) => {
    const dom = session.dom;
    return !dom.aroundParts && dom.images.length > 0 && Boolean(dom.cloneRoot) && dom.sceneId === session.sceneId && dom.partsVersion === session.parts.version
      && dom.viewDrawn === innerWidth + 'x' + innerHeight;
  };
  // Whether a departure's turn may run now, or as good as.
  const leaveSoon = (session, now) => {
    const dom = session.dom;
    return !dom.busy && heldFits(session) && (dom.nextWords - now <= rec.domMinIntervalMs || (!dom.stalls && now - dom.leftHurriedAt >= LEFT_HURRY_MS));
  };
  // The layers a mark covers, as drawPage sets them: one bit a layer, every layer past the 31st.
  const layersIn = (mask, count) => {
    const found = [];
    for (let at = 0; at < count; at++) if (mask === -1 || (at <= 30 && (mask & (1 << at)))) found.push(at);
    return found;
  };
  // Whether the page shows the element now. One hidden by visibility with something inside it
  // that is visible all the same still shows that, and so does one with too much inside to ask.
  const stillShows = (el) => {
    if (!el.isConnected) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || !(Number(style.opacity) > 0.01)) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false;
    if (style.visibility === 'visible') return true;
    const inside = el.getElementsByTagName('*');
    if (inside.length > 256) return true;
    for (const inner of inside) if (getComputedStyle(inner).visibility === 'visible') return true;
    return false;
  };
  const moving = (el) => typeof el.getAnimations === 'function' && el.getAnimations().length > 0;
  // On its way in: laid out and visible, at nothing still, with a transition or an animation on it.
  const arriving = (el) => {
    if (!el.isConnected || !moving(el)) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility === 'visible' && (typeof el.checkVisibility !== 'function' || el.checkVisibility());
  };
  // The held pictures of some layers, put out of the clip until those layers are decoded again.
  // Freed when the next drawing lands, since one in flight may have taken them up already.
  const dropLayers = (dom, list) => {
    let images = null;
    for (const at of list) {
      const layer = dom.images[at];
      if (!layer) continue;
      images = images || dom.images.slice();
      images[at] = null;
      dom.dropped.add(layer);
    }
    if (images) { dom.images = images; dom.any = images.some(Boolean); }
  };
  const leave = (session, el, removed) => {
    const dom = session.dom, now = performance.now();
    if (dom.broken || !dom.cloneMap || !dom.cloneMarks || !dom.images.length) return;
    const held = dom.cloneMap.get(el);
    const mask = held && held.style ? dom.cloneMarks.paintsIn.get(held) || 0 : 0;
    if (!mask) return;
    const own = held.style;
    // Walked at nothing already: it paints nothing in the held pictures.
    if (own.opacity !== '' && Number(own.opacity) <= 0.01) return;
    // Its size as it was walked, which the page may no longer give (display: none, taken out).
    const covers = (Number.parseFloat(own.width) || 0) * (Number.parseFloat(own.height) || 0) >= innerWidth * innerHeight * 0.5;
    if (removed && !covers) return;
    // Full: this one waits for the page's next drawing, as before. Making room by forgetting an
    // older one would leave that one faded in the copy with nothing to put it back (Greptile).
    if (dom.left.size >= LEFT_MAX && !dom.left.has(el)) return;
    const was = [own.getPropertyValue('opacity'), own.getPropertyPriority('opacity')];
    own.setProperty('opacity', '0', 'important');
    dom.cloneMarks.paintsIn.set(held, 0);
    dom.left.set(el, { at: now, held: held, mask: mask, was: was });
    const layers = layersIn(mask, dom.images.length);
    for (const at of layers) dom.leaving.set(at, now);
    if (!covers) return;
    for (const at of layers) dom.mustGo.set(at, now);
    if (!leaveSoon(session, now)) dropLayers(dom, layers);
  };
  // Shown again while the held copy still has it taken out: put back, and its layers decoded again.
  const comeBack = (session, el) => {
    const dom = session.dom, now = performance.now();
    const left = dom.left.get(el);
    if (!left) return;
    dom.left.delete(el);
    if (!dom.cloneMap || dom.cloneMap.get(el) !== left.held) return;
    // Only the opacity the departure set goes back to what the walk wrote.
    if (left.was[0]) left.held.style.setProperty('opacity', left.was[0], left.was[1]);
    else left.held.style.removeProperty('opacity');
    dom.cloneMarks.paintsIn.set(left.held, left.mask);
    for (const at of layersIn(left.mask, dom.images.length)) dom.leaving.set(at, now);
  };
  // AN ELEMENT SHOWN IS AN ARRIVAL (25 Dec 2026). A banner, a menu or a scope a game keeps in the
  // page and shows with a style or a class was not in the page's held drawing any more than one
  // added to the page is, and it waited for the next one. It is a part at once, as an added one
  // is (settleParts), where the held copy says it painted nothing.
  const liftShown = (session, el) => {
    const dom = session.dom, parts = session.parts;
    if (parts.off || dom.broken || !dom.cloneMap || !dom.images.length || !(el instanceof HTMLElement) || !el.isConnected) return false;
    if (parts.list.length >= rec.partsMax || parts.byRoot.has(el) || parts.never.has(el) || (parts.refused.get(el) || 0) > performance.now()) return false;
    const held = dom.cloneMap.get(el);
    if (held) {
      const faded = Boolean(held.style) && held.style.opacity !== '' && Number(held.style.opacity) <= 0.01;
      if (!faded && !(dom.cloneMarks && dom.cloneMarks.paintsIn.get(held) === 0)) return false;
    }
    if ((parts.passed.get(el) || 0) > performance.now()) return false;
    const style = getComputedStyle(el);
    if (!outOfFlow(style) || style.display === 'none' || style.visibility !== 'visible' || partOf(session, el)) return false;
    // At nothing still, but on its way in: a transition's first frame.
    if (!showsNow(style) && !(typeof el.getAnimations === 'function' && el.getAnimations().length)) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false;
    // An SVG is copied whole, with any HTML in it.
    const check = !el.closest('foreignObject') && underFrames(el, new Map(), style) ? liftCheck(el, style, mayVeil(session, el)) : null;
    // One that will not do is not asked again in every frame it changes in.
    if (!check) { parts.passed.set(el, performance.now() + 500); return false; }
    liftPart(session, el, check, 0);
    // Drawn again around it, so what the page paints over it is over it in the clip.
    dom.dirty = true;
    dom.changedAll = true;
    if (check.veil) soonForVeil(session, el);
    return true;
  };
  // What a change to an element's own attributes did to whether it shows (settleParts).
  const lookAt = (session, el, now) => {
    const parts = session.parts;
    if (!el.isConnected || partOf(session, el) || liftShown(session, el)) return;
    const dom = session.dom;
    const held = dom.cloneMap ? dom.cloneMap.get(el) : null;
    if (held && dom.cloneMarks) {
      if (dom.left.has(el)) { if (stillShows(el) || arriving(el)) comeBack(session, el); }
      else if (dom.cloneMarks.paintsIn.get(held) && !moving(el) && !stillShows(el)) leave(session, el, false);
    }
    // Whether it covers the view is read once a second: most of what changes does not.
    let known = parts.flips.get(el);
    if (known && !known.covers && now - known.at < 1000) return;
    const style = getComputedStyle(el);
    const shows = showsNow(style);
    if (!known) parts.flips.set(el, known = { covers: false, at: -Infinity, shows: shows, count: 0 });
    if (now - known.at >= 1000 && shows) { known.at = now; known.covers = outOfFlow(style) && coversView(el, style, el.getBoundingClientRect()); }
    if (known.shows === shows) return;
    known.shows = shows;
    known.count++;
    if (!known.covers || !veilLike(el)) return;
    // The page's held drawing still shows one that has just gone, over the whole clip.
    if (!shows) soonForVeil(session, el);
    if (known.count >= 2 && style.display !== 'none') wishLift(session, el, now);
  };
  // The outermost element round a node that can be drawn apart is asked for (parts.wish), and
  // the page's next drawing, a whole one, lifts it as it reaches it.
  const wishLift = (session, node, now) => {
    const parts = session.parts;
    if (liftShown(session, node)) return true;
    if (parts.off || session.dom.broken || parts.list.length + parts.wish.size >= rec.partsMax) return false;
    const path = [];
    for (let up = node.nodeType === 1 ? node : parentOf(node); up && up !== document.body && up !== document.documentElement; up = parentOf(up)) path.push(up);
    for (let at = path.length - 1; at >= 0; at--) {
      const el = path[at];
      if (parts.wish.has(el)) return true;
      if (parts.never.has(el) || (parts.refused.get(el) || 0) > now) continue;
      const style = getComputedStyle(el);
      if (!outOfFlow(style)) continue;
      const check = liftCheck(el, style, at === 0 && el === node && mayVeil(session, el));
      if (check) {
        parts.wish.add(el);
        session.dom.dirty = true;
        session.dom.changedAll = true;
        // The held drawing has the veil as it stood, over the whole clip until the next one.
        if (check.veil) soonForVeil(session, el);
        return true;
      }
      // One that failed only for covering the view is not refused: it may be a veil when it is
      // shown itself, and something moving inside it asked here.
      if (at === 0 || !veilLike(el)) parts.refused.set(el, now + 2000);
    }
    return false;
  };
  // A part's drawing that cost the game a long frame puts off every part's, for domBackoffMs,
  // doubling each time it happens again up to domStallMaxMs, as the page's own drawing is put
  // off by one of its own (refreshDom); a clean one starts the doubling again. Every part paints
  // on the one thread, so one that cost a frame says the next will too: until 3 Dec 2026 only
  // the part that had cost it was put off, two seconds, and each of the rest went ahead, the
  // ones never drawn first. Forty boxes lifted at once, on a machine where a paint took 80 ms,
  // cost the game a long frame every 80 ms for three seconds. The page's own drawing is never
  // blamed for a part's, and a part's never counts towards domStallsMax.
  const pauseParts = (parts, now) => {
    parts.slow++;
    parts.pausedUntil = Math.max(parts.pausedUntil, now + Math.min(rec.domStallMaxMs, rec.domBackoffMs * Math.pow(2, parts.slow - 1)));
  };
  // A veil's picture is the size of the view and says nothing of what a label costs, so a slow one
  // puts off the veils alone, all of them, since a game may make a new one for every hit: the
  // pictures they have go on being shown as faint as the page has them.
  const pauseFor = (parts, part, now) => {
    if (!part.veil) { pauseParts(parts, now); return; }
    parts.veilsSlow++;
    parts.veilsPausedUntil = Math.max(parts.veilsPausedUntil, now + Math.min(rec.domStallMaxMs, rec.domBackoffMs * Math.pow(2, parts.veilsSlow - 1)));
  };
  // A turn at the thread, shared by every part being drawn: one idle period is asked for, and
  // each drawing that comes to it while it lasts goes straight on, so three small parts are
  // walked in the idle time of one frame rather than one each in three. What comes back is how
  // long is left of it. A drawing waiting for a turn when the parts are put off goes no further.
  const partTurn = (parts, job) => {
    const next = parts.turns.then(async () => {
      for (let waited = 0; parts.hold && waited < 200; waited++) await new Promise((resolve) => nativeSetTimeout.call(globalThis, resolve, 16));
      if (performance.now() < parts.pausedUntil) throw new Error(PAUSED);
      const left = parts.sliceUntil - performance.now();
      if (left > 0.5) return left;
      const deadline = await idleSlice();
      const span = sliceFor(job, deadline);
      parts.sliceUntil = performance.now() + span;
      return span;
    });
    parts.turns = next.catch(() => 0);
    return next;
  };
  // A part hidden since it was last placed is not drawn: drawn while the page does not show it, it
  // is a picture of nothing, which took the place of the one it had, and the part was out of the
  // clip for the first pictures after it came back. It keeps what it has, and the change it is owed.
  const hiddenNow = (part) => {
    if (part.drawn === -Infinity) return false;
    const style = getComputedStyle(part.root);
    if (style.display === 'none' || (typeof part.root.checkVisibility === 'function' && !part.root.checkVisibility())) return true;
    return part.visibility === 'visible' && style.visibility !== 'visible' && !showsInside(part, performance.now());
  };
  const drawPart = async (session, part) => {
    const dom = session.dom, parts = session.parts;
    part.dirty = false;
    part.drawing = true;
    const windows = [];
    const job = { deadline: performance.now() + rec.domDeadlineMs, sliceMs: rec.domSliceMs, sliceIdleMs: rec.domSliceIdleMs, spent: 0, bytes: 0, slowest: 0, lightOnly: dom.lightOnly,
      cache: dom.cache, files: dom.files, pictures: dom.pictures, sizes: dom.sizes, refused: dom.refused, scale: session.scale, windows: windows, stop: new AbortController(), active: 0, queue: [],
      parts: parts, partRoot: part.root, veil: part.veil, faceList: dom.faceList, scrollRules: dom.scrollRules, inkFonts: new Set(), inkBox: [Infinity, Infinity, -Infinity, -Infinity], inkClips: [],
      fetching: session.fetchStop.signal };
    job.turn = () => partTurn(parts, job);
    job.turnLeft = () => parts.sliceUntil - performance.now();
    let images = null;
    try {
      job.firstBudget = Math.max(0.5, await job.turn());
      if (session.stopped || part.gone || !part.root.isConnected) return false;
      if (hiddenNow(part)) { part.dirty = true; return false; }
      const scene = session.scene;
      const scale = session.scale;
      const style = getComputedStyle(part.root);
      // Whether it can still be drawn apart, and what clips it now, as when it was lifted.
      const check = liftCheck(part.root, style, part.veil);
      if (!check) throw new Error(UNLIFT);
      part.clips = check.clips;
      const key = inlineKey(part.root);
      const visibility = style.visibility;
      let stills = new Map();
      if (session.baked.some((item) => part.root.contains(item.el))) {
        stills = await stillsFor(session, part.root);
        job.firstBudget = Math.max(0.5, await job.turn());
      }
      const baked = stills.size > 0;
      let pictures = [];
      // A part's layers are its own size, so a panel of twenty small canvases, with words
      // between them, may have a layer for each.
      const layers = layersFor(scene);
      layers.maxLayers = 32;
      try { pictures = await withBudget(drawPage(stills, 1, 1, job, layers), job); }
      catch (error) { if (!error || error.message !== 'nothing to draw') throw error; }
      if (session.stopped || part.gone) return false;
      // Or hidden while it was being copied.
      if (hiddenNow(part)) { part.dirty = true; return false; }
      images = [];
      const ink = job.ink || { x: 0, y: 0, w: 1, h: 1 };
      // Whether this drawing's own paint put the parts off. Its other layers are painted all the
      // same: stopped there, a part with HTML each side of a canvas in it painted its first layer
      // slow, threw the rest away, and did the same every time it was tried, so it never reached
      // the clip (Greptile on #2570). Its cost is paid once the decode is done.
      let pausedHere = false;
      for (let at = 0; at < pictures.length; at++) {
        if (!pictures[at]) continue;
        // Another part's paint, in flight beside this one, may have put the parts off since.
        if (!pausedHere && performance.now() < parts.pausedUntil) throw new Error(PAUSED);
        const painted = performance.now();
        const canvas = makeCanvas();
        canvas.width = Math.max(1, Math.round(ink.w * scale));
        canvas.height = Math.max(1, Math.round(ink.h * scale));
        canvas.getContext('2d').drawImage(pictures[at], 0, 0, canvas.width, canvas.height);
        images.push({ canvas: canvas, after: at === 0 ? null : scene[at - 1] ? scene[at - 1].el : null });
        const paintedFor = performance.now() - painted;
        job.spent += paintedFor;
        // A paint this slow is judged here and now, not at the next look: the drawings in
        // flight beside it would otherwise each paint before it was.
        if (paintedFor > rec.domStepMaxMs && !pausedHere) { pauseFor(parts, part, performance.now()); pausedHere = true; }
      }
      for (const image of part.images) { image.canvas.width = 0; image.canvas.height = 0; }
      part.images = images;
      part.ink = ink;
      part.key = key;
      part.visibility = visibility;
      part.baked = baked;
      part.size = job.rootSize || null;
      parts.drawn++;
      part.scale = scale;
      part.sceneId = session.sceneId;
      part.failed = 0;
      part.drawn = performance.now();
      part.cost = job.spent;
      return true;
    } catch (error) {
      if (images) for (const image of images) { image.canvas.width = 0; image.canvas.height = 0; }
      // Put off with the rest (pauseParts): no fault of this part's, and drawn once they may be.
      if (error && error.message === PAUSED) { part.dirty = true; part.next = Math.max(part.next, parts.pausedUntil); return false; }
      // A part that cannot be drawn apart after all, or that fails three times running, goes
      // back into the page's own drawing for the rest of the recording.
      part.failed++;
      // The page is drawn again at once, ahead of its spacing: until it lands the part is in
      // the clip nowhere.
      if ((error && error.message === UNLIFT) || part.failed >= 3) {
        dropPart(session, part, true);
        markDirty(session);
        // A veil that came since the held drawing is not in it, and one is made for every hit in
        // some games: the page is drawn for it in its own time.
        if (!part.veil || part.gen > 0) dom.next = 0;
      }
      else { part.dirty = true; part.next = performance.now() + 1000 * part.failed; }
      return false;
    } finally {
      part.drawing = false;
      const spent = job.spent || 0;
      const ended = performance.now();
      // A part is next drawn no sooner than partCostFactor times what this drawing cost the
      // thread, so each takes at most about that share of it, and a large part (a panel of a
      // thousand elements) is drawn rarely while a small one (a line being typed) keeps up:
      // one spacing for all of them put the small ones off by the large one's cost. What all
      // of them cost together is kept for the last second (refreshParts).
      part.next = Math.max(part.next, ended + spent * rec.partCostFactor);
      parts.spent.push([ended, spent]);
      // Judged against the long frames the browser reports, at the parts' next look
      // (refreshParts): a part's drawing that cost the game a frame puts off every part's.
      part.windows = windows.length ? windows : null;
    }
  };
  // The parts due a drawing, oldest change first, a few at a time. One never drawn yet goes
  // ahead of the spacing: until it has a picture it is in the clip nowhere.
  const refreshParts = (session, now) => {
    const parts = session.parts;
    if (!parts.list.length || session.stopped || parts.off || parts.hold) return;
    // Together the parts take no more of any second than one part in partCostFactor of it.
    while (parts.spent.length && parts.spent[0][0] < now - 1000) parts.spent.shift();
    let lately = 0;
    for (const entry of parts.spent) lately += entry[1];
    const late = lately < 1000 / rec.partCostFactor;
    // The drawings since the last look, against the long frames reported since (pauseParts).
    let stalled = false, clean = false;
    for (const part of parts.list) {
      if (!part.windows || part.drawing) continue;
      if (stalledDuring(part.windows)) { if (part.veil) pauseFor(parts, part, now); else stalled = true; }
      else if (!part.veil) clean = true;
      else if (now >= parts.veilsPausedUntil) parts.veilsSlow = 0;
      part.windows = null;
    }
    if (stalled) pauseParts(parts, now);
    else if (clean && now >= parts.pausedUntil) parts.slow = 0;
    if (now < parts.pausedUntil) return;
    let room = 3 - parts.running;
    if (room <= 0) return;
    const due = [];
    for (const part of parts.list) {
      // One the page is not showing (a menu closed by its container) is not drawn, and keeps
      // whatever change it is owed for when it is shown (placeParts).
      if (part.gone || part.drawing || part.hidden || part.hushed || (part.veil && now < parts.veilsPausedUntil) || !landed(session, part)) continue;
      if (part.images.length || part.drawn > -Infinity) {
        // A canvas drawn into a part's picture (A FEW LIVE LAYERS) moves only as often as the part is drawn.
        if (now < part.animUntil || (now - part.drawn > (part.baked ? 1000 : rec.partRefreshMs) && (part.place || !part.veil)) || part.scale !== session.scale || part.sceneId !== session.sceneId) markPart(part, now);
        if (!part.dirty || !late || now < part.next) continue;
      } else if (now < part.next || lately > 3000 / rec.partCostFactor) continue;
      due.push(part);
    }
    if (!due.length) return;
    due.sort((a, b) => (a.drawn > -Infinity ? 1 : 0) - (b.drawn > -Infinity ? 1 : 0) || a.dirtyAt - b.dirtyAt);
    for (const part of due) {
      if (room-- <= 0) break;
      parts.running++;
      part.drawing = true;
      void drawPart(session, part).catch(() => false).then(() => { parts.running--; });
    }
  };
  // Every part without a picture drawn before the page's new drawing is shown, when a drawing
  // was already held: the held one still shows them where they were, and the new one has them
  // nowhere, so swapping before they are ready would blink them out of the clip.
  const fillParts = async (session, gen) => {
    const parts = session.parts;
    const waiting = parts.list.filter((part) => !part.gone && !part.drawing && part.gen <= gen && part.drawn === -Infinity);
    let at = 0;
    const worker = async () => { while (at < waiting.length && !session.stopped) { const part = waiting[at++]; if (!part.gone && !part.drawing) await drawPart(session, part).catch(() => false); } };
    await Promise.all([worker(), worker(), worker(), worker()]);
  };
  const sortParts = (parts) => {
    const memo = new Map();
    const before = parts.list.map((part) => part.tier);
    const order = parts.list.slice();
    for (const part of parts.list) part.tier = stackOf(part.root, memo).tier;
    parts.list.sort((a, b) => a.tier - b.tier || (a.root === b.root ? 0 : follows(a.root, b.root) ? -1 : 1));
    parts.sorted = true;
    // Only a change of order or of tier is a change to what the page's layers are cut around.
    if (parts.list.some((part, at) => part !== order[at] || part.tier !== before[at])) parts.version++;
  };
  // Everything drawn apart from the page's own pictures, in the order the browser paints it: the
  // canvases and videos on screen and the parts, as one list. The page's HTML is cut into
  // layers between them, so a pause screen left in the page's drawing still covers a HUD that
  // is drawn in parts, and a tooltip drawn as a part still sits over the pause screen. Kept
  // until the canvases on screen or the parts change.
  // What the page's own layers are cut around: all of that, or the canvases and videos alone
  // once a drawing has run out of layers with the parts among its cuts (partCuts). The parts
  // are then painted over the layer they were lifted out of (copyFrame).
  // The veils stay among the cuts for one more try: painted over the whole layer, a scope's black
  // surround would hide the HUD that stands over it.
  const cutsOf = (session) => session.partCuts === 0 ? session.scene.map((item) => ({ el: item.el, tier: item.tier, part: null }))
    : session.partCuts === 1 ? marksOf(session).filter((mark) => !mark.part || mark.part.veil) : marksOf(session);
  const marksOf = (session) => {
    const parts = session.parts;
    const key = session.sceneId + ':' + parts.version + ':' + session.scene.length;
    if (session.marksKey === key && session.marks) return session.marks;
    const media = session.scene.map((item) => ({ el: item.el, tier: item.tier, part: null }));
    const own = parts.off ? [] : parts.list.filter((part) => !part.gone).map((part) => ({ el: part.root, tier: part.tier, part: part }));
    const marks = [];
    let a = 0, b = 0;
    const before = (x, y) => x.tier < y.tier || (x.tier === y.tier && x.el !== y.el && follows(x.el, y.el));
    while (a < media.length || b < own.length) {
      if (b >= own.length || (a < media.length && !before(own[b], media[a]))) marks.push(media[a++]);
      else marks.push(own[b++]);
    }
    session.marks = marks;
    session.marksKey = key;
    return marks;
  };
  // A change the watch saw, for the page's own drawing: what changed is kept, not just that
  // something did (affectedLayers), and a place that changes twice within partHeatMs is asked
  // for as a part (settleParts).
  const baseChanged = (session, record, now) => {
    const dom = session.dom, parts = session.parts;
    const target = record.target;
    dom.dirty = true;
    // Taken out, with nothing put in its place anywhere in the same batch of changes, and not put
    // back somewhere else in the same script. One that comes back later is looked at again.
    if (record.type === 'childList' && dom.cloneMap) {
      if (!dom.batchAdded) for (const node of record.removedNodes) if (node.nodeType === 1 && !node.isConnected) leave(session, node, true);
      for (const node of record.addedNodes) if (node.nodeType === 1 && dom.left.has(node) && parts.looks.size < 64) parts.looks.add(node);
    }
    if (!parts.off) {
      const key = target.nodeType === 1 ? target : target.parentNode;
      if (key && key.nodeType === 1) {
        const last = parts.heat.get(key);
        parts.heat.set(key, now);
        if (last !== undefined && now - last < rec.partHeatMs && parts.hot.size < 32 && (parts.cold.get(key) || 0) < now) parts.hot.add(key);
      }
    }
    if (dom.changedAll) return;
    dom.changed.add(target);
    if (record.type === 'attributes') dom.changedAttr.add(target);
    if (record.type === 'childList') for (const node of record.removedNodes) if (node.nodeType === 1) dom.changed.add(node);
    if (dom.changed.size > 64) { dom.changedAll = true; dom.changed.clear(); }
  };
  // A change inside a part is that part's alone. True when the record is spoken for.
  const routePart = (session, record, now) => {
    const parts = session.parts;
    if (parts.off) return false;
    const target = record.target;
    const part = partOf(session, target);
    if (part) {
      if (part.root === target && record.type === 'attributes') {
        // Where the root sits and how faint it is are read every frame: only a change to
        // what it draws is a reason to draw it again.
        if (record.attributeName === 'style' && part.key !== null && inlineKey(target) === part.key) return true;
        parts.sorted = false;
      }
      markPart(part, now);
      return true;
    }
    // Elements arriving or leaving: settled at the next frame, where their styles are read
    // anyway, so the watch never makes the browser lay the page out mid-script.
    if (record.type === 'childList') {
      let maybe = record.addedNodes.length + record.removedNodes.length > 0;
      for (const node of record.addedNodes) if (node.nodeType !== 8 && (node.nodeType !== 1 || SKIPPED.test(node.localName))) maybe = false;
      for (const node of record.removedNodes) if (node.nodeType !== 8 && !(node.nodeType === 1 && parts.byRoot.has(node))) maybe = false;
      if (maybe && parts.arrivals.length < 256) { parts.arrivals.push(record); return true; }
    }
    if (record.type === 'attributes' && target instanceof HTMLElement && /^(class|style|hidden|open|data-.*)$/.test(record.attributeName || '') && parts.looks.size < 64) {
      parts.looks.add(target);
      // A class or a mark on something above an element that shows nothing is how many games show it.
      if (record.attributeName !== 'style') for (const el of session.dom.unseen) if (el !== target && target.contains(el) && parts.looks.size < 64) parts.looks.add(el);
    }
    // A class changed on an ancestor restyles what is under it, and a class or a style changed
    // there may change what clips it, or whether it can be drawn apart at all (an ancestor
    // given overflow: hidden, or a scale): looked at again at the next frame (settleParts).
    if (record.type === 'attributes' && (record.attributeName === 'class' || record.attributeName === 'style') && target.nodeType === 1 && parts.list.length) {
      for (const each of parts.list) {
        if (!target.contains(each.root)) continue;
        each.recheck = true;
        if (record.attributeName === 'class') markPart(each, now);
      }
    }
    return false;
  };
  // Once a frame, before the picture: arrivals become parts or the page's own change, hot
  // places are asked for, and parts whose roots have left the page are let go.
  const settleParts = (session, now) => {
    const parts = session.parts;
    if (parts.off) return;
    if (parts.arrivals.length) {
      const records = parts.arrivals;
      parts.arrivals = [];
      session.dom.batchAdded = records.some((record) => [...record.addedNodes].some((node) => node.nodeType === 1));
      const big = new Map();
      for (const record of records) {
        let spoken = true;
        try {
          for (const node of record.addedNodes) {
            // A part moved to another place in the page has other boxes round it now.
            if (node.nodeType === 1 && parts.byRoot.has(node)) { parts.byRoot.get(node).recheck = true; parts.sorted = false; continue; }
            if (node.nodeType !== 1 || SKIPPED.test(node.localName) || partOf(session, node)) continue;
            if (!node.isConnected) continue;
            const style = getComputedStyle(node);
            if (style.display === 'none') continue;
            const check = parts.list.length < rec.partsMax && !parts.never.has(node) && outOfFlow(style) && underFrames(node, big, style) ? liftCheck(node, style, mayVeil(session, node)) : null;
            if (!check) { spoken = false; continue; }
            // Landed already: the page's held drawing was made before it arrived. One being
            // made now may have walked it in, though, and is followed by another without it.
            liftPart(session, node, check, 0);
            if (check.veil) { session.dom.dirty = true; session.dom.changedAll = true; soonForVeil(session, node); }
            if (session.dom.busy) { session.dom.dirty = true; session.dom.changedAll = true; }
          }
        } catch { spoken = false; }
        if (!spoken) baseChanged(session, record, now);
      }
    }
    if (parts.looks.size) {
      for (const el of parts.looks) { try { lookAt(session, el, now); } catch { /* Left to the page's own drawing. */ } }
      parts.looks.clear();
    }
    if (parts.hot.size) {
      for (const el of parts.hot) if (el.isConnected && !partOf(session, el) && !wishLift(session, el, now)) parts.cold.set(el, now + 2000);
      parts.hot.clear();
    }
    for (let at = parts.list.length - 1; at >= 0; at--) if (!parts.list[at].root.isConnected) dropPart(session, parts.list[at], false);
    // What clips each part, and whether it can still be drawn apart, where something above it
    // changed (routePart): read when it was lifted and never again, a clip added later was
    // ignored and one taken away went on cutting the part off (Greptile on #2533). At most
    // four times a second for a part, since a container may be restyled every frame.
    for (const part of parts.list.slice()) {
      if (!part.recheck || part.drawing || now - part.checked < 250) continue;
      part.recheck = false;
      part.checked = now;
      let check = null;
      try { check = liftCheck(part.root, getComputedStyle(part.root), part.veil); } catch { check = null; }
      if (check) part.clips = check.clips;
      else { parts.refused.set(part.root, now + 5000); dropPart(session, part, false); markDirty(session); session.dom.next = 0; }
    }
    if (!parts.sorted && parts.list.length) { try { sortParts(parts); } catch { parts.sorted = true; } }
  };
  // Whether anything in a hidden part says it is visible all the same: such a part is drawn as it
  // stands. Read when the part is hidden and four times a second from then on.
  const showsInside = (part, now) => {
    if (now - part.hushAt < 250) return part.inside;
    part.hushAt = now;
    const inside = part.root.getElementsByTagName('*');
    part.inside = inside.length > 256;
    if (!part.inside) for (const el of inside) if (getComputedStyle(el).visibility === 'visible') { part.inside = true; break; }
    return part.inside;
  };
  // Where each part is this frame, how faint, and what clips it. True when any is to be drawn.
  const placeParts = (session) => {
    const parts = session.parts;
    if (!parts.list.length || parts.off) return false;
    const fades = new Map();
    const fadeOf = (el) => {
      if (!el || el === document.documentElement) return 1;
      let fade = fades.get(el);
      if (fade === undefined) { fade = Number(getComputedStyle(el).opacity) * fadeOf(parentOf(el)); fades.set(el, fade); }
      return fade;
    };
    let any = false;
    let mark = parts.drawn | 0;
    let unfit = null;
    const now = performance.now();
    for (const part of parts.list) {
      part.place = null;
      if (part.gone || !landed(session, part) || !part.root.isConnected) continue;
      const root = part.root;
      const style = getComputedStyle(root);
      const shown = style.display !== 'none' && (typeof root.checkVisibility === 'function' ? root.checkVisibility() : root.getClientRects().length > 0);
      // Back on the page after a spell off it: whatever changed meanwhile was not drawn.
      if (shown && part.hidden) markPart(part, now);
      part.hidden = !shown;
      if (!shown) continue;
      // Hidden or shown through an ancestor, which no change inside the part says. One drawn while
      // it showed keeps that picture and is only left out of the clip while it is hidden, so it
      // goes and comes back in the frame it does on the page.
      if (style.visibility === 'visible') part.hushAt = -Infinity;
      part.hushed = part.drawn > -Infinity && part.visibility === 'visible' && style.visibility !== 'visible' && !showsInside(part, now);
      if (part.hushed) continue;
      if (part.drawn > -Infinity && style.visibility !== part.visibility) markPart(part, now);
      const place = boxOf(root, style);
      // Turned out of the plane, or scaled or turned by something above it since it was
      // lifted (its reported box is no longer its own turned box): no longer a part. The
      // page's drawing takes it back, at once.
      if (!place || Math.abs(place.rect.width - place.spanX) > Math.max(2, place.spanX * 0.02) || Math.abs(place.rect.height - place.spanY) > Math.max(2, place.spanY * 0.02)) { (unfit || (unfit = [])).push(part); continue; }
      // A box pinned on two sides changes size as one of them moves, which no move redraws.
      if (part.size && (part.size[0] !== place.w || part.size[1] !== place.h)) markPart(part, now);
      if (!part.images.length) continue;
      const alpha = Number(style.opacity) * fadeOf(parentOf(root));
      if (!(alpha > 0.004)) continue;
      part.shownAt = now;
      let clip = null;
      for (const el of part.clips) {
        if (!el.isConnected) continue;
        const box = el.getBoundingClientRect();
        const left = box.left + el.clientLeft, top = box.top + el.clientTop, right = left + el.clientWidth, bottom = top + el.clientHeight;
        clip = clip ? [Math.max(clip[0], left), Math.max(clip[1], top), Math.min(clip[2], right), Math.min(clip[3], bottom)] : [left, top, right, bottom];
      }
      if (clip && clip[0] <= 0 && clip[1] <= 0 && clip[2] >= innerWidth && clip[3] >= innerHeight) clip = null;
      part.alpha = Math.min(1, alpha);
      part.clip = clip;
      part.place = place;
      any = true;
      // What this frame's picture of the parts hangs on, folded into one number: a frame in
      // which neither the game nor any part's place has changed is the same picture again.
      for (const value of [place.x0, place.y0, place.a, place.b, place.c, place.d, place.e, place.f, part.alpha, clip ? clip[0] + clip[1] * 3 + clip[2] * 5 + clip[3] * 7 : 0]) mark = (Math.imul(mark, 31) + Math.round(value * 64)) | 0;
    }
    if (unfit) {
      for (const part of unfit) { parts.refused.set(part.root, now + 5000); dropPart(session, part, false); }
      markDirty(session);
      session.dom.next = 0;
    }
    parts.mark = mark;
    return any;
  };
  const releaseParts = (session) => {
    const parts = session.parts;
    for (const part of parts.list.slice()) dropPart(session, part, false);
    parts.wish.clear();
    parts.hot.clear();
    parts.looks.clear();
    parts.arrivals = [];
  };
  // A pointer over a part, a press or a focus inside one: :hover, :active and :focus change
  // what is drawn with no change to the page for the watch to see. So does scrolling a box
  // inside one (a message log, a long menu), which changes no attribute either (Greptile on
  // #2533): a scroll does not bubble, and is heard on its way down.
  const partPointed = (event) => {
    const session = recording;
    if (!session || session.stopped || !session.parts || !session.parts.list.length) return;
    const now = performance.now();
    for (const node of [event.target, event.relatedTarget]) {
      if (!node || !node.nodeType) continue;
      const part = partOf(session, node);
      if (part) markPart(part, now);
    }
  };
  const POINTED = ['pointerover', 'pointerout', 'pointerdown', 'pointerup', 'focusin', 'focusout', 'scroll'];
  // Long frames, as the browser reports them, kept a minute for the check after each redraw,
  // with how much of each the game does not account for. A long-animation-frame entry names the
  // scripts that ran in it and when the browser began rendering; the game's scripts (anything
  // but an idle callback, which is where this decodes and paints) and the rendering of the
  // game's own page are the game's, and what is left of the frame is what a redraw can have
  // cost. A frame counts against a redraw only where that is most of it and at least
  // STALL_MS. Otherwise a game busy in its own code or its own layout, loading say, would
  // have its HTML refreshed in the recording once a minute. A longtask entry names nothing, so
  // all of it counts.
  //
  // And a frame no task held is nobody's. A long-animation-frame entry runs from its first task
  // to the end of its rendering, waits included, and its blockingDuration is what of its tasks
  // ran past 50 ms. Where that is none, the frame was long waiting (for the GPU, for the
  // compositor, for a core on a busy machine), and no step of a redraw, each one task, made it
  // long. Counted, a game whose frames are long only for waiting on its GPU had every redraw
  // put off and its HTML out of the clip after the third: on a loaded 4-core runner with
  // software GL, frames of about 100 ms held nothing, and a typed line was drawn once in 13 s
  // (3 Dec 2026). A step slower than domStepMaxMs is still timed by the step itself.
  const STALL_MS = 40;
  const longFrames = [];
  let longFramesWatched = false;
  const watchLongFrames = () => {
    if (longFramesWatched) return;
    longFramesWatched = true;
    try {
      const types = PerformanceObserver.supportedEntryTypes || [];
      const type = types.includes('long-animation-frame') ? 'long-animation-frame' : types.includes('longtask') ? 'longtask' : '';
      if (!type) return;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.blockingDuration === 0) continue;
          const end = entry.startTime + entry.duration;
          // Rendering runs from renderStart to the end and holds the frame's animation-frame
          // callbacks, which scripts lists too: those are counted once, as rendering.
          const rendering = entry.renderStart > 0 ? Math.max(0, end - entry.renderStart) : 0;
          const theirs = (entry.scripts || []).reduce((sum, script) => sum
            + (script.invoker === 'IdleRequestCallback' || (entry.renderStart > 0 && script.startTime >= entry.renderStart) ? 0 : script.duration), 0);
          const left = entry.duration - theirs - rendering;
          if (left >= STALL_MS && left >= entry.duration / 2) longFrames.push([entry.startTime, end]);
        }
        const kept = performance.now() - 60000;
        while (longFrames.length && longFrames[0][1] < kept) longFrames.shift();
      }).observe({ type: type });
    } catch { /* No way to tell here; every step is still sliced, and a slow paint is timed. */ }
  };
  // Windows are [from, to, slow]: slow when the step timed itself past domStepMaxMs on this thread
  // (a paint), which counts whatever the browser reports.
  const stalledDuring = (windows) => windows.some(([from, to, slow]) => slow || longFrames.some(([start, end]) => start < to && end > from));
  // The layers the changes since the last drawing paint in, or null for the whole page:
  // no drawing held yet, a scene it was not cut for, a change nobody counted, a subtree
  // too big to walk for its layers, every layer touched anyway, or ten seconds since a
  // whole drawing (one now and then mends whatever a part one's reckoning missed, a
  // sibling moved by the change's layout among it).
  const affectedLayers = (session, scene) => {
    const dom = session.dom;
    if (!dom.images.length || dom.changedAll || dom.sceneId !== session.sceneId || dom.partsVersion !== session.parts.version || performance.now() - dom.lastFull > 10000 || !dom.changed.size) return null;
    const layers = layersFor(scene);
    const set = new Set();
    // The layer a node painted in when the held drawing was cut, as well as the one it
    // paints in now: a panel moved across a canvas (a z-index change) must be redrawn out
    // of the layer holding its old picture as well as into its new one, or it stands in
    // both (Greptile). The held copy carries the old layer on every copied element.
    const was = (node) => {
      const held = dom.cloneMap ? dom.cloneMap.get(node) : null;
      const at = held && held.getAttribute ? held.getAttribute('data-l') : null;
      if (at && at !== 'h') set.add(Number(at));
    };
    for (const node of dom.changed) {
      set.add(layers.of(node));
      was(node);
      const el = node.nodeType === 1 ? node : node.parentElement;
      if (!el) continue;
      set.add(layers.of(el));
      was(el);
      if (el.parentElement) { set.add(layers.of(el.parentElement)); was(el.parentElement); }
      const below = el.querySelectorAll ? el.querySelectorAll('*') : [];
      if (below.length > 256) return null;
      for (const down of below) { set.add(layers.of(down)); was(down); }
    }
    return set.size && set.size < scene.length + 1 ? set : null;
  };
  // A change to words alone, written into the held copy where the copy has the node: a text
  // node changed, or an element whose children are only words had them replaced (a line
  // typed a character at a time, either way it is written). Anything else, a node the copy
  // has not got, children that are not only words on either side, or no held copy, and the
  // page is walked as usual. What comes back is [copy node, words, isElement] to write in.
  const textPatches = (session, only) => {
    const dom = session.dom;
    if (!dom.cloneMap || !dom.cloneRoot || !dom.changed.size) return null;
    // An attribute change (a style, a class, a picture's address) is not words: writing
    // words into the held copy would leave that change behind in any layer decoded from
    // it now, frozen until a whole drawing (Greptile). One in a layer not being decoded
    // is no worse off than it was waiting for the next drawing anyway.
    if (dom.changedAttr.size) {
      const layers = layersFor(cutsOf(session));
      for (const node of dom.changedAttr) {
        if (only.has(layers.of(node))) return null;
        const held = dom.cloneMap.get(node);
        const was = held && held.getAttribute ? held.getAttribute('data-l') : null;
        if (was && was !== 'h' && only.has(Number(was))) return null;
      }
    }
    // A box that painted nothing when the copy was cut (an empty subtitle line) is marked
    // as painting in no layer, and a subtree out of the flow is left out of the layers its
    // mark does not cover: words patched into either would never reach a layer's markup.
    // Those walk again, and are marked for what they now paint (Greptile).
    const heldPaints = (copyEl) => {
      if (!copyEl || !copyEl.getAttribute) return false;
      const at = copyEl.getAttribute('data-l');
      if (!at || at === 'h') return false;
      const bit = Number(at) > 30 ? -1 : 1 << Number(at);
      for (let up = copyEl; up; up = up.parentElement) {
        if (dom.cloneMarks && dom.cloneMarks.loose.has(up) && !((dom.cloneMarks.paintsIn.get(up) || 0) & bit)) return false;
      }
      return true;
    };
    const patches = [];
    for (const node of dom.changed) {
      if (node.nodeType === 3) {
        const copyNode = dom.cloneMap.get(node);
        if (!copyNode || !heldPaints(node.parentElement ? dom.cloneMap.get(node.parentElement) : null)) return null;
        patches.push([copyNode, node.nodeValue, false, node.parentElement]);
        continue;
      }
      if (node.nodeType !== 1 || !node.isConnected) return null;
      const copyEl = dom.cloneMap.get(node);
      if (!copyEl) return null;
      if (![...node.childNodes].every((kid) => kid.nodeType === 3)) return null;
      if (![...copyEl.childNodes].every((kid) => kid.nodeType === 3)) return null;
      if (!heldPaints(copyEl)) return null;
      patches.push([copyEl, node.textContent, true, node]);
    }
    return patches.length ? patches : null;
  };
  const refreshDom = (session) => {
    const dom = session.dom;
    const now = performance.now();
    // A scene the held drawing was not cut for gets one drawing at once, ahead of the
    // spacing the last drawing's cost imposed: every frame until then is interleaved by
    // guess (copyFrame). One, not a run of them: a drawing that fails leaves the scene
    // uncut-for, and retrying it in a loop on a busy page would spend the game's thread
    // until the stall count gave the HTML up altogether (Greptile). After that one, the
    // usual waits apply until the scene changes again.
    const uncut = dom.sceneId !== session.sceneId && dom.triedSceneId !== session.sceneId;
    // WORDS BETWEEN DRAWINGS (4 Dec 2026). A drawing is spaced by domCostFactor times what it cost,
    // and on a loaded machine a whole drawing of a busy page costs most of a second of slices: the
    // next was then up to twenty seconds off, and a line being typed under it stood still for all
    // of them (the typed-line test failed 5 of 8 runs on an M4 Max under a recording's own load,
    // and about one gate in five on Jog). Words alone
    // written into the held copy cost a layer's decode, tens of milliseconds, so they are spaced
    // by what the last of them cost (dom.nextWords), not by the whole drawing's spacing; anything
    // else that changed waits for dom.next as before. A words turn that finds more than words to
    // draw gives the turn back untouched.
    // What has gone from the page or come back to it since the held drawing (AN ELEMENT HIDDEN IS A
    // DEPARTURE): its layers decoded again from the held copy, spaced as words are, ahead of words
    // and of a drawing that is due, since walking a large page to the same end takes a second. Not
    // where the copy was cut for other canvases, another size of view, or before parts it holds
    // were lifted, nor where a drawing around new parts is owed.
    const hurry = dom.mustGo.size > 0 && !dom.stalls && now - dom.leftHurriedAt >= LEFT_HURRY_MS;
    const leaveTurn = !uncut && (now >= dom.nextWords || hurry) && dom.leaving.size > 0 && heldFits(session);
    const wordsTurn = !leaveTurn && !uncut && now < dom.next && now >= dom.nextWords && !dom.changedAll && !dom.changedAttr.size && dom.changed.size > 0
      && dom.images.length > 0 && now - dom.lastFull <= 10000 && dom.sceneId === session.sceneId && dom.partsVersion === session.parts.version;
    // AROUND THE PARTS, AT ONCE (9 Dec 2026). A drawing that lifted parts is drawn once more,
    // around them, and until that lands no words are written (the held copy was cut before the
    // parts were). Spaced like any other, by domCostFactor times what the lifting drawing cost,
    // it was eight to fourteen seconds off on a page of 600 elements, and a line being typed
    // stood still for all of them: whether a 13 s clip saw it move turned on the machine's
    // speed (#3171). So that one drawing goes ahead of the spacing, as an uncut scene's does,
    // and once: one that lifts parts itself is followed at the usual spacing.
    const around = dom.aroundParts;
    if (dom.busy || dom.broken || session.stopped || (now < dom.next && !uncut && !around && !wordsTurn && !leaveTurn)) return;
    if (uncut) dom.triedSceneId = session.sceneId;
    if (leaveTurn && now < dom.nextWords) dom.leftHurriedAt = now;
    dom.aroundParts = false;
    // The last redraw's decoding and painting, against the long frames reported since: by now
    // (domMinIntervalMs at least) the browser has delivered any that overlapped them. A clean
    // redraw starts the doubling again from domBackoffMs.
    if (dom.windows.length) {
      const stalled = stalledDuring(dom.windows);
      dom.windows = [];
      if (!stalled) dom.stalls = 0;
      else {
        dom.stalls++;
        // A page whose drawing has cost the game a frame domStallsMax times running is not drawn
        // again while this recording lasts: its HTML is left out of the clip, and the game keeps
        // every frame. Once a minute was still a hitch a minute.
        if (dom.stalls >= rec.domStallsMax) { dom.broken = true; releaseDom(dom); return; }
        dom.next = now + Math.min(rec.domStallMaxMs, rec.domBackoffMs * Math.pow(2, dom.stalls - 1));
        dom.nextWords = dom.next;
        // Nothing is decoded until then, so what has gone over half the view goes out of the clip now.
        if (dom.mustGo.size) dropLayers(dom, [...dom.mustGo.keys()]);
        return;
      }
    }
    if (!leaveTurn && !dom.dirty && now - dom.last < rec.domRefreshMs) return;
    dom.busy = true;
    // A departure's turn draws that and nothing else: whatever else changed is still owed.
    if (!leaveTurn) dom.dirty = false;
    const run = async () => {
      if (session.stopped) { dom.busy = false; return; }
      const startedAt = performance.now();
      // Watching again from here: it stopped at the first change, so a page that changes every
      // frame costs one mutation record per walk rather than one per change.
      watchPage(session);
      watchLongFrames();
      const windows = [];
      const job = { deadline: performance.now() + rec.domDeadlineMs * (dom.patience || 1), sliceMs: rec.domSliceMs, sliceIdleMs: rec.domSliceIdleMs, spent: 0,
        bytes: 0, slowest: 0, lightOnly: dom.lightOnly, cache: dom.cache, files: dom.files, pictures: dom.pictures, sizes: dom.sizes, refused: dom.refused, scale: session.scale, windows: windows,
        stop: new AbortController(), active: 0, queue: [], fetching: session.fetchStop.signal };
      // A page past partsElements elements is drawn in parts from its first drawing on, and a
      // part asked for is lifted by a whole drawing, never by one that decodes some layers only:
      // the layers left standing would go on showing it (THE PAGE IN PARTS).
      const parts = session.parts;
      if (!parts.off && !dom.heavy && document.getElementsByTagName('*').length > rec.partsElements) { dom.heavy = true; dom.changedAll = true; }
      if (parts.wish.size) dom.changedAll = true;
      const scene = cutsOf(session);
      const sceneId = session.sceneId;
      const partsVersion = parts.version;
      // A view that moved or changed its zoom since the held drawing was cut redraws the
      // whole page: its layers were rasterized for another part of the layout.
      const viewNow = viewRect();
      const viewKey = viewNow.zoomed ? viewNow.left + ',' + viewNow.top + ',' + viewNow.width + 'x' + viewNow.height : '';
      if (viewKey !== (dom.viewKey || '')) dom.changedAll = true;
      // The held layers were rasterized for another view: the drawing that is owed walks it anew.
      if (leaveTurn && viewKey !== (dom.viewKey || '')) { dropLayers(dom, [...dom.mustGo.keys()]); dom.leaving.clear(); dom.dirty = true; dom.busy = false; return; }
      const only = leaveTurn ? new Set(dom.leaving.keys()) : affectedLayers(session, scene);
      job.onlyLayers = only;
      // Words alone changed: write them into the held copy and decode only their layers,
      // without walking the page. A typed line then costs a markup pass and one layer.
      const patches = leaveTurn ? [] : only ? textPatches(session, only) : null;
      if (wordsTurn && !patches) { dom.busy = false; dom.dirty = true; return; }
      const nextBefore = dom.next;
      job.parts = parts.off ? null : parts;
      job.gen = parts.gen;
      if (!only && !parts.off) {
        job.gen = ++parts.gen;
        job.unseen = [];
        job.lift = { all: dom.heavy, roots: new Set(parts.wish), session: session, big: new Map() };
        parts.wish.clear();
      }
      const viewSize = innerWidth + 'x' + innerHeight;
      if (patches) {
        for (const [copyNode, words, isElement, realEl] of patches) {
          if (isElement) copyNode.textContent = words;
          else copyNode.nodeValue = words;
          // The copy's boxes are the sizes they were walked at: a line that grows (or
          // clears) must give its own box, and its ancestors', their sizes now, or the
          // raster lays the new words out in the old box.
          for (let up = realEl; up && up.nodeType === 1; up = up.parentElement) {
            const held = dom.cloneMap.get(up);
            if (!held || !held.style) continue;
            const now = getComputedStyle(up);
            held.style.width = now.width;
            held.style.height = now.height;
          }
        }
        job.cachedClone = { root: dom.cloneRoot, marks: dom.cloneMarks, shown: dom.cloneShown, used: dom.cloneUsed };
      }
      if (!leaveTurn) {
        dom.changed.clear();
        dom.changedAttr.clear();
        dom.changedAll = false;
      }
      const view = viewRect();
      if (view.zoomed) job.crop = { x: view.left, y: view.top, layoutW: innerWidth, layoutH: innerHeight };
      const width = Math.max(1, Math.round((view.width || 1) * session.scale));
      const height = Math.max(1, Math.round((view.height || 1) * session.scale));
      let images = [];
      try {
        const pictures = await withBudget(drawPage(patches ? new Map() : await stillsFor(session), view.width, view.height, job, layersFor(scene)), job);
        // Painted once, here, so each frame copies pixels rather than laying out HTML again. Onto
        // a canvas of this document's: Chrome marks an ImageBitmap made from a drawn page as
        // foreign, and keeps a canvas it is drawn on readable (the screenshot relies on it).
        // Each layer in an idle task of its own, as each was decoded.
        for (let at = 0; at < pictures.length; at++) {
          const picture = pictures[at];
          // A layer this drawing did not decode again keeps the held picture of it.
          if (only && !only.has(at)) { images.push(dom.images[at] ?? null); continue; }
          if (!picture) { images.push(null); continue; }
          await idleSlice();
          if (session.stopped) break;
          if (stalledDuring(windows)) throw new Error(SLOW);
          const painted = performance.now();
          images.push(layerOf(picture, width, height));
          const paintedFor = performance.now() - painted;
          windows.push([painted, performance.now(), paintedFor > rec.domStepMaxMs]);
          job.spent += paintedFor;
          job.slowest = Math.max(job.slowest || 0, paintedFor);
          if (paintedFor > rec.domStepMaxMs) throw new Error(SLOW);
        }
        if (job.lift) for (const el of job.lift.roots) if (!parts.byRoot.has(el)) parts.refused.set(el, performance.now() + 5000);
        // The parts this drawing lifted out of a page already in the clip are drawn before it
        // is shown, so nothing blinks out between the two (fillParts).
        if (dom.images.length && !session.stopped && parts.list.some((part) => !part.gone && part.drawn === -Infinity && part.gen <= job.gen)) {
          parts.hold = false;
          await fillParts(session, job.gen);
          // One still without a picture (the parts were put off, pauseParts) would be nowhere
          // in the clip once this drawing is shown, which leaves it out: shown anyway, a HUD
          // split into parts lost all but its first for the whole backoff (Greptile on #2570).
          // The held drawing, which still has them, stands until they can be drawn.
          if (parts.list.some((part) => !part.gone && part.drawn === -Infinity && part.gen > dom.partsGen && part.gen <= job.gen)) throw new Error(UNFILLED);
        }
        // A drawing one of whose steps held the thread for a frame or more is spaced by what
        // that step cost, up to domBackoffMs: a page that costs a frame to draw costs the game
        // one now and then, not one every second (a thousand-element HUD decodes in about
        // 34 ms without a GPU). The flat domBackoffMs it was until 29 Nov 2026 put ten seconds
        // between drawings on any busy page, and a line being typed arrived in snapshots.
        dom.next = performance.now() + Math.max(rec.domMinIntervalMs, job.spent * rec.domCostFactor, job.slowest > rec.domStepSlowMs ? Math.min(rec.domBackoffMs, job.slowest * rec.domCostFactor) : 0);
      } catch (error) {
        // Over the walk's time, over budget, or refused: the last good drawing is KEPT, and
        // the failed one's layers are dropped. It was left out whole until 29 Nov 2026,
        // rather than a stale picture held over a page that has moved on, but on a busy game
        // (Mega Galaxy Garden's Chronicle) a drawing that ran slow every few seconds took
        // the whole HUD out of the clip each time and put it back at the next success: the
        // flicker a player reported. A picture a few seconds old is what the player nearly
        // always still sees; nothing at all never is. The files the walk was fetching were
        // cut off, and the caches forget an empty answer, so none of them is kept as missing.
        // A step that was slow is in windows, and the check at the next look applies the
        // wait, doubling it as it recurs.
        for (const layer of images) if (layer && !dom.images.includes(layer)) freeLayer(layer);
        images = null;
        // Too many layers: drawn again at once, with the smallest canvases in the page (A FEW LIVE
        // LAYERS). Too many elements only with shadow trees walked: drawn again at once from the
        // light DOM. Either is asked once, so a page that is still too much waits as before.
        dom.changedAll = true;
        dom.dirty = true;
        let again = false;
        // Too many layers with the parts among the cuts: cut around the canvases and videos
        // alone, which is what a page's layers were counted against before there were parts.
        if (job.crowdedBy === 'layers' && session.partCuts > 0 && scene.some((mark) => mark.part)) {
          session.partCuts--;
          again = true;
          if (session.partCuts === 0) for (const part of parts.list.slice()) if (part.veil) dropPart(session, part, false);
        }
        else if (job.crowdedBy === 'layers' && !session.crowded) { session.crowded = true; session.lastScan = -Infinity; again = true; }
        else if (job.crowdedBy === 'elements' && job.walkedShadow && !dom.lightOnly) { dom.lightOnly = true; again = true; }
        if (again) dom.dirty = true;
        // Out of time with little of it spent: the thread had no idle time to give (a game
        // holding every frame), which is no fault of the page's size. It is tried again in a
        // second with twice as long to finish in, where until 2 Dec 2026 it waited domBackoffMs
        // and failed the same way, and such a game's HTML never reached its clip at all.
        const starved = Boolean(error) && error.message === 'over budget' && job.spent < rec.domDeadlineMs / 8;
        if (starved) dom.patience = Math.min(8, (dom.patience || 1) * 2);
        dom.next = performance.now() + (again || (error && error.message === SLOW) ? 0 : starved ? 1000 : rec.domBackoffMs);
        // Held back for parts without pictures: tried again once they may be drawn.
        if (error && error.message === UNFILLED) dom.next = Math.max(performance.now() + rec.domMinIntervalMs, parts.pausedUntil);
      }
      // A words turn spaces the next words by its own cost and leaves the page's spacing as it was;
      // a drawing of the page lets words follow it at the least spacing, unless it failed.
      if (wordsTurn) { dom.nextWords = dom.next; dom.next = Math.max(nextBefore, dom.next); }
      // A departure's turn leaves the page's next drawing where it was, failed or not: elements
      // that come and go faster than that spacing would otherwise hold the page's drawing off for
      // as long as they kept doing it. Only a stall's back-off (above, at the next look) moves it.
      else if (leaveTurn) { dom.nextWords = dom.next; dom.next = nextBefore; }
      else dom.nextWords = images ? performance.now() + rec.domMinIntervalMs : dom.next;
      parts.hold = false;
      dom.windows = windows;
      dom.busy = false;
      dom.spent = job.spent;
      dom.failed = !images;
      if (session.stopped || dom.broken) return;
      // A failed drawing (above) leaves the held one standing, but for a departure's layers that
      // were to go out of the clip in the meantime and could not be decoded now either.
      if (!images && dom.mustGo.size) dropLayers(dom, [...dom.mustGo.keys()]);
      if (images) {
        // Layers put out of the clip for a departure (dropLayers) stay out of this one where it
        // took up their old pictures, and are let go.
        if (dom.dropped.size) {
          for (let at = 0; at < images.length; at++) if (images[at] && dom.dropped.has(images[at])) images[at] = null;
          for (const layer of dom.dropped) freeLayer(layer);
          dom.dropped.clear();
        }
        // What this drawing decoded settles what was asked before it began. Asked since, its copy may
        // have been written with the element still in it: the layer is still owed its turn, and one
        // that must be out of the clip meanwhile is (a copy walked since serves that turn as well as
        // the one it replaces). A layer it kept is still owed, as it was.
        for (const [at, when] of [...dom.leaving]) if ((!only || only.has(at)) && when < startedAt) dom.leaving.delete(at);
        for (const [at, when] of [...dom.mustGo]) {
          if (only && !only.has(at)) continue;
          if (when < startedAt) { dom.mustGo.delete(at); continue; }
          if (images[at]) { if (!dom.images.includes(images[at])) freeLayer(images[at]); images[at] = null; }
        }
        const kept = new Set(images);
        for (const layer of dom.images) if (layer && !kept.has(layer)) freeLayer(layer);
        dom.images = images;
        dom.sceneEls = scene.map((item) => item.el);
        dom.sceneId = sceneId;
        if (!only) dom.partsVersion = partsVersion;
        dom.any = images.some(Boolean);
        dom.viewKey = viewKey;
        dom.patience = 1;
        dom.partsGen = Math.max(dom.partsGen, job.gen);
        if (!only && !patches) dom.viewDrawn = viewSize;
        // The faces and scrollbar rules this drawing read are what each part carries from here on.
        if (job.sheetMade !== undefined && job.sheetMade !== dom.sheet) {
          dom.sheet = job.sheetMade;
          dom.faceList = job.faceList || [];
          dom.scrollRules = job.scrollsMade || '';
          const at = performance.now();
          for (const part of parts.list) markPart(part, at);
        }
        // Parts this drawing lifted were not among what it was cut around: it is drawn once
        // more, around them, so what the page paints over a part is over it in the clip.
        if (job.lifted) { dom.dirty = true; dom.changedAll = true; dom.aroundParts = !around; }
        if (job.unseen) dom.unseen = job.unseen;
        if (!only) dom.lastFull = performance.now();
        if (job.madeClone) {
          dom.cloneRoot = job.madeClone.root; dom.cloneMap = job.madeClone.map; dom.cloneMarks = job.madeClone.marks; dom.cloneShown = job.madeClone.shown; dom.cloneUsed = job.madeClone.used;
          // A copy walked before something went may have it still (AN ELEMENT HIDDEN IS A DEPARTURE).
          for (const [el, left] of [...dom.left]) {
            dom.left.delete(el);
            if (left.at >= startedAt && !stillShows(el)) leave(session, el, !el.isConnected);
          }
        }
      }
      dom.last = performance.now();
      if (parts.hurryFor) { const el = parts.hurryFor; parts.hurryFor = null; soonForVeil(session, el); }
    };
    const idle = globalThis.requestIdleCallback;
    if (typeof idle === 'function') idle.call(globalThis, () => void run(), { timeout: 250 });
    else nativeSetTimeout.call(globalThis, () => void run(), 0);
  };
  // Any change to the page but the probe drawPage adds for itself, or a canvas or video
  // resizing (drawn fresh each frame anyway), is a reason to draw the HTML again. A change
  // the watch did not see (the scene itself changed, the stage resized, an animation runs)
  // is every layer's reason, through markDirty.
  const markDirty = (session) => {
    session.dom.dirty = true;
    session.dom.changedAll = true;
    // The watch stays on while any part of the page is drawn on its own: a change inside one is
    // only ever seen there.
    if (session.watch && !session.parts.list.length) { session.watch.disconnect(); session.watch = null; }
  };
  const watchPage = (session) => {
    if (session.watch || session.stopped || typeof MutationObserver !== 'function') return;
    try {
      const watch = new MutationObserver((records) => {
        if (session.watch !== watch) return;
        // What changed is kept, not just that something did: a change in one place (a line
        // being typed, a counter) redraws only the layers it paints in (affectedLayers),
        // where a whole drawing each time spaces itself seconds apart by its cost and the
        // words arrive in snapshots. The watch stays on between drawings for that; a flood
        // of changes gives up counting and draws the whole page, as before.
        const now = performance.now();
        session.dom.batchAdded = records.some((record) => record.type === 'childList' && [...record.addedNodes].some((node) => node.nodeType === 1 && !probeHosts.has(node)));
        for (const record of records) {
          const target = record.target;
          if (record.type === 'attributes' && (target instanceof HTMLCanvasElement || target instanceof HTMLVideoElement)) continue;
          if (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every((node) => probeHosts.has(node))) continue;
          // A change inside a part of the page drawn on its own is that part's (THE PAGE IN PARTS).
          if (routePart(session, record, now)) continue;
          baseChanged(session, record, now);
        }
      });
      const what = { subtree: true, childList: true, attributes: true, characterData: true };
      watch.observe(document, what);
      // A change inside a shadow root is not seen from the document, so each root is watched
      // too, and one attached while the watch runs is a change in itself.
      for (const root of liveRoots()) watch.observe(root, what);
      // Watched from here on as the others are: the watch stays on while the page has parts
      // (markDirty), so nothing else would ever look inside it.
      shadowAttached = (shadow) => { if (session.watch !== watch) return; try { if (shadow) watch.observe(shadow, what); } catch { /* Not a root. */ } markDirty(session); };
      session.watch = watch;
    } catch { session.watch = null; }
  };
  const rescan = (session, now) => {
    const found = sceneOf(session);
    const media = found.map((item) => item.el);
    const sameMedia = media.length === session.media.length && media.every((el, at) => el === session.media[at]);
    // Baking starts only once a drawing of this set of canvases has run out of layers, so a
    // game of stacked canvases with its HTML on top keeps every canvas live; and the baked set
    // holds while the canvases on screen are the same ones, so two of a size never trade places.
    if (!sameMedia) session.crowded = false;
    // Once the page's drawing has been given up as too slow, a baked canvas's only picture
    // went with it: every canvas is live again, or the small ones vanish from the clip.
    if (session.dom.broken) session.crowded = false;
    let fitted;
    if (session.dom.broken) fitted = { live: found, baked: [] };
    else if (!session.crowded && !found.some((item) => item.turned)) fitted = { live: found, baked: [] };
    else if (sameMedia && session.baked.length) {
      const keep = new Set(session.baked.map((item) => item.el));
      for (const item of found) if (item.turned) keep.add(item.el);
      fitted = { live: found.filter((item) => !keep.has(item.el)), baked: found.filter((item) => keep.has(item.el)) };
    } else fitted = fitLayers(found);
    session.media = media;
    const { live: scene, baked } = fitted;
    const before = session.scene;
    const bakedBefore = session.baked;
    if (scene.length !== before.length || scene.some((item, at) => item.el !== before[at].el || item.tier !== before[at].tier)
      || baked.length !== bakedBefore.length || baked.some((item, at) => item.el !== bakedBefore[at].el)) {
      markDirty(session);
      session.sceneId++;
    }
    if (innerWidth !== session.viewport[0] || innerHeight !== session.viewport[1]) {
      session.viewport = [innerWidth, innerHeight];
      markDirty(session);
    }
    if (!session.reshaping && session.edges && shapeChanged(session)) {
      if (!session.reshapeSince) session.reshapeSince = now;
      else if (now - session.reshapeSince >= rec.reshapeMs) void reshape(session);
    } else if (!session.reshaping) {
      session.reshapeSince = 0;
    }
    session.scene = scene;
    session.baked = baked;
    session.ground = groundOf();
    session.lastScan = now;
    if (typeof document.getAnimations === 'function' && (!session.dom.dirty || session.parts.list.length || !session.parts.off)) {
      try {
        // A running animation is a reason to draw again: the part it runs in, unless it only moves
        // or fades that part's own root, which every picture reads anyway; else the element it
        // runs on is asked for as a part; else the page.
        let page = false;
        for (const animation of document.getAnimations()) {
          if (animation.playState !== 'running') continue;
          const target = animation.effect && animation.effect.target;
          if (!target || target instanceof HTMLCanvasElement || target instanceof HTMLVideoElement) continue;
          const part = partOf(session, target);
          if (part) { if (!(part.root === target && movesOnly(animation))) part.animUntil = now + rec.layerScanMs * 2; continue; }
          if (wishLift(session, target, now)) continue;
          page = true;
        }
        if (page && !session.dom.dirty) markDirty(session);
      } catch { /* No answer; the timed refresh still comes. */ }
    }
    refreshDom(session);
  };
  // THE CAPTURE RUNS AFTER THE GAME, EVERY FRAME. WebGL clears a canvas once its frame is
  // shown, so a copy taken before the game draws is the cleared buffer. Callbacks run in the
  // order they were asked for, and a game asks for its next frame at any time: inside its
  // last one, from a click, from a timer that paces it to 30 frames, from the SDK waking it.
  // So while a session runs, every requestAnimationFrame the page makes moves the pending
  // capture to the back of the queue, and the capture is always the frame's last callback.
  // Outside a session the replacement only passes the call through.
  // THE STAGE CHANGED SHAPE (23 Nov 2026). The picture's size is chosen from the stage's shape
  // when the session starts, and a stage that then went fullscreen, or a window that was
  // resized, used to be drawn inside the old shape with bars beside or above it: the first OG
  // Snipes clip recorded on the site went from 1920x852 content to 1584x852 inside bars. So once the
  // stage has held another shape for reshapeMs, the encoder is drained and set to the new size,
  // and its next picture is a keyframe carrying the new configuration. An MP4 track has one
  // size, so the page starts a new stretch there (store.ts) and no clip spans the change.
  // A smaller picture to keep up (lowerSize) comes through here too, with edges and a bitrate
  // of its own: they become the session's only once the encoder has taken them, and the page is
  // told then, before any picture of the new size can reach it. It answers whether it changed.
  // No picture is copied while the encoder drains, so the drain is given drainTimeoutMs: an
  // encoder whose flush never settles (seen as a clip with sound and one frozen picture) ends
  // the session as failed, and the page starts another, rather than recording nothing for good.
  // THE STAGE'S OWN STREAM, WHEN THE ENCODER FALLS BEHIND (2 Dec 2026). Every OG Snipes clip of
  // 1 and 2 Dec ended at 720p and 30 on an M4 Max, after 5 to 55 steps down for an encoder that
  // fell behind. Measured on that machine (Chrome 158, HEVC at 2560x1440, hardware): a picture
  // wrapped from a canvas goes through a conversion on the GPU before the encoder has it, one
  // at a time, each waiting its turn behind the game's own frames. Beside a scene that fills
  // the GPU about one picture in five came out, 24 of 117 in 4 s, at 1440p, 1080p and 720p
  // alike, so the steps down bought nothing. Three ways round it were measured there:
  // - a read of two pixels after each picture, which holds the game's thread until the GPU is
  //   done and lets the conversion through: 96 in 100 out, and a game with 8 to 12 ms of script
  //   a frame lost 22 to 29 in 100 of its frames, since its script then waits for the GPU;
  // - the encoder in a worker, with or without that read there: 6 to 24 in 100 out;
  // - the pictures taken from a capture stream of the recording's own canvas, which the
  //   browser converts as it captures: 99 in 100 out, and the game's rate unchanged.
  // So a recording whose hardware encoder is turning pictures away moves to the third before
  // it steps down at all (govern): the stage is composed into a canvas element in place of an
  // offscreen one, each picture due is asked of that canvas's stream (requestFrame), and what
  // the stream hands back is encoded as it arrives. A session whose encoder keeps up never
  // comes here, so nothing changes for a recording that works.
  // - A picture arrives a tenth to four tenths of a second after it was asked for, and some
  //   are never handed back. So a picture is timed by the stream's own stamp, set against the
  //   session's clock at the first one, and a save waits streamDrainMs for the last asked.
  // - The straight wrap of a lone canvas (copyFrame, fast) is not taken here: its picture
  //   would be the game's canvas and not the one the stream is of.
  // - A stream that hands back under streamShareMin of the pictures asked of it, streamDryLooks
  //   looks running (nothing at all, for a canvas a picture from another site was drawn into,
  //   which ends its stream), goes back to wrapping for good: a refused picture is found and
  //   left out there, and the recording steps down as it used to. So a stream that is itself
  //   the slow part never holds a recording at a few pictures a second with no step taken.
  // - A hardware encoder only, and only where the browser reads a track as frames
  //   (MediaStreamTrackProcessor: Chromium). Until 6 Dec 2026 only on a Mac too, where all of
  //   the above was measured (streamWhenBehind 1). It is 2 since, on any machine: the clips of
  //   2 to 6 Dec showed the same starved encoder on 16 accounts, 15 of them on Windows in a
  //   Chromium browser by the platform hint on their plays, where the stream was never offered;
  //   of the 12 clips whose session did take it, 10 kept their size and 9 took no step. What is not
  //   measured off a Mac is what the stream itself costs there. So the stage's composition is
  //   in the copy's timing as it always was, the handling of each picture handed back is
  //   timed and told with the clip (startStream), a stream is given back before a picture's
  //   size is when the copy costs too much (govern), and a stream that hands back too few is
  //   still given up on. 0 turns it off everywhere.
  const onMac = (() => {
    try {
      const told = navigator.userAgentData && navigator.userAgentData.platform;
      return told ? told === 'macOS' : String(navigator.platform || '').startsWith('Mac');
    } catch { return false; }
  })();
  const streamable = (session) => rec.streamWhenBehind > 0 && (onMac || rec.streamWhenBehind > 1) && session.hardware && !session.streamTried
    && typeof MediaStreamTrackProcessor === 'function' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
  const stopStream = (session) => {
    const stream = session.stream;
    if (!stream) return;
    session.stream = null;
    stream.done = true;
    try { stream.track.stop(); } catch { /* Stopped. */ }
    try { void stream.reader.cancel().catch(() => {}); } catch { /* Gone. */ }
  };
  const startStream = (session) => {
    stopStream(session);
    const media = session.canvas.captureStream(0);
    const track = media.getVideoTracks()[0];
    if (!track || typeof track.requestFrame !== 'function') { try { if (track) track.stop(); } catch { /* Stopped. */ } throw new Error('no stream'); }
    // Three pictures may wait to be read, not the one a processor keeps by default: a game
    // with its thread full for a frame reads late, and a picture replaced while it waited is lost.
    const reader = new MediaStreamTrackProcessor({ track: track, maxBufferSize: 3 }).readable.getReader();
    const stream = { track: track, reader: reader, done: false, base: null, firstAsk: -1, lastAsk: -1, lastStamp: -1, lastTaken: -Infinity };
    session.stream = stream;
    const take = (taken) => {
      if (taken.done || !taken.value) return;
      const got = taken.value;
      // A session stopping still takes what is on its way: the stop waits for it (streamSettled).
      if (stream.done || session.stream !== stream) { got.close(); return; }
      // Timed, and told with each save (drainRecord): taking a stream's picture is work on
      // the game's own thread, measured at next to nothing on a Mac and nowhere else. It is
      // not counted against the copy's budget until a clip's row has shown what it is.
      const began = performance.now();
      try { encodeStreamed(session, stream, got); } catch { /* The next picture tries again. */ }
      try { got.close(); } catch { /* Closed. */ }
      session.streamMs += performance.now() - began;
      reader.read().then(take, () => {});
    };
    reader.read().then(take, () => {});
  };
  const encodeStreamed = (session, stream, got) => {
    const encoder = session.encoder;
    if (!encoder || encoder.state !== 'configured' || session.reshaping) return;
    if (got.displayWidth !== session.size.width || got.displayHeight !== session.size.height) return;
    // The picture a stream gives by itself as it starts was never asked for.
    if (stream.firstAsk < 0) return;
    const now = (performance.now() - session.start) * 1000;
    // A stream's stamps are the moments its pictures were captured, counted from its first on
    // the clock this page's own runs on. The first is set where its picture was asked for and
    // the rest keep their spacing from it, so a picture that was a long time coming is still
    // timed where it was drawn. One the stream hands back out of order is not shown after a
    // newer one, and one that lands ahead of the session's clock sets the two together again.
    if (!(got.timestamp > stream.lastTaken)) return;
    stream.lastTaken = got.timestamp;
    if (stream.base === null) stream.base = stream.firstAsk - got.timestamp;
    let stamp = Math.round(got.timestamp + stream.base);
    if (stamp > now) { stream.base = stream.lastAsk - got.timestamp; stamp = Math.round(got.timestamp + stream.base); }
    // A STREAM'S PICTURES ARE NOT EVENLY APART. A wrapped picture is stamped at the game's own
    // frame, a display's step from the last; a stream's is stamped when the browser captured
    // it, and two can be captured a few thousandths of a second apart. The page writes a clip
    // with its pictures on a grid of fpsMax a second (writer.ts), where two that close land on
    // one instant. So one under half a step after the last is left out, as the same moment
    // twice, and one under a whole step after it is moved to the step.
    // Counted as handed back, and as how far the stream has come (streamSettled), before any is left out.
    session.streamed++;
    session.streamedLook++;
    stream.lastStamp = Math.max(stream.lastStamp, stamp);
    const tick = Math.round(1e6 / rec.fpsMax);
    if (session.lastStamp >= 0 && stamp - session.lastStamp < tick / 2) return;
    stamp = Math.max(0, stamp, session.lastStamp + tick);
    // Still turned away at a full encoder, and still counted, as a wrapped picture is.
    if (encoder.encodeQueueSize > Math.max(3, Math.ceil(session.fps * rec.queueMs / 1000))) { session.behindCount++; return; }
    const frame = new VideoFrame(got, { timestamp: stamp, duration: Math.round(1e6 / session.fps) });
    try {
      const key = session.lastKey < 0 || stamp - session.lastKey >= rec.keyframeSeconds * 1e6;
      encoder.encode(frame, { keyFrame: key });
      if (key) session.lastKey = stamp;
      session.lastStamp = stamp;
    } finally { frame.close(); }
  };
  // The canvas the stage is composed into: one a stream can be taken of while the session
  // streams, and an offscreen one otherwise. Every place that makes it comes through here, so
  // a new size or a replaced canvas takes its stream with it.
  const stageCanvas = (session, width, height) => {
    if (session.streaming) {
      try {
        const made = makeCanvas();
        made.width = width;
        made.height = height;
        // Nothing is drawn into it here. A stream asks for one picture by itself as it starts,
        // taken when its canvas is next drawn, so the first one it hands back is the stage's
        // next picture and not a blank or a stale one.
        session.canvas = made;
        session.context = made.getContext('2d', { alpha: false });
        startStream(session);
        return;
      } catch {
        // A browser that will not stream this canvas records as it did before.
        stopStream(session);
        session.streaming = false;
      }
    }
    session.canvas = new OffscreenCanvas(width, height);
    session.context = session.canvas.getContext('2d', { alpha: false });
  };
  const beginStreaming = (session, now) => {
    session.streamTried = true;
    session.streaming = true;
    session.streamDry = 0;
    session.streamedLook = 0;
    session.askedLook = 0;
    stageCanvas(session, session.size.width, session.size.height);
    if (!session.streaming) return false;
    session.settleUntil = now + rec.settleMs;
    // The page is told, as it is of a step ('stream'): an encoder given pictures of another
    // kind may start its stream afresh, which the page keeps as a new stretch, and the few
    // seconds before it were recorded while the encoder fell behind.
    tellStep(session, 'stream');
    return true;
  };
  const endStreaming = (session) => {
    stopStream(session);
    session.streaming = false;
    stageCanvas(session, session.size.width, session.size.height);
    session.lastScan = -Infinity;
  };
  // The last picture asked of the stream, in or given up on, before an encoder is drained.
  const streamSettled = (session) => {
    const stream = session.stream;
    if (!stream || stream.lastAsk < 0) return Promise.resolve();
    const until = performance.now() + rec.streamDrainMs;
    // The last picture asked as the drain began, not whatever the game goes on to ask for
    // meanwhile, or a save would always wait its whole time.
    const target = stream.lastAsk - Math.max(1e6 / session.fps, 5e4);
    return new Promise((resolve) => {
      const look = () => {
        if (session.stream !== stream || stream.lastStamp >= target || performance.now() >= until) { resolve(); return; }
        nativeSetTimeout.call(globalThis, look, 20);
      };
      look();
    });
  };
  const reshape = async (session, edges = session.edges, bitrate = session.config.bitrate, why = null, fps = 0) => {
    session.reshaping = true;
    try {
      let plain = session.plain === true;
      let size = outputSize(edges[0], edges[1], plain);
      if (size.width === session.size.width && size.height === session.size.height) return false;
      let config = Object.assign({}, session.config, { width: size.width, height: size.height, bitrate: bitrate });
      let answer = await VideoEncoder.isConfigSupported(config).catch(() => null);
      if ((!answer || !answer.supported) && !plain && !session.stopped) {
        // A wide stage's fuller picture the encoder will not take: the plain one, from here on
        // (A WIDE STAGE HOLDS ITS STEP'S PIXELS).
        plain = true;
        size = outputSize(edges[0], edges[1], true);
        if (size.width === session.size.width && size.height === session.size.height) { session.plain = true; return false; }
        config = Object.assign({}, session.config, { width: size.width, height: size.height, bitrate: bitrate });
        answer = await VideoEncoder.isConfigSupported(config).catch(() => null);
      }
      if (!answer || !answer.supported || session.stopped) return false;
      // The pictures of the old size still on their way from a stream are let go with it.
      stopStream(session);
      const drained = await Promise.race([session.encoder.flush().then(() => true), new Promise((resolve) => nativeSetTimeout.call(globalThis, () => resolve(false), rec.drainTimeoutMs))]);
      if (!drained && !session.stopped) { session.dead = true; encoderFailed(session.config, session.encoded === true); void stopRecord(session, 'failed'); return false; }
      if (session.stopped || session.encoder.state !== 'configured') return false;
      session.encoder.configure(config);
      session.edges = edges;
      session.config = config;
      session.size = size;
      session.plain = plain;
      session.settleUntil = performance.now() + rec.settleMs;
      // A rate that goes with the new picture (A DESKTOP KEEPS ITS 1080p) is taken only now that
      // the encoder has it, so a picture refused leaves the rate the session had.
      if (fps > 0) session.fps = fps;
      if (why) tellStep(session, why);
      stageCanvas(session, size.width, size.height);
      session.lastKey = -1;
      markDirty(session);
      // The scale the page is drawn at is the new picture's from here, as copyFrame will
      // work it out: no frame is copied while this runs, and the drawing waited for below
      // would otherwise be made at the old one.
      { const view = viewRect(); session.scale = Math.min(size.width / (view.width || size.width), size.height / (view.height || size.height)); }
      // The first picture of the new shape waits for the page to be drawn at it, up to
      // reshapeDomMs: no picture is taken while this runs, and the one held was drawn for the
      // old shape. Asked for here, ahead of the spacing the last drawing's cost imposed.
      if (why === null && !session.dom.broken && session.dom.images.length) {
        const asked = performance.now();
        const want = innerWidth + 'x' + innerHeight;
        while (!session.stopped && performance.now() - asked < rec.reshapeDomMs && !(session.dom.viewDrawn === want && session.dom.last > asked)) {
          // A drawing in flight when the shape changed lands for the old one and spaces the
          // next by its cost: the one for the new shape is asked for as soon as it has.
          if (!session.dom.busy) { session.dom.next = 0; session.dom.dirty = true; session.dom.changedAll = true; }
          refreshDom(session);
          await new Promise((resolve) => nativeSetTimeout.call(globalThis, resolve, 30));
        }
      }
      return true;
    } catch { return false; /* It keeps the shape it has. */ }
    finally {
      session.reshaping = false;
      session.reshapeSince = 0;
      // A change that did not happen leaves a streaming session with the stream it had let go.
      if (session.streaming && !session.stream && !session.stopped && session.canvas) { try { startStream(session); } catch { endStreaming(session); } }
    }
  };
  const shapeChanged = (session) => {
    const size = outputSize(session.edges[0], session.edges[1], session.plain === true);
    // By its shape alone. A wide stage drawn larger at the same shape (a bigger window) keeps
    // the picture it has: a change of size starts a new stretch of the recording, and a few
    // more pixels are not worth a cut.
    return Math.abs((size.width / size.height) / (session.size.width / session.size.height) - 1) > 0.02;
  };
  const captureFrame = (session, now) => {
    if (session.stopped) return;
    queueCapture((time) => captureFrame(session, time));
    // Which canvases the game painted this frame, counted in every frame whether or not a
    // picture is due in it (THE LAST PICTURE OF A CANVAS), and timed with the copies.
    const counted = performance.now();
    if (frameSeen) frameGap = frameGap * 0.9 + Math.min(1000, Math.max(0, now - frameSeen)) * 0.1;
    // The display's own frame, for THE GAME'S FRAMES FIRST: the shortest gap between two frames
    // this look, and how many came within a tenth of it, so a single early frame decides nothing.
    // A game that falls behind still has frames at the display's rate between its slow ones.
    const gap = now - frameSeen;
    if (frameSeen && gap >= 4 && gap < 250 && !document.hidden) {
      if (!(session.lookGapMin > 0) || gap < session.lookGapMin * 0.9) { session.lookGapMin = gap; session.lookGapNear = 1; }
      else if (gap < session.lookGapMin * 1.1) session.lookGapNear++;
    }
    // The game's own frames, by the ones it asked the browser for (a display's every frame
    // comes through here whether the game drew in it or not), a stall of the page or a hidden
    // tab left out as govern leaves them, so a clip can say what the game drew beside what
    // the recording kept (drainRecord). A game that draws from a timer has none to count.
    if (gameDrewAt === now) {
      if (session.gameSeen > 0 && now - session.gameSeen < 2500 && !document.hidden) {
        session.frames++;
        session.frameMs += now - session.gameSeen;
        session.lookFrames++;
        session.lookFrameMs += now - session.gameSeen;
      }
      session.gameSeen = now;
    }
    frameSeen = now;
    notePaints(session, now);
    // Paced to the session's rate on any display: a frame is due every 1000 / fps ms, so a
    // 144 Hz screen records 60 a second rather than every second refresh, 48.
    const due = !session.reshaping && !(now < session.due - 2);
    capturing = true;
    try { keepPaintings(session, now, due); } finally { capturing = false; }
    session.costSum += performance.now() - counted;
    if (!due) return;
    const step = 1000 / session.fps;
    session.due = Math.max(session.due + step, now - step);
    const encoder = session.encoder;
    if (encoder.state !== 'configured') return;
    session.dueCount++;
    // A picture the encoder has no room for is dropped, never queued, so the game is never held
    // waiting for it; but every one is counted (govern, below). Room is queueMs of pictures at
    // the session's rate, and never under three: a hardware encoder takes each picture through
    // a conversion on the GPU, behind the game's own frame, and holds a few on their way while
    // keeping up with every one. Until 1 Dec 2026 a third waiting picture counted as behind.
    // A session on the stage's own stream asks for its picture whatever waits in the encoder:
    // the door is where the stream's picture arrives (encodeStreamed), a moment from now.
    if (!session.streaming && encoder.encodeQueueSize > Math.max(3, Math.ceil(session.fps * rec.queueMs / 1000))) { session.behindCount++; govern(session, now); return; }
    // The page is looked at again every layerScanMs before the copy, and outside its timing:
    // that costs the same a second whatever the picture rate, so counting it per picture would
    // push the rate down for nothing.
    if (now - session.lastScan > rec.layerScanMs) rescan(session, now);
    // The parts of the page drawn on their own are settled here, outside the copy's timing as
    // the scan is: what arrived is looked at, and the layout the game's frame left to be done
    // is done, as the browser was about to do it, so reading each part's box in the copy costs
    // the read and not the page's layout.
    if (session.parts.list.length || session.parts.arrivals.length || session.parts.hot.size || session.parts.looks.size) {
      try { settleParts(session, now); if (session.parts.list.length) void document.documentElement.offsetWidth; } catch { /* The next frame settles them. */ }
      refreshParts(session, now);
    }
    const began = performance.now();
    capturing = true;
    try { copyFrame(session, now, encoder); } finally {
      capturing = false;
      session.costSum += performance.now() - began;
      session.costCount++;
      govern(session, now);
    }
  };
  // SMOOTH, OR NOT AT ALL (27 Nov 2026). A recording either keeps up or comes down a step, and
  // it never comes down past fpsMin pictures a second. Two things make a machine fall behind,
  // and both are watched about once a second:
  // - THE COPY, which runs on the game's own thread and times itself. Measured headless with an
  //   NVIDIA card and no hardware encoder, drawing World at War Zombies' canvas took 2.9 ms and
  //   wrapping it for the encoder 2.4 ms, half a core at 60; on a Mac with Metal, 0.1 to 0.2 ms.
  //   Past captureBudgetMs a second, the game is paying for its clip.
  // - THE ENCODER, which runs off the game's thread and drops whatever arrives while it is still
  //   busy. A Karen Warfare clip from 26 Nov came out at 6 pictures a second for its whole five
  //   minutes, 1080p on what was most likely a software encoder, because nine pictures in ten
  //   arrived to a full encoder and nothing counted them. Past behindShareMax of the pictures due
  //   dropped that way, the clip is choppy.
  // Past either for lowerAfterLooks looks running, the recording steps down: 60 pictures a second
  // to 30, then the next smaller picture (1440p, 1080p, 720p) at 30, which is half to a quarter
  // of the pixels to copy and to encode. It goes back up a step where the copy made it come down
  // and the step up would cost under half the budget, and, where the encoder did, once it has
  // kept up for raiseAfterLooks looks running, so a few seconds of a map load do not keep a whole
  // play at 30. A software encoder, which takes cores of its own, starts at softwareFpsMax.
  // NO STEP FOR NOTHING (6 Dec 2026). The steps above were taken for the encoder whatever they
  // bought, and for a hardware encoder they bought nothing. Of the 98 clips saved from 2 to 6
  // Dec with their recorder's counts, 44 came from sessions stepped down for the encoder, every
  // one on a hardware encoder and 31 with no step for the copy at all. One player's 17 OG
  // Snipes clips of 6 Dec show what the steps did, on a copy of 0.3 to 0.9 ms: more than 1
  // picture in 20 turned away at 60 counted as behind, so the rate went to 30, where the two
  // clips at 1080p played at 28 and 29; then the picture went to 720p, and the last four
  // clips, at 720p and 30, played at 22 to 28, while clips that ended back at 60 played at up
  // to 52. The rate came back to 60 every half minute and was sent down again, up to 15 times
  // a session, so each clip's frame rate fell wherever its stretch did. The same was measured on an M4 Max on 2
  // Dec (THE STAGE'S OWN STREAM): a picture waits its turn on the GPU, and neither a smaller
  // picture nor half the rate lets more through. So, for an encoder behind with a cheap copy:
  // - the stage's own stream first, on any machine whose browser can read one, as before;
  // - the rate comes down only where the encoder is taking fewer pictures a second than the
  //   lower rate would ask of it (and the game is drawing more than that rate). At 50 kept of
  //   60 the recording stays at 60: 50 uneven pictures a second are a better clip than 30;
  // - the picture keeps its size. encoderSizeStep 1 brings the old step back;
  // - a rate that came back up and could not be held waits twice as long before the next try,
  //   up to raiseAfterLooksMax looks, so a session does not go between 60 and 30 all play long.
  // The copy's own steps, which are the game's time, are as they were.
  // AT THE BOTTOM (28 Nov 2026). With nothing smaller left, an encoder still behind keeps
  // recording: the encoder is not on the game's thread, and the clip is judged for a public page
  // by the bar (lib/recordings/quality.ts), not refused here. The copy, which is the game's
  // own time, used to stop a recording past stopAfterLooks looks at 720p30; since 30 Nov 2026
  // it is taken less often instead (a paused recording on a machine that could have kept a
  // degraded one is the worse failure): the rate steps below fpsMin, to shedFpsMin at the
  // least, until the copy is inside its budget again, and comes back when it has been calm for
  // raiseAfterLooks looks. Until 1 Dec 2026 the page's HTML also stopped being redrawn there,
  // which on a game drawn in HTML was a clip of its sound over one frozen picture.
  // And a game whose own frames came slowly (a match ending, a map loading, a heavy scene) is not
  // the recorder's to judge: until this date that stopped the recording too, and told an M4 Max
  // that it could not record OG Snipes, which it records at 60.
  const FPS_STEPS = [60, 30];
  const SIZE_STEPS = () => [[rec.hevcEdge, rec.hevcShortEdge], [rec.edge, rec.shortEdge], [rec.compactEdge, rec.compactShortEdge]];
  // A DESKTOP KEEPS ITS 1080p (14 Dec 2026). A copy that cost the game too much used to take a
  // recording down to 720p once the rate was at 30, and a 720p clip cannot be featured in a
  // game's gallery, which needs 1080p. A player on Windows with a hardware HEVC encoder made a
  // Lystoria clip that came out at 720p that way, tried to feature it, was told to record a new
  // clip at 1080p, and could find no setting for it, since there is none. What a recording
  // costs a game whose GPU is full grows with the pictures it takes a second, not with their
  // size (measured on 11 Dec 2026 under THE GAME'S FRAMES FIRST), so a smaller picture saves the
  // game little and costs the player the clip. On a desktop with a hardware encoder the copy now
  // takes the picture no smaller than hardwareFloorEdge on its long side (1440p to 1080p still
  // happens) and, once there, is taken less often instead, as at the bottom below, but never
  // under hardwareFloorFpsMin, the fewest a second a gallery video may play at. A copy still too
  // costly at that rate is no load or heavy moment, and is likely one that grows with the
  // picture (a game drawn in HTML): it takes the smaller picture after all, at fpsMin, where it
  // can still be public. A phone and a software encoder, which pay for every pixel, step down as
  // before, and a floor edge of 0 turns this off. An encoder behind takes no size at all unless
  // encoderSizeStep says so, and then as it did.
  const sizeFloorOf = (session, why, past) => why === 'cost' && !past && session.hardware && !session.compact ? rec.hardwareFloorEdge : 0;
  const smallerSize = (session, why, past) => SIZE_STEPS().find((edges) => edges[0] < session.edges[0] && edges[0] >= sizeFloorOf(session, why, past));
  const bitrateFor = (codec, edge) => edge >= rec.hevcEdge ? rec.hevcBitsPerSecond
    : edge >= rec.edge ? (codec.startsWith('hvc1') ? rec.hevcCompactBitsPerSecond : rec.bitsPerSecond) : rec.compactBitsPerSecond;
  // Every step is told to the page with why it was taken ('cost': the copy; 'encoder': pictures
  // dropped at a full encoder; 'game': the game drawing under the display's rate, THE GAME'S
  // FRAMES FIRST; 'calm': a step back up; 'stream': no step, the pictures now come from the
  // stage's own stream) and what a copy costs now, and the page
  // keeps the counts with each clip (session.ts, recordedWith), so a clip that came out small
  // or slow says which of the two made it so.
  const tellStep = (session, why) => tellRecord(session, { op: 'lowered', width: session.size.width, height: session.size.height, fps: session.fps,
    why: why, cost: Math.round((session.cost || 0) * 100) / 100 });
  // THE GAME'S FRAMES FIRST (11 Dec 2026). On a desktop RTX 4000 a 1080p WebGL game that filled
  // the GPU drew 42.8 frames a second alone, 40.1 with a recording at 60 and 36.9 on the stage's
  // stream at 37 pictures a second; with room on the card a recording cost it nothing, and the
  // recording's time on the game's thread was a tenth to a fifth of a millisecond a picture. So
  // in a game that uses the whole graphics card the cost is the GPU's copy of each picture, in
  // proportion to how many are taken, and nothing on the game's thread shows it. What does show
  // it is the game drawing fewer frames than the display shows. A clip gives up frames before
  // the game does, and gives up as little as it can, and only for what it can show it buys:
  // - a recording at its top rate whose game drew under gameBehindShare of the display's rate
  //   over its last gameJudgeLooks looks, and more frames than the lower rate would take, takes
  //   the lower rate, 30. One step, and never a smaller picture;
  // - it then looks gameJudgeLooks times at 30, and keeps the step only where the game drew more
  //   than before by gameGainMin and by gameNoiseFactor times the looks' own noise (a heavy scene or a game busy
  //   on its own thread swings by a few frames a look, and a step judged on that would hold for
  //   nothing). Otherwise the rate goes back up, and the next try waits twice as long;
  // - a step kept is tried again at the top rate after raiseAfterLooks looks, judged the same
  //   way the other way round: where the top rate costs the game frames again, back to 30 for
  //   twice as long, up to raiseAfterLooksMax; where it does not, it stays;
  // - the copy, an encoder behind and the shed below fpsMin decide first, and a rate they move
  //   ends this rule's step.
  // The display's rate is the shortest gap between frames over the last ten looks that had five
  // gaps near it, so a window moved to a slower screen is read at that screen's rate.
  const lookSpread = (list) => {
    const n = list.length;
    const mean = list.reduce((sum, x) => sum + x, 0) / n;
    let square = 0;
    for (const x of list) square += (x - mean) * (x - mean);
    return { n: n, mean: mean, v: n > 1 ? square / (n - 1) : 0 };
  };
  // Whether the game drew more in the looks of after than in those of before, past its noise.
  const gameGained = (before, after) => {
    const a = lookSpread(before);
    const b = lookSpread(after);
    return b.mean - a.mean > Math.max(rec.gameGainMin * a.mean, rec.gameNoiseFactor * Math.sqrt(a.v / a.n + b.v / b.n));
  };
  const gameFirst = (session, now, gameLook, steps, at) => {
    const looks = rec.gameJudgeLooks;
    // A rate another rule moved, or an encoder behind at the lower rate, is that rule's to bring back.
    if (session.gameBound && (session.encoderBound || session.fps !== (session.gameState === 'test' ? session.gameTop : session.gameLow))) session.gameBound = false;
    // A game that stops drawing on the browser's frames (a loop moved to a timer, a long load)
    // can no longer show what the step buys it: after gameJudgeLooks such looks running, the
    // step is given back rather than held on nothing.
    if (!(gameLook > 0)) {
      if (!session.gameBound) return false;
      session.gameBlind = (session.gameBlind || 0) + 1;
      if (session.gameBlind < rec.gameJudgeLooks) return true;
      session.gameBound = false;
      session.gameBlind = 0;
      if (session.fps !== session.gameTop) {
        session.calm = 0;
        session.fps = session.gameTop;
        tellStep(session, 'calm');
      }
      return true;
    }
    session.gameBlind = 0;
    if (session.gameBound) {
      session.gameLooks.push(gameLook);
      if (session.gameState === 'hold') {
        if (session.gameLooks.length > looks) session.gameLooks.shift();
        session.gameCalm++;
        if (session.gameCalm < session.gameWait || session.gameLooks.length < looks || !(session.cost * session.gameTop < rec.captureBudgetMs / 2)) return true;
        session.gameBefore = session.gameLooks;
        session.gameLooks = [];
        session.gameState = 'test';
        session.calm = 0;
        session.fps = session.gameTop;
        tellStep(session, 'calm');
        return true;
      }
      if (session.gameLooks.length < looks) return true;
      if (session.gameState === 'judge' && gameGained(session.gameBefore, session.gameLooks)) {
        session.gameState = 'hold';
        session.gameCalm = 0;
        return true;
      }
      if (session.gameState === 'judge') {
        session.gameBound = false;
        session.gameTryWait = Math.min((session.gameTryWait || rec.raiseAfterLooks) * 2, rec.raiseAfterLooksMax);
        session.gameNextAt = now + session.gameTryWait * 1000;
        session.calm = 0;
        session.fps = session.gameTop;
        tellStep(session, 'calm');
        return true;
      }
      // At the top rate again: back down only where it cost the game frames again.
      if (gameGained(session.gameLooks, session.gameBefore)) {
        session.gameWait = Math.min(session.gameWait * 2, rec.raiseAfterLooksMax);
        session.gameState = 'hold';
        session.gameCalm = 0;
        session.gameLooks = [];
        session.calm = 0;
        session.fps = session.gameLow;
        tellStep(session, 'game');
        return true;
      }
      session.gameBound = false;
      session.gameNextAt = now + rec.raiseAfterLooks * 1000;
      return true;
    }
    if (session.gameRecentFps !== session.fps) { session.gameRecent = []; session.gameRecentFps = session.fps; }
    session.gameRecent.push(gameLook);
    if (session.gameRecent.length > looks) session.gameRecent.shift();
    const refresh = session.vsyncMs > 0 ? 1000 / session.vsyncMs : 0;
    if (!(at >= 0 && at < steps.length - 1) || now < session.gameNextAt || !(refresh > 0) || session.gameRecent.length < looks) return false;
    const recent = lookSpread(session.gameRecent).mean;
    if (!(recent < refresh * rec.gameBehindShare && recent > steps[at + 1])) return false;
    session.gameBefore = session.gameRecent;
    session.gameRecent = [];
    session.gameLooks = [];
    session.gameState = 'judge';
    session.gameTop = steps[at];
    session.gameLow = steps[at + 1];
    session.gameWait = rec.raiseAfterLooks;
    session.gameBound = true;
    session.calm = 0;
    session.fps = session.gameLow;
    tellStep(session, 'game');
    return true;
  };
  const govern = (session, now) => {
    if (now - session.governed < 1000) return;
    const looked = now - session.governed;
    session.governed = now;
    const due = session.dueCount;
    const behind = session.behindCount;
    // Kept for the clip's row (drainRecord), hidden seconds and all.
    session.dueAll = (session.dueAll || 0) + due;
    session.behindAll = (session.behindAll || 0) + behind;
    // What the copies cost the game this second, as they ran, and the mean of one, so one slow
    // first copy decides nothing and a step up is priced at what a picture costs.
    const spent = session.costSum * 1000 / looked;
    if (session.costCount) session.cost = session.costSum / session.costCount;
    session.costSum = 0;
    session.costCount = 0;
    session.dueCount = 0;
    session.behindCount = 0;
    const made = session.outputs - session.outputsSeen;
    session.outputsSeen = session.outputs;
    // The game's own frames a second this look, and the display's rate as the shortest frame
    // seen in the last ten looks that had five frames near it (THE GAME'S FRAMES FIRST).
    const gameLook = session.lookFrames >= 5 && session.lookFrameMs > 0 ? session.lookFrames * 1000 / session.lookFrameMs : 0;
    if (session.lookGapNear >= 5 && session.lookGapMin > 0) {
      session.vsyncLooks.push(session.lookGapMin);
      if (session.vsyncLooks.length > 10) session.vsyncLooks.shift();
      session.vsyncMs = Math.min(...session.vsyncLooks);
    }
    session.lookFrames = 0;
    session.lookFrameMs = 0;
    session.lookGapMin = 0;
    session.lookGapNear = 0;
    // A hidden tab runs no frames, and a look that spans a stall of the whole page (a map
    // loading, a tab brought back) measures the stall: neither says anything about the recording.
    if (document.hidden || looked > 2500 || due < 1) { session.strained = 0; session.calm = 0; session.stuck = 0; session.laggingRun = 0; session.costlyRun = 0; return; }
    // AN ENCODER THAT HAS STOPPED (1 Dec 2026). Pictures waiting in it and none out of it for
    // stuckAfterLooks looks running is an encoder that will never give another: every picture
    // after it would be dropped at the door, and the clip would be its sound over one frozen
    // picture. The session ends as failed and the page starts another, on another encoder if
    // this one fails twice (encoderFailed).
    session.stuck = made === 0 && behind > 0 && session.encoder.encodeQueueSize > 0 ? session.stuck + 1 : 0;
    if (session.stuck >= rec.stuckAfterLooks) { session.dead = true; encoderFailed(session.config, session.encoded === true); void stopRecord(session, 'failed'); return; }
    // A stream handing back too few of the pictures asked of it, streamDryLooks looks running,
    // has ended or is itself the slow part (THE STAGE'S OWN STREAM): the session wraps its
    // pictures again from here on, and steps down as it used to if it must.
    // What reached the encoder's door this look: every picture that came due, or on a stream
    // the ones it handed back, read before that count starts over. A picture a stream never
    // handed back was not kept either.
    const handed = session.streaming ? Math.min(due, session.streamedLook) : due;
    if (session.streaming) {
      const dry = session.askedLook >= 10 ? session.streamedLook < session.askedLook * rec.streamShareMin : session.askedLook > 0 && session.streamedLook === 0;
      session.streamDry = dry ? session.streamDry + 1 : 0;
      session.askedLook = 0;
      session.streamedLook = 0;
      if (session.streamDry >= rec.streamDryLooks) { endStreaming(session); session.streamDry = 0; }
    }
    // The first seconds of a session, and the ones after its picture changes size, are the
    // encoder's first keyframe and the first drawing of the page: they are not judged.
    if (now < session.settleUntil) { session.strained = 0; session.calm = 0; session.laggingRun = 0; session.costlyRun = 0; return; }
    const costly = spent > rec.captureBudgetMs;
    const lagging = behind / due > rec.behindShareMax;
    // A second's worth of each: the pictures that came due, and those the encoder took.
    const asked = due * 1000 / looked;
    const kept = Math.max(0, handed - behind) * 1000 / looked;
    const steps = [session.fpsCeiling].concat(FPS_STEPS.filter((fps) => fps < session.fpsCeiling && fps >= rec.fpsMin));
    const at = steps.indexOf(session.fps);
    // Looks running, since the last step down, in which the copy cost the game more than its budget.
    session.costlyRun = costly ? (session.costlyRun || 0) + 1 : 0;
    // And those in which the encoder turned pictures away while the copy was cheap.
    session.laggingRun = lagging && !costly ? (session.laggingRun || 0) + 1 : 0;
    if (costly || lagging) {
      session.calm = 0;
      session.strained++;
      // Each cause on its own looks running. Until 6 Dec 2026 the two shared one count, which
      // was harmless while every strained look ended in a step; now that an encoder behind
      // may take none, one costly second among lagging ones would have taken the copy's step.
      const forCost = costly && session.costlyRun >= rec.lowerAfterLooks;
      const forEncoder = !costly && session.laggingRun >= rec.lowerAfterLooks;
      if (!forCost && !forEncoder) return;
      // A hardware encoder turning pictures away is given the stage's own stream before any
      // step down, once in a session (THE STAGE'S OWN STREAM).
      if (forEncoder && streamable(session) && beginStreaming(session, now)) { session.strained = 0; session.laggingRun = 0; return; }
      const why = forCost ? 'cost' : 'encoder';
      // A wide stage's fuller picture is the first thing a costly copy gives back, once: the
      // plain picture at the same step (A WIDE STAGE HOLDS ITS STEP'S PIXELS).
      if (forCost && !session.plain && !session.fillGiven && !session.reshaping) {
        const plain = outputSize(session.edges[0], session.edges[1], true);
        if (plain.width * plain.height < session.size.width * session.size.height) {
          session.fillGiven = true;
          session.plain = true;
          session.strained = 0;
          session.costlyRun = 0;
          void reshape(session, session.edges, session.config.bitrate, 'cost');
          return;
        }
      }
      if (at >= 0 && at < steps.length - 1) {
        // The rate comes down for the encoder only where that records more (NO STEP FOR NOTHING):
        // the encoder is taking fewer pictures a second than the next rate would ask of it, and
        // the game is drawing more than that rate, so the step would ask for fewer.
        if (forEncoder && !(kept < steps[at + 1] && asked > steps[at + 1])) { session.strained = 0; session.laggingRun = 0; return; }
        // A rate that had come back up for the encoder and could not be held waits twice as
        // long before it is tried again, up to raiseAfterLooksMax; one that held starts over.
        if (forEncoder) {
          session.encoderBound = true;
          const wait = session.rateWait || rec.raiseAfterLooks;
          session.rateWait = now - session.rateUpAt < wait * 1000 ? Math.min(wait * 2, rec.raiseAfterLooksMax) : rec.raiseAfterLooks;
        }
        session.strained = 0;
        session.costlyRun = 0;
        session.laggingRun = 0;
        session.fps = steps[at + 1];
        tellStep(session, why);
        return;
      }
      // At the lowest rate, an encoder behind is why the rate stays there until it keeps up.
      if (forEncoder) session.encoderBound = true;
      // A stream is given back before a picture's size is. The session's copy fitted its
      // budget when it moved to the stream, and what the stream's composition costs the game
      // was measured on a Mac only, so a copy still too costly at the lowest rate wraps its
      // pictures again first, and takes a smaller picture only if that was not it.
      if (forCost && session.streaming) {
        endStreaming(session);
        session.strained = 0;
        session.costlyRun = 0;
        session.settleUntil = now + rec.settleMs;
        return;
      }
      // The picture comes down a size for the copy. For the encoder it does not, unless
      // encoderSizeStep says so (NO STEP FOR NOTHING).
      if ((forCost || rec.encoderSizeStep > 0) && !session.floor && smallerSize(session, why)) { session.strained = 0; session.costlyRun = 0; session.laggingRun = 0; lowerSize(session, why); return; }
      if (!forCost) { session.strained = 0; session.laggingRun = 0; return; }
      // The bottom. A copy that still costs the game more than its budget is taken less often,
      // down to shedFpsMin pictures a second, and the recording goes on. Held at a desktop's
      // 1080p, no lower than hardwareFloorFpsMin, and past that the smaller picture at fpsMin.
      if (session.costlyRun >= rec.stopAfterLooks) {
        const held = !session.floor && !session.reshaping && !!smallerSize(session, 'cost', true) && !smallerSize(session, 'cost');
        if (held && session.fps <= rec.hardwareFloorFpsMin) {
          session.costlyRun = 0;
          session.strained = 0;
          lowerSize(session, 'cost', true, rec.fpsMin);
          return;
        }
        if (session.fps > rec.shedFpsMin) {
          session.costlyRun = 0;
          session.strained = 0;
          session.fps = Math.max(held ? rec.hardwareFloorFpsMin : rec.shedFpsMin, Math.floor(session.fps * 0.8));
          tellStep(session, 'cost');
        }
      }
      return;
    }
    session.strained = 0;
    session.calm++;
    if (gameFirst(session, now, gameLook, steps, at)) return;
    if (session.fps < rec.fpsMin) {
      // Back to fpsMin only where its copies fit the budget, priced as any step up is.
      if (session.calm >= rec.raiseAfterLooks && session.cost * rec.fpsMin < rec.captureBudgetMs) {
        session.calm = 0;
        session.fps = rec.fpsMin;
        tellStep(session, 'calm');
      }
      return;
    }
    if (at > 0) {
      if (session.encoderBound) {
        if (session.calm < (session.rateWait || rec.raiseAfterLooks)) return;
        session.encoderBound = false;
        session.rateUpAt = now;
      } else if (!(session.cost * steps[at - 1] < rec.captureBudgetMs / 2)) return;
      session.calm = 0;
      session.fps = steps[at - 1];
      tellStep(session, 'calm');
      return;
    }
    // A LARGER PICTURE AGAIN (1 Dec 2026). Until this date a picture made smaller stayed small
    // for the rest of the play: a few seconds of a map loading left an hour's replays at 720p.
    // At the session's full rate, calm for raiseSizeAfterLooks looks, and with the larger copy
    // priced under half the budget by its pixels, the picture goes back up one size. A change
    // of size starts a new stretch of the recording, so it is tried once: a picture that has
    // to come down again after going up stays where it lands (lowerSize). A picture that came
    // down for the encoder (encoderSizeStep) is not priced, since the copy never was the
    // reason: on 6 Dec 2026 a clip at 1280x360 whose copy cost 0.71 ms was priced at 43 ms a
    // second for 1080p and held small, on a machine whose copy at 1080p had cost 0.39 ms.
    if (at === 0 && !session.sizeSettled && !session.reshaping && session.calm >= rec.raiseSizeAfterLooks) {
      const larger = SIZE_STEPS().filter((edges) => edges[0] > session.edges[0] && edges[0] <= session.topEdges[0]).pop();
      if (!larger) return;
      const pixels = (edges) => { const size = outputSize(edges[0], edges[1], session.plain === true); return size.width * size.height; };
      if (session.sizeWhy !== 'encoder' && !(session.cost * (pixels(larger) / (session.size.width * session.size.height)) * session.fps < rec.captureBudgetMs / 2)) return;
      session.calm = 0;
      session.floor = false;
      session.raised = true;
      void reshape(session, larger, bitrateFor(session.config.codec, larger[0]), 'calm').then((changed) => { if (changed) session.sizeWhy = null; else session.sizeSettled = true; });
    }
  };
  // The next smaller picture, at the rate the session has now, through the same drain and
  // reconfigure as a change of the stage's shape (reshape); the page starts a new clip there. A
  // smaller picture the encoder will not take makes the one it has the bottom (AT THE BOTTOM).
  const lowerSize = (session, why, past, fps = 0) => {
    if (session.reshaping) return;
    const next = smallerSize(session, why, past);
    if (!next) { session.floor = true; return; }
    if (session.raised) session.sizeSettled = true;
    void reshape(session, next, bitrateFor(session.config.codec, next[0]), why, fps).then((changed) => {
      if (changed) session.sizeWhy = why;
      else if (!session.stopped) session.floor = true;
    });
  };
  // Where a canvas or video the held drawing was not cut around goes among its layers
  // (copyFrame): over the layer each box it sits in painted in, where that box has a ground of
  // its own, a colour or a picture, which would cover it. What an element paints is under
  // everything inside it, and the held copy says which layer each element was in. A border, a
  // shadow or an outline covers nothing inside the box, so a box with those alone moves no
  // layer: its layer may hold a label that is over the new canvas, and it stays over it
  // (Greptile and Devin Review on #3597). A layer holding both a ground and such a label is one
  // picture and goes under whole: the label is out of the clip until the drawing the new scene
  // asked for lands, where the canvas or video itself was out of it before. Null with no held
  // copy to ask, or a drawing cut for this very scene. Kept for as long as the drawing and the
  // scene are the same ones.
  const grounded = (style) => !/^(transparent|rgba\([^)]*,\s*0\))$/.test(style.backgroundColor) || style.backgroundImage !== 'none'
    // An inset shadow and a border image that fills are painted inside the box too.
    || style.boxShadow.includes('inset') || (style.borderImageSource !== 'none' && style.borderImageSlice.includes('fill'));
  const groundsUnder = (session, marks, heldAt) => {
    const dom = session.dom;
    if (dom.sceneId === session.sceneId || !dom.cloneMap || !dom.images.length) return null;
    const kept = session.grounds;
    if (kept && kept.els === dom.sceneEls && kept.marks === marks && kept.map === dom.cloneMap) return kept.found;
    // The next mark after each that the drawing knows: the layers past its own are painted
    // with it, or after it.
    const next = new Array(marks.length);
    let coming = dom.images.length - 1;
    for (let at = marks.length - 1; at >= 0; at--) {
      next[at] = coming;
      const was = heldAt.get(marks[at].el);
      if (was !== undefined) coming = was;
    }
    const placed = new Map();
    const found = (at, el) => {
      let over = placed.get(el);
      if (over !== undefined) return over;
      over = -1;
      for (let up = parentOf(el); up && up !== document.body && up !== document.documentElement; up = parentOf(up)) {
        const held = dom.cloneMap.get(up);
        const layer = held && held.getAttribute ? held.getAttribute('data-l') : null;
        if (!layer || layer === 'h') continue;
        const was = Number(layer);
        if (was > over && was <= next[at] && grounded(getComputedStyle(up))) over = was;
      }
      placed.set(el, over);
      return over;
    };
    session.grounds = { els: dom.sceneEls, marks: marks, map: dom.cloneMap, found: found };
    return found;
  };
  const copyFrame = (session, now, encoder) => {
    const dom = session.dom;
    let partsAny = false;
    try { partsAny = placeParts(session); } catch { partsAny = false; }
    if (!session.scene.length && !dom.any && !partsAny) return;
    // A frame the game did not repaint, with the page unchanged too, is the same picture
    // again: while the encoder is behind, encoding it again only deepens the queue that
    // steps the recording down. The next real frame's timestamp carries the duration.
    if (!session.forceFrame && (!partsAny || session.parts.mark === session.lastPartsMark) && gameFrameAt > -Infinity && gameFrameAt === session.lastGameFrameAt && !dom.dirty && dom.images === session.lastImages && !session.stillsDue && encoder.encodeQueueSize > 1 && now - session.lastEncodeAt < 250) return;
    dropIdleVideos(session);
    const { width, height } = session.size;
    const view = viewRect();
    const pageWidth = view.width || width;
    const pageHeight = view.height || height;
    const scale = Math.min(width / pageWidth, height / pageHeight);
    session.scale = scale;
    const left = (width - pageWidth * scale) / 2;
    const top = (height - pageHeight * scale) / 2;
    const context = session.context;
    const drawn = [];
    // One canvas filling the view with nothing over it needs no composite at all: the
    // frame is wrapped straight from it (or from its held copy), which is the zero-copy
    // path most engine games take through most of a play. It is only taken when the
    // source already is the picture's size, the canvas carries no filter, blend or
    // translucency a composite would apply, and nothing paints in a layer above it; and
    // only for a canvas whose context says it is opaque. That holds with no ground layer as well:
    // the composite also fills the page's own background colour under the canvas, and a
    // page whose layers were switched off for drawing slowly has no ground layer while
    // its background still shows through a transparent canvas (Greptile on
    // opengamehq/opengame#71: black holes in a clip of a game on a coloured page).
    const sole = session.scene.length === 1 ? session.scene[0] : null;
    let fast = null;
    if (!session.noFast && !session.streaming && sole && sole.el instanceof HTMLCanvasElement && !session.baked.length) {
      const r = sole.rect;
      // The whole view, at its place in it: a canvas larger than the view or shifted
      // partly off it would be cropped by a composite, and wrapping it straight would
      // record the whole canvas instead of the visible crop (Greptile).
      const vx = view.fromBridge ? view.left : 0, vy = view.fromBridge ? view.top : 0;
      const covers = Math.abs(r.left - vx) <= 1 && Math.abs(r.top - vy) <= 1 && Math.abs(r.width - pageWidth) <= 1 && Math.abs(r.height - pageHeight) <= 1;
      const above = partsAny || dom.images.some((layer, at) => at >= 1 && inked(layer));
      if (covers && !above && sole.alpha >= 0.999 && sole.filter === 'none' && sole.blend === 'source-over') {
        const picked = pickSource(session, sole, now, true);
        if (picked.w === width && picked.h === height && Math.abs(picked.w / picked.h - r.width / r.height) < 0.01 && !picked.alpha) fast = picked;
      }
    }
    if (!fast) try {
      context.fillStyle = session.ground;
      context.fillRect(0, 0, width, height);
      // A layer drawn for a view of another shape (the stage went fullscreen and the page has
      // not been drawn since) keeps its own proportions, from the corner: until 2 Dec 2026 it
      // was stretched over the new shape, and every clip that began with the stage going
      // fullscreen opened on a HUD pulled a fifth taller than it was.
      // A layer's pieces at their places in it (A LAYER KEEPS ONLY ITS INK), the layer as a whole
      // scaled to the view's width from the corner.
      const paintLayer = (layer) => {
        if (!layer) return;
        const k = pageWidth * scale / layer.width;
        for (const piece of layer.pieces) context.drawImage(piece.canvas, left + piece.x * k, top + piece.y * k, piece.canvas.width * k, piece.canvas.height * k);
      };
      // A view told by the parent is in layout coordinates, where a canvas's own rect
      // also sits; the frame's own pinch already puts its rects in the view's.
      const mediaLeft = view.fromBridge ? left - view.left * scale : left;
      const mediaTop = view.fromBridge ? top - view.top * scale : top;
      const paintMedia = (item) => { if (item && drawMedia(session, now, context, item, mediaLeft, mediaTop, scale)) drawn.push(item.el); };
      // The parts of the page drawn on their own (THE PAGE IN PARTS), each picture over the
      // canvas or video it was cut above, where the page has its part this frame: moved,
      // turned and scaled about its origin as its own style says now, as faint as it and its
      // ancestors are, inside the boxes that clip it.
      const stamp = ++session.parts.frame;
      const paintPart = (part, image) => {
        const p = part.place;
        image.stamp = stamp;
        context.save();
        if (part.clip) {
          context.beginPath();
          context.rect(mediaLeft + part.clip[0] * scale, mediaTop + part.clip[1] * scale, Math.max(0, part.clip[2] - part.clip[0]) * scale, Math.max(0, part.clip[3] - part.clip[1]) * scale);
          context.clip();
        }
        context.globalAlpha = part.alpha;
        context.setTransform(scale * p.a, scale * p.b, scale * p.c, scale * p.d,
          mediaLeft + scale * (p.x0 + p.ox - (p.a * p.ox + p.c * p.oy) + p.e), mediaTop + scale * (p.y0 + p.oy - (p.b * p.ox + p.d * p.oy) + p.f));
        context.drawImage(image.canvas, part.ink.x, part.ink.y, part.ink.w, part.ink.h);
        context.restore();
      };
      // The page's layers were cut around the canvases, videos and parts there were when it was
      // drawn (marksOf). Each is painted in the order it stands in now, preceded by every layer
      // cut under it, and one the drawing does not know goes where the order puts it among those
      // it does: a layer above a canvas stays above that canvas, a new canvas or a part that has
      // just arrived is in at its place, and the ground layer goes first either way, since a
      // replacement canvas painted before it would sit under the page's own background
      // (Greptile). Until 29 Nov 2026 the held layers beyond the first were all drawn over the
      // media, and one opaque layer among them (a loading screen's black ground, in World at
      // War Zombies) covered every video and canvas under it from the moment the scene changed
      // until a redraw landed, which on a thread busy loading a map was the whole load: a black
      // clip but for the progress bar.
      // A part's own picture cut above a canvas inside it (a bubble's words over the canvas that
      // draws its shape) is painted once that canvas has been.
      const heldAt = new Map(dom.sceneEls.map((el, at) => [el, at]));
      const reached = [];
      const done = new Set();
      // The list of marks is kept across frames; where each canvas sits is this frame's.
      const present = partsAny ? new Map(session.scene.map((item) => [item.el, item])) : null;
      paintLayer(dom.images[0]);
      let layerAt = 1;
      let lastWas = -1;
      const marks = partsAny ? marksOf(session) : session.scene;
      // A canvas or video the drawing does not know is painted over the ground of every box
      // it sits in (groundsUnder). Until 14 Dec 2026 it went under every layer not yet
      // painted, the one its own container's ground was in among them: a loader's video that
      // arrived before a drawing cut around it had landed (a busy thread) was under the
      // loader's black ground until one did, and the clip was black for those seconds (#3581).
      const grounds = groundsUnder(session, marks, heldAt);
      for (let at = 0; at < marks.length; at++) {
        const mark = marks[at];
        const el = mark.el;
        const was = heldAt.get(el);
        if (was !== undefined) { while (layerAt <= was) paintLayer(dom.images[layerAt++]); lastWas = was; }
        else if (grounds && !mark.part) {
          const over = grounds(at, el);
          while (layerAt <= over) paintLayer(dom.images[layerAt++]);
        }
        const part = partsAny ? mark.part : null;
        if (part) {
          if (!part.place) continue;
          // A part the held drawing was not cut around (lifted by that very drawing, or
          // arrived since) was, or would have been, in the layer over the last mark the
          // drawing does know: it goes over that layer, as a menu's buttons go over the
          // menu's own ground, until the page is drawn again around it.
          // But a veil goes under that layer: it covers the view, and what else is in the layer is
          // most often the HUD that stands over it, which would be out of the clip until then.
          if (was === undefined && !part.veil) while (layerAt <= lastWas + 1 && layerAt < dom.images.length) paintLayer(dom.images[layerAt++]);
          reached.push(part);
          for (const image of part.images) if (image.after === null || done.has(image.after) || !present.has(image.after)) paintPart(part, image);
          continue;
        }
        paintMedia(partsAny ? present.get(el) : mark);
        if (partsAny) {
          done.add(el);
          for (const each of reached) for (const image of each.images) if (image.stamp !== stamp && image.after === el) paintPart(each, image);
        }
      }
      while (layerAt < dom.images.length) paintLayer(dom.images[layerAt++]);
      for (const each of reached) for (const image of each.images) if (image.stamp !== stamp) paintPart(each, image);
    } catch { return; /* A canvas mid-resize: the next frame tries again. */ }
    // Right after the game's frame, which is when a WebGL canvas to be baked into the page
    // still holds its picture (stillsFor).
    if (session.stillsDue) session.stillsDue();
    let frame;
    const timestamp = Math.max(0, Math.round((now - session.start) * 1000));
    if (session.streaming && session.stream) {
      // The stage's own stream takes the picture: asked for here, encoded when it comes back.
      const stream = session.stream;
      try {
        stream.track.requestFrame();
        if (stream.firstAsk < 0) stream.firstAsk = timestamp;
        stream.lastAsk = timestamp;
        session.askedLook++;
        session.asked++;
        session.lastGameFrameAt = gameFrameAt;
        session.lastEncodeAt = now;
        session.lastImages = dom.images;
        session.lastPartsMark = session.parts.mark;
      } catch { /* The next frame tries again. */ }
      return;
    }
    try {
      frame = new VideoFrame(fast ? fast.src : session.canvas, { timestamp: timestamp, duration: Math.round(1e6 / session.fps) });
      if (fast && fast.src === sole.el) keepFrame(session, sole.el, frame, now);
    } catch (error) {
      if (fast) { session.noFast = true; return; }
      // A picture the browser will not let leave this document. Each source in it is tried
      // alone and only the ones refused are left out from now on: a game's own canvas holding
      // a sprite from a CDN without CORS is refused, while the page's layers, which Chrome
      // keeps readable, are not. The canvas, which stays marked once marked, is replaced. Past
      // a few refusals nobody can be blamed for, everything drawn is left out, so a frame is
      // never rebuilt sixty times a second for nothing.
      if (error && error.name === 'SecurityError') {
        let found = false;
        for (const el of drawn) if (!readable(el)) { session.skip.add(el); found = true; }
        if (dom.images.some((layer) => layer && !layerReadable(layer))) { dom.broken = true; releaseDom(dom); found = true; }
        if (session.parts.list.some((part) => part.images.some((image) => !readable(image.canvas)))) { session.parts.off = true; releaseParts(session); markDirty(session); found = true; }
        if (!found && ++session.refused > 3) {
          for (const el of drawn) session.skip.add(el);
          dom.broken = true;
          releaseDom(dom);
          session.parts.off = true;
          releaseParts(session);
        }
        stageCanvas(session, width, height);
        session.lastScan = -Infinity;
      }
      return;
    }
    try {
      const key = session.lastKey < 0 || timestamp - session.lastKey >= rec.keyframeSeconds * 1e6;
      encoder.encode(frame, { keyFrame: key });
      if (key) session.lastKey = timestamp;
      session.lastStamp = timestamp;
      session.lastGameFrameAt = gameFrameAt;
      session.lastEncodeAt = now;
      session.lastImages = dom.images;
      session.lastPartsMark = session.parts.mark;
    } catch { /* The next frame tries again. */ }
    frame.close();
  };
  const stopRecord = async (session, reason) => {
    if (session.stopped) return;
    session.stopped = true;
    // The watch's hook into attachShadow holds the session; it goes with it.
    shadowAttached = null;
    // Whatever the teardown meets, the recorder is let go and the page is told: one that stayed
    // held would answer every later start "busy", for as long as the page stayed open. A stop can
    // arrive mid-start, before the session has an encoder or a canvas.
    // A stop in a stretch of skipped duplicates would otherwise end the clip at the
    // last encoded frame, losing the tail (and its sound's alignment with it): one
    // last frame is copied and encoded at the stop's own time first.
    try {
      if (session.encoder && session.encoder.state === 'configured' && session.canvas && performance.now() - session.lastEncodeAt > 1000 / session.fps) {
        session.forceFrame = true;
        try { copyFrame(session, performance.now(), session.encoder); } finally { session.forceFrame = false; }
      }
    } catch { /* The clip keeps what it has. */ }
    try { await teardownRecord(session); } catch { /* Let go below. */ }
    session.closed = true;
    if (recording === session) { recording = null; bridgeView = null; }
    tellRecord(session, { op: 'stopped', reason: reason });
  };
  const teardownRecord = async (session) => {
    if (captureTick) { nativeCancelFrame.call(globalThis, captureTick.id); captureTick = null; }
    clearInterval(session.flusher);
    clearInterval(session.audioWatch);
    // An encoder found dead (govern, reshape) is closed without being drained, and no drain is
    // waited on past drainTimeoutMs: a flush that never settles would leave this session held,
    // the page told nothing, and every later start answered busy.
    const drained = (encoder) => Promise.race([encoder.flush(), new Promise((resolve) => nativeSetTimeout.call(globalThis, resolve, rec.drainTimeoutMs))]);
    try { if (!session.dead) await streamSettled(session); } catch { /* Keep what came. */ }
    stopStream(session);
    try { if (session.encoder && session.encoder.state === 'configured' && !session.dead) await drained(session.encoder); } catch { /* Keep what arrived. */ }
    const mix = session.mix;
    untap(session);
    if (mix) {
      try { if (mix.encoder.state === 'configured' && !session.dead) await payWaiting(mix, performance.now() + rec.drainTimeoutMs / 2); } catch { /* Keep what went. */ }
      try { if (mix.encoder.state === 'configured') await drained(mix.encoder); } catch { /* Keep what arrived. */ }
      try { mix.encoder.close(); } catch { /* Closed. */ }
    }
    try { if (session.encoder) session.encoder.close(); } catch { /* Closed. */ }
    if (heardPlay) heardPlay = null;
    if (heardLevel) heardLevel = null;
    if (session.watch) { session.watch.disconnect(); session.watch = null; }
    for (const hold of session.holds || []) { try { if (hold.frame) hold.frame.close(); } catch { /* Closed. */ } hold.frame = null; hold.canvas = null; hold.ctx = null; }
    session.holds = [];
    releaseDom(session.dom);
    releaseParts(session);
    try { session.fetchStop.abort(); } catch { /* Stopped already. */ }
    for (const type of POINTED) document.removeEventListener(type, partPointed, true);
    untapMedia(session);
    flushRecord(session);
  };
  const startRecord = async (origin, data) => {
    // A start that lands while the last session is still letting go (its encoders are
    // flushing, which a loaded machine can take seconds over) waits for it rather than
    // answering busy: the page reads busy as a failure, and a fresh start a fraction
    // later — one Record press after a replay ends — is an ordinary thing to ask.
    // A stop for it can arrive during that wait, before it is the recording a stop names, so
    // the wait is listed where the stop looks and a stop ends it there (Greptile on
    // opengamehq/opengame#71: the start went on afterwards and recorded unasked).
    // The view it was asked with is kept on it too, since the old session's stop clears
    // bridgeView, and a waiting start went on with the frame's own viewport: a zoomed-in
    // player got the wrong crop (Greptile on opengamehq/opengame#72).
    if (recording && recording.stopped) {
      const stopping = recording;
      const waiting = { id: data.id, origin: origin, stopped: false, view: data.view };
      startsWaiting.add(waiting);
      const deadline = performance.now() + 5000;
      try {
        while (recording === stopping && !waiting.stopped && performance.now() < deadline) await new Promise((resolve) => nativeSetTimeout.call(globalThis, resolve, 50));
      } finally { startsWaiting.delete(waiting); }
      if (waiting.stopped) {
        tellRecord(waiting, { op: 'stopped', reason: 'asked' });
        return;
      }
      if (!recording) data = Object.assign({}, data, { view: waiting.view });
    }
    if (recording) {
      tellRecord({ id: data.id, origin: origin }, { op: 'failed', reason: 'busy' });
      return;
    }
    // The view is taken here, where the start is sure to go ahead, and not when the message
    // arrived: a start answered busy used to leave its view on the running recording's crop.
    bridgeView = parseBridgeView(data.view);
    const session = { id: data.id, origin: origin, stopped: false, closed: false, pending: [], mix: null, taps: new Map(),
      due: -Infinity, lastKey: -1, lastScan: -Infinity, scene: [], baked: [], media: [], crowded: false, stillsDue: null, sceneId: 0, scale: 1, skip: new WeakSet(), turned: new WeakSet(), ground: '#000', viewport: [0, 0], refused: 0,
      reshaping: false, reshapeSince: 0, fps: rec.fpsMax, fpsCeiling: rec.fpsMax, cost: 0, costSum: 0, costCount: 0, governed: 0,
      dueCount: 0, behindCount: 0, strained: 0, calm: 0, encoderBound: false, outputs: 0, outputsSeen: 0, stuck: 0, settleUntil: 0, tick: 0, dead: false, raised: false, sizeSettled: false, topEdges: null, lastGameFrameAt: -Infinity, noFast: false, lastEncodeAt: -Infinity, lastImages: null, forceFrame: false,
      dom: { images: [], sceneEls: [], any: false, dirty: true, busy: false, broken: false, lightOnly: false, next: 0, nextWords: 0, last: -Infinity, sceneId: -1, triedSceneId: -1, aroundParts: false, changed: new Set(), changedAttr: new Set(), changedAll: false, lastFull: -Infinity, cloneRoot: null, cloneMap: null, cloneMarks: null, cloneShown: null, cloneUsed: null,
        leaving: new Map(), mustGo: new Map(), left: new Map(), dropped: new Set(), leftHurriedAt: -Infinity, batchAdded: false, ...pageCaches(), windows: [], stalls: 0, heavy: false, patience: 1, partsGen: 0, partsVersion: 0, sheet: '', faceList: [], scrollRules: '', viewDrawn: '', unseen: [], spent: 0, failed: false },
      parts: { list: [], byRoot: new Map(), wish: new Set(), hot: new Set(), looks: new Set(), flips: new WeakMap(), hurried: new WeakSet(), hurriedAt: -Infinity, hurryFor: null, veilsSlow: 0, veilsPausedUntil: 0, passed: new WeakMap(), heat: new WeakMap(), cold: new WeakMap(), never: new WeakSet(), refused: new WeakMap(), arrivals: [], gen: 0, version: 0, sorted: true, off: false,
        spent: [], running: 0, turns: Promise.resolve(0), sliceUntil: 0, frame: 0, hold: false, drawn: 0, mark: 0, slow: 0, pausedUntil: 0 },
      fetchStop: new AbortController(), partCuts: 2, stillsWaiting: null, lastPartsMark: -1,
      watch: null, mediaTaps: new Map(), mediaContext: null,
      hardware: false, streaming: false, streamTried: false, stream: null, streamDry: 0, asked: 0, askedLook: 0, streamed: 0, streamedLook: 0, lastStamp: -1,
      plain: false, fillGiven: false, sizeWhy: null, rateWait: 0, rateUpAt: -Infinity, laggingRun: 0, dueAll: 0, behindAll: 0, frames: 0, frameMs: 0, gameSeen: 0, streamMs: 0,
      lookFrames: 0, lookFrameMs: 0, lookGapMin: 0, lookGapNear: 0, vsyncLooks: [], vsyncMs: 0, gameBound: false, gameState: null, gameTop: 0, gameLow: 0,
      gameRecent: [], gameRecentFps: 0, gameBefore: [], gameLooks: [], gameCalm: 0, gameBlind: 0, gameWait: 0, gameTryWait: 0, gameNextAt: 0 };
    recording = session;
    // The first configuration the browser takes, and if configure refuses it after all, the
    // next one down the list, until one is configured or none is left.
    let chosen = null;
    for (;;) {
      chosen = nativeRequestFrame ? await videoConfigFor(data.compact === true) : null;
      if (!chosen || session.stopped) break;
      const config = chosen.config;
      const encoder = new VideoEncoder({
        output: (chunk, meta) => { session.encoded = true; session.outputs++; queueChunk(session, 'v', chunk, meta); },
        // The configuration it failed at, which a reshape since may have changed (Greptile on #2438).
        error: () => { encoderFailed(session.config || config, session.encoded === true); void stopRecord(session, 'failed'); },
      });
      try { encoder.configure(config); session.encoder = encoder; break; }
      catch { encoderFailed(config, false); try { encoder.close(); } catch { /* Closed. */ } }
    }
    if (!chosen || session.stopped) {
      // A stop that came in while the encoder was being made: the hardware session goes too.
      try { if (session.encoder) session.encoder.close(); } catch { /* Closed. */ }
      if (recording === session) recording = null;
      if (!session.stopped) tellRecord(session, { op: 'failed', reason: 'unsupported' });
      return;
    }
    session.size = { width: chosen.config.width, height: chosen.config.height };
    session.config = chosen.config;
    session.fpsCeiling = chosen.config.framerate;
    session.fps = session.fpsCeiling;
    session.edges = chosen.edges;
    session.topEdges = chosen.edges;
    session.plain = chosen.plain === true;
    stageCanvas(session, session.size.width, session.size.height);
    session.start = performance.now();
    session.hardware = chosen.hardware === true;
    // A phone's, by the page's word (a coarse pointer): A DESKTOP KEEPS ITS 1080p does not hold there.
    session.compact = data.compact === true;
    session.governed = session.start;
    session.settleUntil = session.start + rec.settleMs;
    tellRecord(session, { op: 'started', width: session.size.width, height: session.size.height, fps: session.fps,
      codec: chosen.config.codec, hardware: chosen.hardware });
    session.flusher = setInterval(() => flushRecord(session), rec.flushMs);
    frameSeen = 0;
    frameGap = 1000 / 60;
    watchPage(session);
    for (const type of POINTED) document.addEventListener(type, partPointed, { capture: true, passive: true });
    // A game that makes its sound only after the first press has no context yet, and one may
    // make another later; look again every second.
    session.audioWatch = setInterval(() => tapAudio(session), 1000);
    heardPlay = (element) => tapElement(session, element);
    heardLevel = (element) => levelTap(session, element);
    tapAudio(session);
    queueCapture((time) => captureFrame(session, time));
  };
  // Registered near the top (recordingLeft), ahead of the receiver's other pagehide work.
  function recordingLeft() { if (recording) void stopRecord(recording, 'left'); }

  // Silence lands at once, as the mute always did. A level change is eased over a few
  // milliseconds where the browser can schedule it, because a slider dragged through
  // forty steps would otherwise click at every one of them.
  const applyGain = (output) => {
    const target = silent() ? 0 : level;
    const param = output.gain;
    try {
      if (target > 0 && output.context.state === 'running' && typeof param.cancelAndHoldAtTime === 'function') {
        const now = output.context.currentTime;
        param.cancelAndHoldAtTime(now);
        param.setTargetAtTime(target, now, 0.015);
        return;
      }
    } catch { /* Fall through to setting it outright. */ }
    param.cancelScheduledValues(0);
    param.value = target;
  };
  const applySound = () => {
    for (const output of outputs.values()) applyGain(output);
    scan();
    for (const reference of media) {
      const element = reference.deref();
      if (element) { descriptor.set.call(element, silent() || desired.get(element)); applyVolume(element); }
      else media.delete(reference);
    }
    unlockAudio();
  };

  addEventListener('message', (event) => {
    // The game's own pages speak on a channel of their own, from this origin only, and nothing
    // on it is ever read as the site's (FRAMES OF THE GAME'S OWN, below).
    if (event.isTrusted && event.data && event.data.ogFrame === 1 && ownOrigin !== null && event.origin === ownOrigin) { fromOwnFrames(event); return; }
    // A browser-made message from the parent as it was before any game script ran. This
    // is not a boundary against the game, which shares this realm and can see and answer
    // anything said here; the page is what refuses a forged answer. It keeps a game from
    // steering this receiver with a synthetic event or a replaced window.parent.
    if (!event.isTrusted || event.source !== host || !trusted(event.origin)) return;
    const data = event.data;
    if (!data || data.og !== 1) return;
    if (data.type === 'fullscreen-available') {
      fullscreenParent = event.origin;
      tellFrames({ ogFrame: 1, type: 'fullscreen-available' });
      return;
    }
    if (data.type === 'fullscreen') {
      if (typeof data.active === 'boolean') { fullscreenChanged(data.active); tellFrames({ ogFrame: 1, type: 'fullscreen', active: data.active }); }
      return;
    }
    if (data.type === 'play') {
      audioUnlocked = true;
      played = true;
      unlockAudio();
      startRefused();
      shareSound();
      return;
    }
    if (data.type === 'document-status') {
      documentParent = event.origin;
      // Ordinary embed players already have a Play button.
      if (data.waitForPress !== true) awaitingPress = false;
      hideShell();
      reportFault();
      reportDocument();
      reportProgress();
      viewTold = '';
      viewChanged();
      return;
    }
    if (data.type === 'capture') {
      if (typeof data.id === 'string' && shotId.test(data.id)) takeShot(event.origin, data.id);
      return;
    }
    if (data.type === 'record') {
      if (typeof data.id !== 'string' || !recordId.test(data.id)) return;
      if (data.op === 'start') void startRecord(event.origin, data);
      else if (data.op === 'view' && recording && recording.id === data.id) { bridgeView = parseBridgeView(data.view); markDirty(recording); }
      else if (data.op === 'stop' && recording && recording.id === data.id) void stopRecord(recording, 'asked');
      else if (data.op === 'stop') { for (const waiting of startsWaiting) if (waiting.id === data.id) waiting.stopped = true; }
      else if (data.op === 'view') { for (const waiting of startsWaiting) if (waiting.id === data.id) waiting.view = data.view; }
      // A save asks for what is waiting first, so a replay ends on the frame that was on
      // screen when the player pressed, not up to flushMs before it.
      else if (data.op === 'flush' && recording && recording.id === data.id) void drainRecord(recording);
      return;
    }
    if (data.type === 'volume') {
      // A number from 0 to 1 or nothing: a level out of range, NaN or a string is a page
      // this script does not understand, and guessing at it could only make a game louder.
      if (typeof data.level === 'number' && data.level >= 0 && data.level <= 1) {
        level = data.level;
        applySound();
        shareSound();
      }
      return;
    }
    if (data.type !== 'mute' || typeof data.muted !== 'boolean') return;
    muted = data.muted;
    applySound();
    shareSound();
  });

  // FRAMES OF THE GAME'S OWN (8 Dec 2026). Contracts from 2027-07 let a game frame pages of its
  // own origin, and the game that asked for it, Committed, is an index.html that draws nothing
  // and frames ./title.html, where the game draws, so its music plays on across pages. og-games
  // serves every page with this script, so the framed page has a copy of its own, and until this
  // section that copy and the page's were strangers. The framed copy's parent is the game's page,
  // which is not on the list of parents, so the hold, Play, the mute, the slider and fullscreen
  // never reached it: a title page that started its music was heard under the poster and could
  // not be muted, the 25 Sep 2026 Der Koloss defect again. And the page's copy reports only what
  // its own document draws, which in a shell is nothing, so opengame.io's cover said the game
  // had not started over a game that was running (use-frame-arrival.ts, usePaintState).
  //
  // So the two speak, on their own channel ('ogFrame', never 'og', which the site and the SDK
  // read), and only across one level at a time, between a document and a frame in it:
  //
  // - Up, a paint. A framed page's first paint, timed or drawn on a canvas, is told to the page,
  //   which counts it as a paint of its own: what the player sees in the shell is the framed page.
  //   Nothing else goes up that the page would not have sent the site itself, and a paint is
  //   presentation only. On opengame.io it decides the cover, the first focus and the notice that
  //   the game has not started (player.tsx, useStagePlayLifecycle): the play was counted on the
  //   press, play time runs from the frame's own load event, and neither reads a paint, so no
  //   count moves. Input is not passed up for that reason: the play clock's idle expiry reads it
  //   (use-play-clock.ts, markInput), and that is a counted number, so a framed page's presses
  //   stay where they are and play time in such a game ends at the idle limit as it did. The
  //   page's own fullscreen request and Escape go up too, and the page passes each on exactly as
  //   it passes its own: fullscreen only through askPage, with a live activation (which the
  //   browser gives every ancestor of the frame that was pressed) and only once the site has
  //   offered, and Escape as the one bit the site already takes from the game.
  //
  // - Down, the sound and the stage. The page passes on what it was told by the site: the mute
  //   (the hold included, since #og-hold is the page's), the level, Play and fullscreen. A framed
  //   page starts with all of it, read from the page's runtime before its own first script runs
  //   (fromParent, at the top), because a message would come after that script, and a title page
  //   that plays at once would be heard. Not the site's 'activity': nothing in this script reads
  //   it, the SDK that does takes it only from an OpenGame origin, and a frame the page hides
  //   under the poster is throttled by the browser all the same.
  //
  // A message up is believed only from a frame of this document: the browser's own origin on it
  // and its source one of this window's child windows, read by index through the length getter
  // kept before any game script ran (a WindowProxy's indexed frames cannot be redefined). A
  // message down only from the parent captured at the top, on this origin. Neither is a boundary
  // against the game, which owns both documents and can touch either directly; what they keep
  // out is every other origin, opengame.io and other games included, and a synthetic event.
  // Depth is not bounded and needs no bound: each document speaks only to its parent and its own
  // frames, so a frame inside a frame reaches the page one level at a time, the middle runtime
  // counting its child's paint as its own and passing the sound on down.
  //
  // Under a contract whose frame-src is 'none' (2027-03 and every one before 2027-07) the
  // browser refuses the framed page, so no framed copy exists, nothing is said on this channel,
  // and every document behaves as it did before this section.
  const frameCount = (() => { try { const own = Object.getOwnPropertyDescriptor(globalThis, 'length'); return own && typeof own.get === 'function' ? own.get : null; } catch { return null; } })();
  const childWindows = () => {
    const found = [];
    if (!frameCount) return found;
    try {
      const count = apply(frameCount, globalThis, []);
      for (let index = 0; index < count && index < 64; index++) { const child = globalThis[index]; if (child) found.push(child); }
    } catch { /* No frames to read. */ }
    return found;
  };
  const isChild = (source) => {
    if (!source) return false;
    const children = childWindows();
    for (let index = 0; index < children.length; index++) if (children[index] === source) return true;
    return false;
  };
  const tellFrames = (message) => {
    if (ownOrigin === null) return;
    for (const child of childWindows()) { try { child.postMessage(message, ownOrigin); } catch { /* That frame went first. */ } }
  };
  // What a page framed from here starts with. A function, so a frame reads the state as it is
  // when the frame's own script runs, not as it was when this one did.
  const ownState = () => ({ muted: muted, level: level, played: played, fullscreen: fullscreenParent !== null, active: pageFullscreen });
  function shareSound() { tellFrames({ ogFrame: 1, type: 'sound', muted: muted, level: level, played: played }); }
  try { Object.defineProperty(globalThis, OWN_FRAMES, { value: ownState, configurable: false, enumerable: false, writable: false }); } catch { /* Not definable: a framed page then starts as it always did. */ }
  function fromOwnFrames(event) {
    const data = event.data;
    if (isChild(event.source)) {
      if (data.type === 'painted') {
        // Only where this document times paints, which is the only place 'painted' is ever sent.
        if (!paintTimed || contentful) return;
        contentful = true;
        endViewWatch();
        reportPaint();
      } else if (data.type === 'fullscreen') {
        if (fullscreenParent !== null) askPage();
      } else if (data.type === 'escape') {
        tellEscape();
      }
      return;
    }
    if (!ownParent || event.source !== host) return;
    if (data.type === 'sound') {
      if (typeof data.muted !== 'boolean' || typeof data.level !== 'number' || !(data.level >= 0 && data.level <= 1)) return;
      muted = data.muted;
      level = data.level;
      if (data.played === true) { played = true; audioUnlocked = true; }
      applySound();
      shareSound();
    } else if (data.type === 'fullscreen-available') {
      fullscreenParent = ownOrigin;
      tellFrames({ ogFrame: 1, type: 'fullscreen-available' });
    } else if (data.type === 'fullscreen' && typeof data.active === 'boolean') {
      fullscreenChanged(data.active);
      tellFrames({ ogFrame: 1, type: 'fullscreen', active: data.active });
    }
  }
})();`;

/**
 * The receiver with its policy blanks filled: parent origins, input cadence and screenshot
 * limits. Exported so `apps/web/tests/browser/frame-capture-page.browser.mts` runs in a
 * real browser exactly what this Worker injects, rather than a copy of the filling-in.
 *
 * `overrides` is for the recording suite alone, which nothing served passes: its browsers have
 * no GPU, so a copy there costs what the recorder would step down from and then stop at, and the
 * suites that check what a clip holds run with the copy budget and the encoder's limit lifted.
 * The suites that check the stepping down run with the real ones.
 */
export function gameAudioRuntime(origins: string[], overrides: { recording?: Partial<typeof RECORDING>; outside?: boolean } = {}): string {
  // Replacer functions, so a `$` in either value is copied rather than read as a pattern.
  const parents = JSON.stringify(origins).replaceAll("<", "\\u003c");
  const capture = JSON.stringify(SCREENSHOT);
  return GAME_AUDIO_RUNTIME
    .replace("__OG_INPUT_INTERVAL__", () => String(limits.analytics.runtime.inputIntervalMs))
    .replaceAll("__OG_PROGRESS_INTERVAL__", () => String(limits.play.frameProgress.reportIntervalMs))
    .replaceAll("__OG_PROGRESS_HEARTBEAT__", () => String(limits.play.frameProgress.heartbeatMs))
    .replace("__OG_GAMEPAD_INTERVAL__", () => String(limits.analytics.runtime.inputIntervalMs))
    .replace("__OG_GAMEPAD_DEADZONE__", () => String(limits.analytics.runtime.gamepadDeadzone))
    .replace("__OG_CAPTURE__", () => capture)
    .replace("__OG_FRAME_RATE__", () => JSON.stringify(FRAME_RATE))
    .replace("__OG_RECORDING__", () => JSON.stringify({ ...RECORDING, ...overrides.recording }))
    .replaceAll("__OG_OUTSIDE__", () => (overrides.outside ? "true" : "false"))
    .replace("__OG_AUDIO_PARENTS__", () => parents);
}

/**
 * Whether a policy lets the page connect to any https origin, which is what lets the
 * receiver copy a file the page shows from another origin (FILES FROM OTHER ORIGINS in the
 * runtime). Read from the policy the document is served with, so the answer is the
 * contract's and never the game's: a page under a contract that names its hosts one by one
 * is told no, and a fetch it would be refused is never made.
 */
export function connectsOut(policy: string | null): boolean {
  const sources = policy?.split(";").map((directive) => directive.trim().split(/\s+/))
    .find((parts) => parts[0] === "connect-src")?.slice(1) ?? [];
  return sources.includes("https:");
}

/**
 * What a served document is cached by, beyond its own bytes: the version label plus a
 * hash of the runtime as served. The label alone was the whole tag until 30 Nov 2026,
 * and six receiver releases in a row forgot to move it, so every cached game document
 * kept serving the audio-37 receiver — pause and all — long after the fixes deployed.
 * A hash of the served bytes cannot be forgotten: any edit to the runtime, or to a
 * limits value filled into it, moves the tag and the caches roll. cyrb53, two lanes.
 */
export function gameAudioCacheTagFor(served: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < served.length; i++) {
    const ch = served.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${GAME_AUDIO_VERSION}-${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}`;
}

export const GAME_AUDIO_CACHE_TAG = gameAudioCacheTagFor(gameAudioRuntime(["https://opengame.io"]));

/** The origins a policy's frame-ancestors names, as the receiver's parent list. */
export function frameAncestorsOf(policy: string | null): string[] {
  const ancestors = policy?.split(";")
    .find((directive) => directive.trim().startsWith("frame-ancestors "))?.trim().split(/\s+/).slice(1) ?? [];
  return ancestors.filter((value) => /^https?:\/\/[^\s<>"']+$/.test(value));
}

/**
 * Preserve the doctype and stream the document; never buffer an uploaded game.
 *
 * `parents` is passed in rather than read off the response, and that is the point of it.
 * Until 21 Oct 2026 this read the response's own frame-ancestors, which on a published
 * game also lists every embed partner the creator approved -- because frame-ancestors is
 * checked against every ancestor, and a partner is the grandparent of a game inside the
 * opengame.io embed shell. The same list then let a partner frame <label>.opengame.gg
 * directly, skip the shell, and be answered here as a trusted parent: a screenshot of the
 * game on request, its sound, and a feed of the player's input activity. A partner
 * is never meant to be the game's parent. The shell is, and it is on the platform list,
 * so callers pass the platform's ancestors and nothing a creator added.
 */
export function withGameAudio(response: Response, parents: string[], after = ""): Response {
  return injectBeforeFirstElement(response, gameAudioTag(response, parents, after));
}

/** What withGameAudio puts in, for index.ts to add as it compresses the page (gzip-page.ts). */
export function gameAudioTag(response: Response, parents: string[], after = ""): string {
  const runtime = gameAudioRuntime(parents, { outside: connectsOut(response.headers.get("Content-Security-Policy")) });
  // `after` is the edge SDK tag (platform-sdk.ts), placed behind the host runtime as
  // a derived tree places /_og/sdk.js behind /_og/host.js, and before any game script.
  return `<script data-og-audio="${GAME_AUDIO_VERSION}">${runtime}</script>${after}`;
}
