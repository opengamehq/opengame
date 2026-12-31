#include "opengame.h"
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(__EMSCRIPTEN__)
#include <emscripten/emscripten.h>
#define OG_EXPORT EMSCRIPTEN_KEEPALIVE
#define OG_IMPORT(name)
#elif defined(__wasm__)
#define OG_EXPORT __attribute__((visibility("default")))
#define OG_IMPORT(name) __attribute__((import_module("opengame"), import_name(name)))
#else
#define OG_EXPORT
#define OG_IMPORT(name)
#endif

#ifdef __cplusplus
extern "C" {
#endif
extern int og_bridge_attach(void) OG_IMPORT("og_bridge_attach");
extern void og_bridge_detach(void) OG_IMPORT("og_bridge_detach");
extern void og_bridge_cancel(uint32_t) OG_IMPORT("og_bridge_cancel");
extern uint32_t og_bridge_request(const char *, size_t, const char *, size_t) OG_IMPORT("og_bridge_request");
extern void og_bridge_ready(void) OG_IMPORT("og_bridge_ready");
extern char *og_bridge_snapshot(int kind) OG_IMPORT("og_bridge_snapshot");
#ifdef __cplusplus
}
#endif

typedef struct pending {
    uint32_t id;
    og_handler callback;
    void *user;
    struct pending *next;
} pending;
static pending *requests;
static og_handler event_handler;
static void *event_user;
static int connected;
static uint64_t connection_generation;

OG_EXPORT void *og_alloc(size_t size) { return malloc(size); }
OG_EXPORT void og_free(void *ptr, size_t size) { (void)size; free(ptr); }
void og_free_json(char *json) { if (json) og_free(json, strlen(json) + 1); }
OG_EXPORT void og_dispatch(int kind, uint32_t id, const char *name, size_t name_len,
    const char *json, size_t json_len) {
    if (kind == OG_RESULT) {
        pending **at = &requests;
        while (*at && (*at)->id != id) at = &(*at)->next;
        if (*at) {
            pending *done = *at;
            og_handler callback = done->callback;
            void *user = done->user;
            *at = done->next;
            free(done); /* Remove before user code can re-enter or disconnect. */
            if (callback) callback(kind, id, name, name_len, json, json_len, user);
        }
    } else if (connected && event_handler) {
        event_handler(kind, id, name, name_len, json, json_len, event_user);
    }
}
int og_connect(og_handler handler, void *user) {
    if (connected) return 0;
    connection_generation++;
    event_handler = handler;
    event_user = user;
    connected = 1; /* The bridge replays current state during attach. */
    if (!og_bridge_attach()) { connected = 0; event_handler = NULL; event_user = NULL; }
    return connected;
}
void og_disconnect(void) {
    pending *cancelled = requests;
    connection_generation++;
    requests = NULL;
    connected = 0;
    event_handler = NULL;
    event_user = NULL;
    og_bridge_detach();
    while (cancelled) {
        pending *next = cancelled->next;
        const char *json = "{\"ok\":false,\"error\":\"adapter_disposed\"}";
        if (cancelled->callback) cancelled->callback(OG_RESULT, cancelled->id, "cancelled", 9,
            json, strlen(json), cancelled->user);
        free(cancelled);
        cancelled = next;
    }
}
int og_cancel(og_request_id id) {
    pending **at = &requests;
    while (*at && (*at)->id != id) at = &(*at)->next;
    if (!*at) return 0;
    pending *item = *at;
    *at = item->next;
    og_bridge_cancel(id);
    if (item->callback) {
        const char *json = "{\"ok\":false,\"error\":\"request_cancelled\"}";
        item->callback(OG_RESULT, id, "cancelled", 9, json, strlen(json), item->user);
    }
    free(item);
    return 1;
}
static int valid_utf8(const unsigned char *at);
og_request_id og_request(const char *op, const char *args, og_handler callback, void *user) {
    pending *item;
    uint32_t id;
    uint64_t generation = connection_generation;
    /* The bridge's decoder throws through Wasm on bytes that are not UTF-8, after this
       has allocated the request, so a game passing Latin-1 JSON leaked one per call. */
    if (!connected || !op || !args || !valid_utf8((const unsigned char *)op) || !valid_utf8((const unsigned char *)args)) return 0;
    item = (pending *)malloc(sizeof(pending));
    if (!item) return 0;
    id = og_bridge_request(op, strlen(op), args, strlen(args));
    /* An event delivered while the bridge handles this call can dispose and
       reconnect, so a boolean alone cannot identify this invocation's
       connection. A zero id transfers no callback ownership. */
    if (!id || !connected || generation != connection_generation) { free(item); return 0; }
    item->id = id; item->callback = callback; item->user = user;
    item->next = requests; requests = item;
    return id;
}
void og_ready(void) { if (connected) og_bridge_ready(); }
#if defined(__EMSCRIPTEN__)
/* opengame.js calls this to run an og_saves_mount callback; nothing else should. */
OG_EXPORT void og_saves_done(og_saves_callback done, int ok, void *user) { if (done) done(ok, user); }
#endif
char *og_env_json(void) { return og_bridge_snapshot(0); }
char *og_player_json(void) { return og_bridge_snapshot(1); }
/* Whether text is UTF-8 as the bridge's decoder accepts it (TextDecoder, fatal): no
 * stray continuation bytes, overlong forms, surrogates or code points past U+10FFFF.
 * The decoder throws through Wasm on anything else, which unwinds the caller's C frames
 * mid-call, so a Latin-1 name has to be refused here, as a 0, before it gets there. */
