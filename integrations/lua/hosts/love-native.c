#include <stdlib.h>
#include <lua.h>
#include <lauxlib.h>
#ifdef __EMSCRIPTEN__
#include <emscripten.h>

static int push_owned(lua_State *L, char *value) {
    if (!value) return luaL_error(L, "OpenGame love.js host unavailable");
    lua_pushstring(L, value);
    free(value);
    return 1;
}
EM_JS(int, og_available, (), {
    // No `?.` here: the Emscripten of love.js reads this as older JavaScript.
    const host = globalThis.OpenGameLoveHost;
    return host && host.available() ? 1 : 0;
});
EM_JS(int, og_request, (const char *op, const char *json), {
    return globalThis.OpenGameLoveHost.request(UTF8ToString(op), UTF8ToString(json));
});
EM_JS(char *, og_read, (int operation), {
    const host = globalThis.OpenGameLoveHost;
    const value = operation === 0 ? host.env() : operation === 1 ? host.player() : host.poll();
    const length = lengthBytesUTF8(value) + 1;
    const pointer = _malloc(length);
    stringToUTF8(value, pointer, length);
    return pointer;
});
EM_JS(void, og_ready, (), { globalThis.OpenGameLoveHost.ready(); });
EM_JS(void, og_close, (), { globalThis.OpenGameLoveHost.close(); });
static int available(lua_State *L) { lua_pushboolean(L, og_available()); return 1; }
static int request(lua_State *L) { lua_pushinteger(L, og_request(luaL_checkstring(L, 1), luaL_checkstring(L, 2))); return 1; }
static int env(lua_State *L) { return push_owned(L, og_read(0)); }
static int player(lua_State *L) { return push_owned(L, og_read(1)); }
static int poll(lua_State *L) { return push_owned(L, og_read(2)); }
static int ready(lua_State *L) { (void)L; og_ready(); return 0; }
static int close_host(lua_State *L) { (void)L; og_close(); return 0; }
#else
static int available(lua_State *L) { lua_pushboolean(L, 0); return 1; }
static int unavailable(lua_State *L) { return luaL_error(L, "OpenGame is unavailable outside love.js"); }
#define request unavailable
#define env unavailable
#define player unavailable
#define poll unavailable
#define ready unavailable
#define close_host unavailable
#endif

int luaopen_opengame_love_native(lua_State *L) {
    static const luaL_Reg functions[] = {
        {"available", available}, {"request", request}, {"env", env},
        {"player", player}, {"poll", poll}, {"ready", ready}, {"close", close_host},
        {NULL, NULL}
    };
    luaL_register(L, "opengame_love_native", functions);
    return 1;
}

/* Call once from the runtime's Lua initialization before loading main.lua. */
void opengame_love_register(lua_State *L) {
    lua_getglobal(L, "package");
    lua_getfield(L, -1, "preload");
    lua_pushcfunction(L, luaopen_opengame_love_native);
    lua_setfield(L, -2, "opengame_love_native");
    lua_pop(L, 2);
}
