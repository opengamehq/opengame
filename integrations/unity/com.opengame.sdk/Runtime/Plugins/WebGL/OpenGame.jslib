mergeInto(LibraryManager.library, {
  $OGInterop__deps: ['$lengthBytesUTF8', '$stringToUTF8', '$UTF8ToString', 'malloc', 'free'],
  $OGInterop: {
    bridge: function () { return globalThis.OpenGame && globalThis.OpenGame.bridge; },
    string: function (value) {
      var length = lengthBytesUTF8(value) + 1;
      var pointer = _malloc(length);
      stringToUTF8(value, pointer, length);
      return pointer;
    }
  },
  OG_Available__deps: ['$OGInterop'],
  OG_Available: function () { return OGInterop.bridge() ? 1 : 0; },
  OG_SetHandler__deps: ['$OGInterop'],
  OG_SetHandler: function (callback) {
    var bridge = OGInterop.bridge();
    if (!bridge) return;
    bridge.setHandler(function (kind, id, name, json) {
      var k = 0, n = 0, j = 0;
      try {
        k = OGInterop.string(kind); n = OGInterop.string(name); j = OGInterop.string(json);
        {{{ makeDynCall('viiii', 'callback') }}}(k, id, n, j);
      } finally {
        if (k) _free(k); if (n) _free(n); if (j) _free(j);
      }
    });
  },
  OG_ClearHandler__deps: ['$OGInterop'],
  OG_ClearHandler: function () { var bridge = OGInterop.bridge(); if (bridge) bridge.setHandler(null); },
  OG_Request__deps: ['$OGInterop'],
  OG_Request: function (operation, json) { var bridge = OGInterop.bridge(); return bridge ? bridge.request(UTF8ToString(operation), UTF8ToString(json)) : 0; },
  OG_Env__deps: ['$OGInterop'],
  OG_Env: function () { var bridge = OGInterop.bridge(); return bridge ? OGInterop.string(bridge.env()) : 0; },
  OG_Player__deps: ['$OGInterop'],
  OG_Player: function () { var bridge = OGInterop.bridge(); return bridge ? OGInterop.string(bridge.player()) : 0; },
  OG_Ready__deps: ['$OGInterop'],
  OG_Ready: function () { var bridge = OGInterop.bridge(); if (bridge) bridge.ready(); },
  OG_Free__deps: ['free'],
  OG_Free: function (pointer) { if (pointer) _free(pointer); }
});