static int valid_utf8(const unsigned char *at) {
    while (*at) {
        unsigned char lead = *at++;
        int more;
        unsigned int point, least;
        if (lead < 0x80) continue;
        if (lead >= 0xc2 && lead <= 0xdf) { more = 1; point = lead & 0x1f; least = 0x80; }
        else if (lead >= 0xe0 && lead <= 0xef) { more = 2; point = lead & 0x0f; least = 0x800; }
        else if (lead >= 0xf0 && lead <= 0xf4) { more = 3; point = lead & 0x07; least = 0x10000; }
        else return 0;
        while (more--) {
            if ((*at & 0xc0) != 0x80) return 0; /* Also stops at the terminating NUL. */
            point = (point << 6) | (*at++ & 0x3f);
        }
        if (point < least || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return 0;
    }
    return 1;
}
/* A JSON string literal for text, quotes included, or NULL. Escapes what JSON requires
 * and passes every other byte through, so UTF-8 arrives as written. */
static char *quoted(const char *text) {
    static const char hex[] = "0123456789abcdef";
    const unsigned char *at;
    size_t size = 3;
    char *out, *end;
    if (!text || !valid_utf8((const unsigned char *)text)) return NULL;
    for (at = (const unsigned char *)text; *at; at++) size += *at == '"' || *at == '\\' ? 2 : *at < 0x20 ? 6 : 1;
    out = end = (char *)malloc(size);
    if (!out) return NULL;
    *end++ = '"';
    for (at = (const unsigned char *)text; *at; at++) {
        if (*at == '"' || *at == '\\') { *end++ = '\\'; *end++ = (char)*at; }
        else if (*at < 0x20) { memcpy(end, "\\u00", 4); end += 4; *end++ = hex[*at >> 4]; *end++ = hex[*at & 15]; }
        else *end++ = (char)*at;
    }
    *end++ = '"';
    *end = '\0';
    return out;
}
/* Formats the arguments, requests, and frees them. og_request copies its inputs. */
static og_request_id formatted(const char *op, og_handler callback, void *user, const char *format, ...) {
    va_list args;
    int size;
    char *json;
    og_request_id id;
    if (!connected) return 0;
    va_start(args, format);
    size = vsnprintf(NULL, 0, format, args);
    va_end(args);
    if (size < 0 || !(json = (char *)malloc((size_t)size + 1))) return 0;
    va_start(args, format);
    vsnprintf(json, (size_t)size + 1, format, args);
    va_end(args);
    id = og_request(op, json, callback, user);
    free(json);
    return id;
}
og_request_id og_init(og_handler callback, void *user) { return og_request("init", "{}", callback, user); }
og_request_id og_track(const char *event, const char *props_json, og_handler callback, void *user) {
    char *name = quoted(event);
    og_request_id id = !name ? 0 : props_json
        ? formatted("track", callback, user, "{\"name\":%s,\"props\":%s}", name, props_json)
        : formatted("track", callback, user, "{\"name\":%s}", name);
    free(name);
    return id;
}
og_request_id og_board_submit(const char *board, double score, og_handler callback, void *user) {
    char *key;
    og_request_id id;
    if (!isfinite(score) || !(key = quoted(board))) return 0;
    id = formatted("board.submit", callback, user, "{\"key\":%s,\"score\":%.17g}", key, score);
    free(key);
    return id;
}
og_request_id og_board_top(const char *board, int limit, og_handler callback, void *user) {
    char *key = quoted(board);
    og_request_id id = !key ? 0 : limit > 0
        ? formatted("board.top", callback, user, "{\"key\":%s,\"limit\":%d}", key, limit)
        : formatted("board.top", callback, user, "{\"key\":%s}", key);
    free(key);
    return id;
}
og_request_id og_achievement_unlock(const char *achievement, og_handler callback, void *user) {
    char *id_json = quoted(achievement);
    og_request_id id = id_json ? formatted("achievements.unlock", callback, user, "{\"id\":%s}", id_json) : 0;
    free(id_json);
    return id;
}
og_request_id og_fullscreen(og_handler callback, void *user) { return og_request("fullscreen", "{}", callback, user); }
/* The arguments every save call has, and what one adds. `extra` is written as it is. A version below
 * 1 is left out, and the slot keeps the one it was loaded or saved with. */
static og_request_id saving(const char *op, const char *slot, int version, const char *label, const char *extra, og_handler callback, void *user) {
    char *name = quoted(slot), *words = label ? quoted(label) : NULL, format[32] = "";
    og_request_id id;
    if (version > 0) snprintf(format, sizeof format, ",\"version\":%d", version);
    id = !name || (label && !words) ? 0
        : formatted(op, callback, user, "{\"slot\":%s%s%s%s%s}", name, format,
            words ? ",\"label\":" : "", words ? words : "", extra ? extra : "");
    free(name);
    free(words);
    return id;
}
og_request_id og_save_load(const char *slot, int version, og_handler callback, void *user) { return saving("saves.load", slot, version, NULL, NULL, callback, user); }
og_request_id og_save_store(const char *slot, int version, const char *data_json, const char *label, og_handler callback, void *user) {
    static const char field[] = ",\"data\":";
    size_t size = data_json ? strlen(data_json) : 0;
    char *extra;
    og_request_id id;
    if (!size || !(extra = (char *)malloc(sizeof field + size))) return 0;
    memcpy(extra, field, sizeof field - 1);
    memcpy(extra + sizeof field - 1, data_json, size + 1);
    id = saving("saves.save", slot, version, label, extra, callback, user);
    free(extra);
    return id;
}
og_request_id og_save_store_bytes(const char *slot, int version, const void *bytes, size_t size, const char *label, og_handler callback, void *user) {
    static const char field[] = ",\"base64\":\"", letters[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const unsigned char *at = (const unsigned char *)bytes;
    char *extra, *end;
    size_t i;
    og_request_id id;
    if (!bytes || !size || size > ((size_t)-1) / 2 || !(extra = (char *)malloc(sizeof field + (size + 2) / 3 * 4 + 1))) return 0;
    memcpy(extra, field, sizeof field - 1);
    end = extra + sizeof field - 1;
    for (i = 0; i < size; i += 3) {
        unsigned int three = (unsigned int)at[i] << 16 | (i + 1 < size ? (unsigned int)at[i + 1] << 8 : 0) | (i + 2 < size ? at[i + 2] : 0);
        *end++ = letters[three >> 18];
        *end++ = letters[three >> 12 & 63];
        *end++ = i + 1 < size ? letters[three >> 6 & 63] : '=';
        *end++ = i + 2 < size ? letters[three & 63] : '=';
    }
    *end++ = '"';
    *end = '\0';
    id = saving("saves.save", slot, version, label, extra, callback, user);
    free(extra);
    return id;
}
og_request_id og_save_flush(const char *slot, og_handler callback, void *user) { return saving("saves.flush", slot, 0, NULL, NULL, callback, user); }
og_request_id og_save_clear(const char *slot, og_handler callback, void *user) { return saving("saves.clear", slot, 0, NULL, NULL, callback, user); }
og_request_id og_save_watch(const char *slot, og_handler callback, void *user) { return saving("saves.watch", slot, 0, NULL, NULL, callback, user); }
og_request_id og_stat(const char *op, const char *key, double value, og_handler callback, void *user) {
    static const char *ops[][2] = { { "add", "stats.add" }, { "max", "stats.max" }, { "min", "stats.min" }, { "set", "stats.set" } };
    char *name;
    og_request_id id = 0;
    size_t i;
    if (!op || !isfinite(value) || !(name = quoted(key))) return 0;
    for (i = 0; i < sizeof ops / sizeof *ops; i++)
        if (!strcmp(op, ops[i][0])) id = formatted(ops[i][1], callback, user, "{\"key\":%s,\"value\":%.17g}", name, value);
    free(name);
    return id;
}
og_request_id og_stats_get(og_handler callback, void *user) { return og_request("stats.get", "{}", callback, user); }
og_request_id og_stats_watch(og_handler callback, void *user) { return og_request("stats.watch", "{}", callback, user); }
