#ifndef OPENGAME_H
#define OPENGAME_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

typedef uint32_t og_request_id;
/* name/json are NUL terminated as a convenience; lengths exclude that NUL.
 * Both buffers are borrowed until the callback returns. */
typedef void (*og_handler)(int kind, og_request_id id, const char *name, size_t name_len,
    const char *json, size_t json_len, void *user);
enum { OG_RESULT = 0, OG_EVENT = 1 };
/* Call on the browser main lane. Returns 0 when the page has no SDK, when the package is
 * already connected, or when it cannot attach. */
int og_connect(og_handler events, void *user);
/* Cancels pending callbacks once with adapter_disposed. */
void og_disconnect(void);
/* Cancels delivery once; the core's later result is dropped. */
int og_cancel(og_request_id id);
/* NULL callback is allowed. Returns 0 on adapter/memory failure or synchronous disposal; no callback then.
 * Success delivers exactly one result, after this function has returned. */
og_request_id og_request(const char *operation, const char *args_json, og_handler callback, void *user);
void og_ready(void);
/* Returned JSON is owned by the caller. Release it with og_free_json(). */
char *og_env_json(void);
char *og_player_json(void);
void og_free_json(char *json);

/* Shorthand for the requests most games make, so a game need not write JSON for them.
 * Each builds the arguments, escaping every string, and calls og_request with them, so
 * the return value and the callback follow og_request's rules exactly: 0 when the page
 * has no SDK or the adapter is not connected, and then no callback. A string that is not
 * valid UTF-8 also returns 0. props_json, when not NULL, is a JSON object written by the
 * caller and passed through unchecked, so it must be UTF-8 too. */
og_request_id og_init(og_handler callback, void *user);
og_request_id og_track(const char *event, const char *props_json, og_handler callback, void *user);
/* score must be finite; returns 0 otherwise. */
og_request_id og_board_submit(const char *board, double score, og_handler callback, void *user);
/* limit <= 0 asks for the service's default. */
og_request_id og_board_top(const char *board, int limit, og_handler callback, void *user);
og_request_id og_achievement_unlock(const char *id, og_handler callback, void *user);
/* Call while handling the player's press or key: the page needs that gesture. A game
 * that calls its engine's own fullscreen (SDL, emscripten_request_fullscreen) gets the
 * same result on OpenGame without this. */
og_request_id og_fullscreen(og_handler callback, void *user);

/* Cloud saves. The slot is a name such as "main". data_json is any JSON value and is passed through
 * unchecked, as props_json is; og_save_store_bytes takes any bytes instead. label may be NULL and is
 * text for a load screen of your own. version is the number of your own save format,
 * from 1: raise it when the shape changes. The result of a load is null, or an object whose "data"
 * (or "base64", for bytes) is the save and whose "version" is the one that wrote it.
 *
 * og_save_watch says that this game reads the "saveReplaced" event for the slot, {slot, save}. Without
 * it the page starts the game again when another save takes this one's place. */
og_request_id og_save_load(const char *slot, int version, og_handler callback, void *user);
og_request_id og_save_store(const char *slot, int version, const char *data_json, const char *label, og_handler callback, void *user);
og_request_id og_save_store_bytes(const char *slot, int version, const void *bytes, size_t size, const char *label, og_handler callback, void *user);
og_request_id og_save_flush(const char *slot, og_handler callback, void *user);
og_request_id og_save_clear(const char *slot, og_handler callback, void *user);
og_request_id og_save_watch(const char *slot, og_handler callback, void *user);
/* Stats declared in opengame.json. op is "add", "max", "min" or "set", as the stat is declared.
 * value must be finite; returns 0 otherwise. */
og_request_id og_stat(const char *op, const char *key, double value, og_handler callback, void *user);
og_request_id og_stats_get(og_handler callback, void *user);
/* Call once, after og_init or your own "init" request: the first call to reach the SDK starts it, and the
 * options of a later init are ignored. The event handler then gets "statsChanged", {"stats":{"xp":45}}, once they
 * are read, and again whenever one changes: here, on another device or because your server changed it. */
og_request_id og_stats_watch(og_handler callback, void *user);

/* Saves, Emscripten only: link with -lidbfs.js. The folder lives in IndexedDB on the
 * game's own origin, so it survives reloads and new versions of the game.
 *
 * og_saves_mount creates and mounts `path` (for example "/save") and reads what was
 * stored. done(ok, user) runs once, later, on the browser main thread: read saves only
 * after it, because the read replaces whatever the folder held. ok is 0 when IndexedDB
 * was unavailable or failed, and then nothing is ever written, so the stored saves are
 * kept. Returns 0, with no callback, when it did not start: already mounted, no IDBFS
 * linked, or an unusable path.
 *
 * og_saves_flush asks for the folder to be written to IndexedDB. The rule: call it after
 * closing every file you want kept. Calls close together become one write, and a write
 * still pending runs at once when the page is hidden or closed, unless another write is
 * still running then, in which case it follows that one and a closing tab may not wait for
 * it. A file that is still open when the tab goes away may not be kept. */
typedef void (*og_saves_callback)(int ok, void *user);
int og_saves_mount(const char *path, og_saves_callback done, void *user);
void og_saves_flush(void);

/* Loader ABI; export these for compatible raw-Wasm loaders. */
void *og_alloc(size_t size);
void og_free(void *ptr, size_t size);
void og_dispatch(int kind, uint32_t id, const char *name, size_t name_len,
    const char *json, size_t json_len);
#ifdef __cplusplus
}
#endif
#endif
