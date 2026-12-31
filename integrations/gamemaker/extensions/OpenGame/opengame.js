/* The page owns the SDK. This file only copies arguments and queued results
 * across GameMaker's string/number extension interface. */
var OGGM_State = {
    bridge: null,
    queue: [],
    head: 0,
    error: ""
};

function OGGM_Fail(code, reason) {
    OGGM_State.error = JSON.stringify({ ok: false, error: code, reason: reason });
    return OGGM_State.error;
}

function OGGM_Unavailable() {
    return OGGM_Fail("unavailable", "Connect the GameMaker extension to the injected OpenGame.bridge first.");
}

function OGGM_Connect() {
    if (OGGM_State.bridge) {
        OGGM_Fail("adapter_already_connected", "One persistent controller must own this extension.");
        return 0;
    }
    var root = typeof globalThis !== "undefined" ? globalThis : window;
    var bridge = root.OpenGame && root.OpenGame.bridge;
    if (!bridge || typeof bridge.setHandler !== "function" ||
        typeof bridge.request !== "function" || typeof bridge.env !== "function" ||
        typeof bridge.player !== "function" || typeof bridge.ready !== "function") {
        OGGM_Unavailable();
        return 0;
    }
    OGGM_State.queue = [];
    OGGM_State.head = 0;
    OGGM_State.error = "";
    OGGM_State.bridge = bridge;
    try {
        // This is the only handler registration, so one controller owns it.
        bridge.setHandler(function (kind, id, name, json) {
            if (OGGM_State.bridge !== bridge) return;
            OGGM_State.queue.push({ kind: kind, id: id, name: name, value: JSON.parse(json) });
        });
        return 1;
    } catch (_) {
        OGGM_State.bridge = null;
        OGGM_State.queue = [];
        OGGM_Fail("adapter_error", "The injected bridge could not attach the GameMaker extension.");
        return 0;
    }
}

function OGGM_Disconnect() {
    var bridge = OGGM_State.bridge;
    if (!bridge) return 1;
    // A new handler generation drops results still in flight, so nothing queued
    // after this point can reach a controller that has already cleaned up.
    bridge.setHandler(null);
    OGGM_State.bridge = null;
    OGGM_State.queue = [];
    OGGM_State.head = 0;
    return 1;
}

function OGGM_Connected() { return OGGM_State.bridge ? 1 : 0; }
function OGGM_LastError() { return OGGM_State.error; }

function OGGM_Poll() {
    if (OGGM_State.head >= OGGM_State.queue.length) return "";
    var event = OGGM_State.queue[OGGM_State.head];
    OGGM_State.queue[OGGM_State.head++] = null;
    if (OGGM_State.head === OGGM_State.queue.length) {
        OGGM_State.queue = [];
        OGGM_State.head = 0;
    } else if (OGGM_State.head * 2 >= OGGM_State.queue.length) {
        OGGM_State.queue = OGGM_State.queue.slice(OGGM_State.head);
        OGGM_State.head = 0;
    }
    return JSON.stringify(event);
}

function OGGM_Request(operation, args) {
    if (!OGGM_State.bridge) { OGGM_Unavailable(); return -1; }
    return OGGM_State.bridge.request(operation, args);
}

function OGGM_Env() {
    if (!OGGM_State.bridge) { OGGM_Unavailable(); return "null"; }
    return OGGM_State.bridge.env();
}

function OGGM_Player() {
    if (!OGGM_State.bridge) { OGGM_Unavailable(); return "null"; }
    return OGGM_State.bridge.player();
}

function OGGM_Ready() {
    if (!OGGM_State.bridge) { OGGM_Unavailable(); return 0; }
    OGGM_State.bridge.ready();
    return 1;
}
