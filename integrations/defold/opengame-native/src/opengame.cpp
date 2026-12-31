#include <dmsdk/sdk.h>
#include <assert.h>
#include <string.h>
#include <vector>

#if defined(DM_PLATFORM_HTML5)
#include <emscripten.h>

// Events are copied in JavaScript and polled from Lua's update. Calling Lua from
// a Promise would run outside the script instance that owns its game objects.
EM_JS(int, OGAttach, (), {
    if (Module['__opengameDefold']) return 0;
    var bridge = globalThis.OpenGame && globalThis.OpenGame.bridge;
    if (!bridge) return 0;
    var state = { bridge: bridge, queue: [], current: null,
        encoder: new TextEncoder(), decoder: new TextDecoder(), text: null };
    Module['__opengameDefold'] = state;
    bridge.setHandler(function(kind, id, name, json) {
        if (Module['__opengameDefold'] !== state) return;
        state.queue.push({ kind: kind, id: id, name: name, json: json });
    });
    return 1;
});

EM_JS(int, OGRequest, (const char* op, int op_size, const char* args, int args_size), {
    var state = Module['__opengameDefold'];
    if (!state) return 0;
    var name = state.decoder.decode(HEAPU8.subarray(op >>> 0, (op >>> 0) + op_size));
    var json = state.decoder.decode(HEAPU8.subarray(args >>> 0, (args >>> 0) + args_size));
    return state.bridge.request(name, json);
});

EM_JS(int, OGPop, (), {
    var state = Module['__opengameDefold'];
    if (!state || !state.queue.length) return 0;
    state.current = state.queue.shift();
    var item = state.current;
    item.text = state.encoder.encode(JSON.stringify({ kind: item.kind, id: item.id, name: item.name, json: item.json }));
    return item.text.length;
});

EM_JS(void, OGCopyText, (void* ptr, int current), {
    var state = Module['__opengameDefold'];
    HEAPU8.set(current ? state.current.text : state.text, ptr >>> 0);
    if (!current) state.text = null;
});

EM_JS(void, OGReleaseEvent, (), {
    var state = Module['__opengameDefold'];
    if (state) state.current = null;
});

EM_JS(int, OGRead, (int which), {
    var state = Module['__opengameDefold'];
    if (!state) return -1;
    state.text = state.encoder.encode(which === 0 ? state.bridge.env() : state.bridge.player());
    return state.text.length;
});

EM_JS(void, OGReady, (), {
    var state = Module['__opengameDefold'];
    if (state) state.bridge.ready();
});

EM_JS(void, OGDetach, (), {
    var state = Module['__opengameDefold'];
    if (!state) return;
    // Changing the handler generation drops every result still in flight, so a
    // request that resolves after detach never reaches a finalized Lua state.
    state.bridge.setHandler(null);
    delete Module['__opengameDefold'];
});
// Allocate on the C++ side, then read the current heap in JS. Memory growth
// during vector allocation cannot invalidate the browser-owned encoded text.
static int PushText(lua_State* L, int length, int current = 0) {
    if (length < 0) {
        lua_pushliteral(L, "{\"ok\":false,\"error\":\"unavailable\"}");
        return 1;
    }
    std::vector<char> text(length > 0 ? length : 1);
    OGCopyText(&text[0], current);
    lua_pushlstring(L, &text[0], length);
    return 1;
}
#endif

static int Attach(lua_State* L) {
#if defined(DM_PLATFORM_HTML5)
    lua_pushboolean(L, OGAttach());
#else
    lua_pushboolean(L, 0);
#endif
    return 1;
}

static int Request(lua_State* L) {
    size_t op_size = 0, args_size = 0;
    const char* op = luaL_checklstring(L, 1, &op_size);
    const char* args = luaL_checklstring(L, 2, &args_size);
#if defined(DM_PLATFORM_HTML5)
    if (op_size > 2147483647u || args_size > 2147483647u) return luaL_error(L, "OpenGame arguments exceed native range");
    lua_pushnumber(L, OGRequest(op, (int)op_size, args, (int)args_size));
#else
    (void)op; (void)args;
    lua_pushnumber(L, 0);
#endif
    return 1;
}

static int Poll(lua_State* L) {
#if defined(DM_PLATFORM_HTML5)
    int length = OGPop();
    if (!length) { lua_pushnil(L); return 1; }
    PushText(L, length, 1);
    OGReleaseEvent();
    return 1;
#else
    lua_pushnil(L);
    return 1;
#endif
}

static int Read(lua_State* L) {
#if defined(DM_PLATFORM_HTML5)
    return PushText(L, OGRead((int)luaL_checkinteger(L, 1)));
#else
    lua_pushliteral(L, "{\"ok\":false,\"error\":\"unavailable\"}");
    return 1;
#endif
}

static int Ready(lua_State* L) {
#if defined(DM_PLATFORM_HTML5)
    OGReady();
#endif
    return 0;
}
static int Detach(lua_State* L) {
#if defined(DM_PLATFORM_HTML5)
    OGDetach();
#endif
    return 0;
}

static const luaL_reg ModuleMethods[] = {
    {"attach", Attach}, {"request", Request}, {"poll", Poll}, {"read", Read},
    {"ready", Ready}, {"detach", Detach}, {0, 0}
};

static dmExtension::Result Initialize(dmExtension::Params* params) {
    lua_State* L = params->m_L;
    int top = lua_gettop(L);
    luaL_register(L, "opengame_native", ModuleMethods);
    lua_pop(L, 1);
    assert(top == lua_gettop(L));
    return dmExtension::RESULT_OK;
}

static dmExtension::Result Finalize(dmExtension::Params* params) {
#if defined(DM_PLATFORM_HTML5)
    OGDetach();
#endif
    return dmExtension::RESULT_OK;
}

DM_DECLARE_EXTENSION(OpenGame, "OpenGame", 0, 0, Initialize, 0, 0, Finalize)
