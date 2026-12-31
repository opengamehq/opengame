#include "opengame.h"
#include <stdio.h>
static void result(int kind, og_request_id id, const char *name, size_t name_len,
    const char *json, size_t json_len, void *user) {
    (void)kind; (void)id; (void)name; (void)name_len; (void)user;
    printf("OpenGame: %.*s\n", (int)json_len, json);
    og_ready();
}
int main(void) {
    if (!og_connect(NULL, NULL)) { puts("Load opengame-global.js before the game."); return 1; }
    return og_request("init", "{}", result, NULL) ? 0 : 1;
}
