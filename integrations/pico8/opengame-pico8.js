(function (root) {
  'use strict';
  let current = null;
  const seenGpios = new WeakSet();

  /** The cart owns bytes 0-5 and 8. This adapter owns 6-7 and 9-11. It
   * deliberately uses the core client so it never claims the FFI handler. */
  function attach({ gpio, boards = ['score'], onResult = () => {} }) {
    if (current) throw new Error('Reuse the active PICO-8 OpenGame adapter.');
    if (!gpio || typeof gpio !== 'object' || gpio.length < 128) throw new TypeError('Supply the exported pico8_gpio array.');
    if (!Array.isArray(boards) || !boards.length || boards.length > 256 || boards.some(key => typeof key !== 'string')) {
      throw new TypeError('Supply a board-key array indexed by the GPIO board byte.');
    }
    boards = boards.slice();
    const og = root.OpenGame;
    let disposed = false, busy = false, initialized = false, readySent = false, sequence = 0, frame = 0;
    const unsubscribers = [];
    const byte = index => Number.isInteger(gpio[index]) && gpio[index] >= 0 && gpio[index] <= 255;
    const report = result => { try { onResult(result); } catch { /* A page label cannot interrupt the mailbox. */ } };
    const state = ready => { gpio[11] = ready ? 1 : 2; initialized = ready; };
    // Preserve completed mailboxes across reattachment. An unacknowledged old
    // request may already have reached the service; never submit it twice.
    if (seenGpios.has(gpio) && byte(1) && gpio[1] !== 0 && gpio[1] !== gpio[6]) {
      gpio[7] = 6; gpio[6] = gpio[1];
    }
    if (!byte(6)) gpio[6] = 0;
    if (!byte(7)) gpio[7] = 0;
    sequence = gpio[6];
    seenGpios.add(gpio);
    gpio[9] = 0; gpio[10] = 0; gpio[11] = 0;

    let initialization;
    if (!og || typeof og.init !== 'function' || typeof og.onPause !== 'function' || !og.audio?.onHostMute) {
      state(false);
      initialization = Promise.resolve(false);
    } else {
      unsubscribers.push(og.onPause(paused => { if (!disposed) gpio[9] = paused ? 1 : 0; }));
      unsubscribers.push(og.audio.onHostMute(muted => { if (!disposed) gpio[10] = muted ? 1 : 0; }));
      initialization = Promise.resolve().then(() => og.init()).then(() => {
        if (disposed) return false;
        state(true);
        return true;
      }, () => { if (!disposed) state(false); return false; });
    }

    function finish(requestSequence, result, status) {
      if (disposed) return;
      // Publish the result first and the acknowledgement last; the cart only
      // consumes status when the acknowledgement matches its committed request.
      gpio[7] = status;
      gpio[6] = requestSequence;
      busy = false;
      report(result);
    }

    async function submit(requestSequence, version, operation, board, low, high) {
      if (version !== 1 || operation !== 1 || !Number.isInteger(board) || !boards[board] ||
          !Number.isInteger(low) || low < 0 || low > 255 || !Number.isInteger(high) || high < 0 || high > 127) {
        finish(requestSequence, { ok: false, error: 'invalid_gpio_request' }, 4);
        return;
      }
      if (!await initialization || disposed) {
        finish(requestSequence, { ok: false, error: 'unavailable' }, 5);
        return;
      }
      if (!og.capabilities.includes('leaderboards')) {
        finish(requestSequence, { ok: false, error: 'unavailable' }, 5);
        return;
      }
      try {
        const result = await og.leaderboard(boards[board]).submit(low + high * 256);
        // Only a score whose `state` is ok is on the board. `ok` says no more than that the service answered.
        const refused = result.ok && result.value?.state !== 'ok';
        finish(requestSequence, refused ? { ok: false, error: 'rejected', reason: 'the board did not take this score' } : result, result.ok && !refused ? 2 : 3);
      } catch {
        finish(requestSequence, { ok: false, error: 'unavailable' }, 5);
      }
    }

    function poll() {
      if (disposed) return;
      if (initialized && !readySent && gpio[0] === 1 && gpio[8] === 1) {
        readySent = true;
        og.ready();
      }
      if (!busy && byte(1) && gpio[1] !== 0 && gpio[1] !== sequence) {
        sequence = gpio[1];
        busy = true;
        gpio[7] = 1;
        // Snapshot before awaiting: a misbehaving cart cannot change an in-flight score.
        void submit(sequence, gpio[0], gpio[2], gpio[3], gpio[4], gpio[5]);
      }
      frame = root.requestAnimationFrame(poll);
    }
    function dispose() {
      if (disposed) return;
      disposed = true;
      if (busy) { gpio[7] = 6; gpio[6] = sequence; }
      root.cancelAnimationFrame(frame);
      root.removeEventListener('pagehide', onPageHide);
      for (const unsubscribe of unsubscribers) unsubscribe();
      gpio[11] = 2;
      if (current === handle) current = null;
    }
    const onPageHide = event => { if (!event.persisted) dispose(); };
    const handle = Object.freeze({ dispose });
    current = handle;
    root.addEventListener('pagehide', onPageHide);
    frame = root.requestAnimationFrame(poll);
    return handle;
  }
  if (root.OpenGamePico8 !== undefined) throw new Error('OpenGamePico8 is already installed.');
  root.OpenGamePico8 = Object.freeze({ attach });
})(globalThis);
