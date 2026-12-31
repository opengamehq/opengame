#include "opengame.h"
#include <assert.h>
#include <stdlib.h>
#include <string.h>
static uint32_t next_id;
static int completed, cancelled, replayed;
static uint32_t reentrant_id;
static int dispose_during_request;
int og_bridge_attach(void) {
    og_dispatch(OG_EVENT, 0, "pause", 5, "false", 5);
    return 1;
}
void og_bridge_detach(void) {}
void og_bridge_cancel(uint32_t id) { (void)id; }
static char last_op[64], last_args[256];
uint32_t og_bridge_request(const char *op, size_t op_len, const char *args, size_t args_len) {
    assert(op && op_len && args && args_len);
    assert(op_len < sizeof last_op && args_len < sizeof last_args);
    memcpy(last_op, op, op_len); last_op[op_len] = 0;
    memcpy(last_args, args, args_len); last_args[args_len] = 0;
    uint32_t id = ++next_id;
    if (dispose_during_request) og_dispatch(OG_EVENT, 0, "pause", 5, "true", 4);
    return id;
}
void og_bridge_ready(void) {}
char *og_bridge_snapshot(int kind) {
    const char *text = kind ? "{\"handle\":null}" : "{\"connected\":true}";
    char *copy = (char *)og_alloc(strlen(text) + 1); strcpy(copy, text); return copy;
}
static void on_event(int kind, uint32_t id, const char *name, size_t name_len,
    const char *json, size_t json_len, void *user) {
    (void)id;(void)name;(void)name_len;(void)json;(void)json_len;(void)user;
    assert(kind == OG_EVENT); replayed++;
    if (dispose_during_request) {
        int reconnect = dispose_during_request == 2;
        dispose_during_request = 0;
        og_disconnect();
        if (reconnect) assert(og_connect(on_event, NULL) == 1);
    }
}
static void on_result(int kind, uint32_t id, const char *name, size_t name_len,
    const char *json, size_t json_len, void *user) {
    (void)name;(void)name_len;(void)json_len;(void)user;
    assert(kind == OG_RESULT);
    if (strstr(json, "adapter_disposed")) { cancelled++; return; }
    completed++;
    if (id == 1) reentrant_id = og_request("track", "{}", on_result, NULL);
}
/* The shorthand requests: the operation and the exact JSON each one sends. */
static void shorthand(void) {
    assert(og_track("level", NULL, NULL, NULL) == 0); /* Not connected: no request. */
    assert(og_connect(NULL, NULL) == 1);
    assert(og_init(NULL, NULL) && !strcmp(last_op, "init") && !strcmp(last_args, "{}"));
    assert(og_track("say \"hi\"\\\n\x01" "caf\xc3\xa9", NULL, NULL, NULL));
    /* Bytes that are not UTF-8 never reach the bridge, which would throw past the request. */
    assert(og_request("track", "{\"name\":\"caf\xe9" "\"}", NULL, NULL) == 0);
    assert(og_request("tr\xff" "ck", "{}", NULL, NULL) == 0);
    assert(og_track("level", "{\"where\":\"\xc0\xaf\"}", NULL, NULL) == 0);
    assert(!strcmp(last_op, "track") && !strcmp(last_args, "{\"name\":\"say \\\"hi\\\"\\\\\\u000a\\u0001caf" "\xc3\xa9\"}"));
    assert(og_track("level", "{\"n\":3}", NULL, NULL) && !strcmp(last_args, "{\"name\":\"level\",\"props\":{\"n\":3}}"));
    assert(og_board_submit("high", 1234.5, NULL, NULL) && !strcmp(last_op, "board.submit") && !strcmp(last_args, "{\"key\":\"high\",\"score\":1234.5}"));
    assert(og_board_submit("high", 0.1, NULL, NULL) && !strcmp(last_args, "{\"key\":\"high\",\"score\":0.10000000000000001}"));
    assert(og_board_submit("high", 1.0 / 0.0, NULL, NULL) == 0);
    assert(og_board_top("high", 10, NULL, NULL) && !strcmp(last_op, "board.top") && !strcmp(last_args, "{\"key\":\"high\",\"limit\":10}"));
    assert(og_board_top("high", 0, NULL, NULL) && !strcmp(last_args, "{\"key\":\"high\"}"));
    assert(og_achievement_unlock("first-win", NULL, NULL) && !strcmp(last_op, "achievements.unlock") && !strcmp(last_args, "{\"id\":\"first-win\"}"));
    assert(og_fullscreen(NULL, NULL) && !strcmp(last_op, "fullscreen") && !strcmp(last_args, "{}"));
    assert(og_save_load("main", 3, NULL, NULL) && !strcmp(last_op, "saves.load") && !strcmp(last_args, "{\"slot\":\"main\",\"version\":3}"));
    assert(og_save_store("main", 1, "{\"level\":3}", "World \"3\"", NULL, NULL) && !strcmp(last_op, "saves.save")
        && !strcmp(last_args, "{\"slot\":\"main\",\"version\":1,\"label\":\"World \\\"3\\\"\",\"data\":{\"level\":3}}"));
    assert(og_save_store("main", 1, "50%d", NULL, NULL, NULL) && !strcmp(last_args, "{\"slot\":\"main\",\"version\":1,\"data\":50%d}")); /* Not a format. */
    /* Bytes of each length past a multiple of three, zeroes included. */
    assert(og_save_store_bytes("main", 1, "\0\xff\n", 3, NULL, NULL, NULL) && !strcmp(last_args, "{\"slot\":\"main\",\"version\":1,\"base64\":\"AP8K\"}"));
    assert(og_save_store_bytes("main", 1, "\0\xff\n\a", 4, NULL, NULL, NULL) && strstr(last_args, "\"AP8KBw==\""));
    assert(og_save_store_bytes("main", 1, "\0\xff", 2, NULL, NULL, NULL) && strstr(last_args, "\"AP8=\""));
    assert(og_save_store_bytes("main", 1, "", 0, NULL, NULL, NULL) == 0 && og_save_store("main", 1, NULL, NULL, NULL, NULL) == 0);
    assert(og_save_store("main", 1, "1", "caf\xe9", NULL, NULL) == 0 && og_save_load(NULL, 1, NULL, NULL) == 0);
    assert(og_save_watch("main", NULL, NULL) && !strcmp(last_op, "saves.watch") && !strcmp(last_args, "{\"slot\":\"main\"}") && og_save_flush("main", NULL, NULL) && og_save_clear("main", NULL, NULL) && !strcmp(last_op, "saves.clear"));
    assert(og_stat("add", "xp", 120, NULL, NULL) && !strcmp(last_op, "stats.add") && !strcmp(last_args, "{\"key\":\"xp\",\"value\":120}"));
    assert(og_stat("times", "xp", 2, NULL, NULL) == 0 && og_stat("max", "xp", 0.0 / 0.0, NULL, NULL) == 0 && og_stat("max", NULL, 1, NULL, NULL) == 0);
    assert(og_stats_get(NULL, NULL) && !strcmp(last_op, "stats.get"));
    assert(og_stats_watch(NULL, NULL) && !strcmp(last_op, "stats.watch") && !strcmp(last_args, "{}"));
    assert(og_track(NULL, NULL, NULL, NULL) == 0 && og_board_top(NULL, 1, NULL, NULL) == 0);
    /* Not UTF-8: Latin-1, a lone continuation, an overlong slash, a surrogate, past U+10FFFF,
       and a sequence cut off by the end of the string. Each is a 0, never a request. */
    {
        static const char *bad[] = { "caf\xe9", "\x80", "\xc0\xaf", "\xed\xa0\x80", "\xf4\x90\x80\x80", "\xe2\x82" };
        uint32_t before = next_id;
        for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) {
            assert(og_track(bad[i], NULL, NULL, NULL) == 0);
            assert(og_achievement_unlock(bad[i], NULL, NULL) == 0);
        }
        assert(next_id == before);
        assert(og_track("\xf0\x9f\x8e\xae \xe2\x82\xac", NULL, NULL, NULL) != 0); /* a gamepad emoji and a euro sign */
    }
    og_disconnect();
}
int main(void) {
    shorthand();
    next_id = 0; replayed = 0;
    assert(og_connect(on_event, NULL) == 1 && replayed == 1);
    assert(og_request("init", "{}", on_result, NULL) == 1);
    uint32_t second = og_request("init", "{}", on_result, NULL);
    og_dispatch(OG_RESULT, second, "init", 4, "{\"ok\":true}", 11);
    og_dispatch(OG_RESULT, second, "init", 4, "{\"ok\":true}", 11);
    assert(completed == 1);
    og_dispatch(OG_RESULT, 1, "init", 4, "{\"ok\":true}", 11);
    assert(completed == 2 && reentrant_id == 3);
    char *env = og_env_json(); assert(strstr(env,"connected")); og_free_json(env);
    og_disconnect(); assert(cancelled == 1);
    og_dispatch(OG_RESULT, reentrant_id, "track", 5, "{\"ok\":true}", 11);
    assert(completed == 2);
    assert(og_request("init", "{}", on_result, NULL) == 0);
    assert(og_connect(on_event, NULL) == 1 && replayed == 2);
    dispose_during_request = 1;
    assert(og_request("track", "{}", on_result, NULL) == 0);
    assert(og_request("init", "{}", on_result, NULL) == 0);
    assert(og_connect(on_event, NULL) == 1);
    dispose_during_request = 2;
    assert(og_request("track", "{}", on_result, NULL) == 0);
    assert(og_request("init", "{}", on_result, NULL) != 0);
    og_disconnect();
    assert(cancelled == 2); /* Only the explicitly accepted request is owned. */
    return 0;
}
