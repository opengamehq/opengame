/* A small SDL2 game built the way a native engine or a decomp is: SDL for the window,
 * input and sound, OpenGL ES 2 (WebGL) for drawing, a save file on disk, and the
 * OpenGame adapter for the platform. It is the end-to-end proof for this package, so it
 * does what such games do and nothing OpenGame-specific beyond the adapter calls:
 *
 * - opens its audio device while booting, before anybody presses anything;
 * - asks SDL for fullscreen on F or on a click in the top-right corner;
 * - keeps a save in /save/state.txt, mounted from IndexedDB with og_saves_mount, and
 *   calls og_saves_flush after every write;
 * - reports ready after the first frame it drew, and plays on without the SDK.
 *
 * Build: integrations/c/build-game.sh. Arrow keys or a click move the square. */
#include <SDL2/SDL.h>
#include <GLES2/gl2.h>
#include <emscripten.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include "opengame.h"

static SDL_Window *window;
static GLuint program;
static GLint u_rect, u_colour;
static float player_x = 300, player_y = 180;
static int boots, presses, loaded, connected, ready_sent, frames, fullscreen_asked;
static double beep_until;
static double phase;

/* The save is two numbers in a text file, so a person can read it in devtools. */
static void save(void) {
    FILE *file = fopen("/save/state.txt", "w");
    if (!file) return;
    fprintf(file, "%d %d\n", boots, presses);
    fclose(file);
    og_saves_flush(); /* After closing the file, every time: the rule in opengame.h. */
}

static void on_saves(int ok, void *user) {
    (void)user;
    FILE *file = fopen("/save/state.txt", "r");
    if (file) {
        if (fscanf(file, "%d %d", &boots, &presses) != 2) boots = presses = 0;
        fclose(file);
    }
    boots++;
    loaded = ok ? 1 : -1;
    save();
}

static void on_platform(int kind, og_request_id id, const char *name, size_t name_len,
    const char *json, size_t json_len, void *user) {
    (void)kind; (void)id; (void)name_len; (void)json_len; (void)user;
    if (kind == OG_RESULT && strcmp(name, "init") == 0 && strncmp(json, "{\"ok\":true", 10) == 0) connected = 2;
}

/* SDL calls this from its ScriptProcessor, which runs only once the AudioContext does. */
static void audio(void *user, Uint8 *stream, int length) {
    (void)user;
    float *out = (float *)stream;
    int samples = length / (int)sizeof(float);
    double now = SDL_GetTicks() / 1000.0;
    for (int i = 0; i < samples; i++) {
        out[i] = now < beep_until ? (float)(0.2 * sin(phase)) : 0.0f;
        phase += 2 * M_PI * 660 / 48000;
    }
}

static GLuint shader(GLenum type, const char *source) {
    GLuint made = glCreateShader(type);
    glShaderSource(made, 1, &source, NULL);
    glCompileShader(made);
    GLint ok = 0;
    glGetShaderiv(made, GL_COMPILE_STATUS, &ok);
    if (!ok) { char log[512]; glGetShaderInfoLog(made, sizeof log, NULL, log); printf("shader: %s\n", log); }
    return made;
}

static void rect(float x, float y, float w, float h, float r, float g, float b) {
    glUniform4f(u_rect, x, y, w, h);
    glUniform3f(u_colour, r, g, b);
    glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
}

static void press(void) {
    presses++;
    beep_until = SDL_GetTicks() / 1000.0 + 0.15;
    if (loaded == 1) save();
}

/* What the game knows, where a test or a person in devtools can read it. */
EM_JS(void, report, (int frames, int boots, int presses, int loaded, int connected, int ready, int fullscreen), {
    const audio = Module.SDL2 && Module.SDL2.audioContext;
    Module.game = { frames, boots, presses, loaded, connected, ready, fullscreenAsked: fullscreen, audio: audio ? audio.state : 'none' };
});

static void frame(void) {
    SDL_Event event;
    while (SDL_PollEvent(&event)) {
        if (event.type == SDL_KEYDOWN) {
            SDL_Keycode key = event.key.keysym.sym;
            if (key == SDLK_LEFT) player_x -= 20;
            else if (key == SDLK_RIGHT) player_x += 20;
            else if (key == SDLK_UP) player_y -= 20;
            else if (key == SDLK_DOWN) player_y += 20;
            else if (key == SDLK_f) { fullscreen_asked++; SDL_SetWindowFullscreen(window, SDL_WINDOW_FULLSCREEN_DESKTOP); }
            press();
        } else if (event.type == SDL_MOUSEBUTTONDOWN) {
            if (event.button.x > 580 && event.button.y < 60) { fullscreen_asked++; SDL_SetWindowFullscreen(window, SDL_WINDOW_FULLSCREEN_DESKTOP); }
            else { player_x = (float)event.button.x - 20; player_y = (float)event.button.y - 20; }
            press();
        }
    }
    double t = SDL_GetTicks() / 1000.0;
    /* The drawing buffer, not the window's starting size: SDL resizes the canvas for
       fullscreen, and the game stretches its 640 by 400 field to fill it. */
    int width, height;
    SDL_GL_GetDrawableSize(window, &width, &height);
    glViewport(0, 0, width, height);
    glClearColor(0.09f, 0.10f, 0.11f, 1);
    glClear(GL_COLOR_BUFFER_BIT);
    /* A moving band, so two screenshots of a live game differ. */
    rect((float)(fmod(t * 120, 680) - 40), 0, 40, 400, 0.15f, 0.17f, 0.22f);
    rect(player_x, player_y, 40, 40, 0.94f, 0.75f, 0.33f);
    /* Boots in blue, presses in green: the save, drawn. */
    for (int i = 0; i < boots && i < 30; i++) rect(20 + i * 20.0f, 20, 14, 14, 0.0f, 0.33f, 1.0f);
    for (int i = 0; i < presses && i < 30; i++) rect(20 + i * 20.0f, 44, 14, 14, 0.3f, 0.8f, 0.4f);
    rect(590, 10, 40, 40, 0.8f, 0.8f, 0.8f); /* the fullscreen corner */
    frames++;
    if (!ready_sent && connected == 2) { ready_sent = 1; og_ready(); }
    report(frames, boots, presses, loaded, connected, ready_sent, fullscreen_asked);
}

int main(void) {
    if (SDL_Init(SDL_INIT_VIDEO | SDL_INIT_AUDIO) != 0) { printf("SDL: %s\n", SDL_GetError()); return 1; }
    SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 2);
    window = SDL_CreateWindow("OpenGame C", 0, 0, 640, 400, SDL_WINDOW_OPENGL);
    SDL_GL_CreateContext(window);
    program = glCreateProgram();
    glAttachShader(program, shader(GL_VERTEX_SHADER,
        "attribute vec2 corner; uniform vec4 rect;"
        "void main() { vec2 p = rect.xy + corner * rect.zw;"
        " gl_Position = vec4(p.x / 320.0 - 1.0, 1.0 - p.y / 200.0, 0.0, 1.0); }"));
    glAttachShader(program, shader(GL_FRAGMENT_SHADER,
        "precision mediump float; uniform vec3 colour;"
        "void main() { gl_FragColor = vec4(colour, 1.0); }"));
    glBindAttribLocation(program, 0, "corner");
    glLinkProgram(program);
    GLint linked = 0;
    glGetProgramiv(program, GL_LINK_STATUS, &linked);
    if (!linked) { char log[512]; glGetProgramInfoLog(program, sizeof log, NULL, log); printf("program: %s\n", log); }
    glUseProgram(program);
    u_rect = glGetUniformLocation(program, "rect");
    u_colour = glGetUniformLocation(program, "colour");
    static const float corners[] = {0, 0, 1, 0, 0, 1, 1, 1};
    GLuint buffer;
    glGenBuffers(1, &buffer);
    glBindBuffer(GL_ARRAY_BUFFER, buffer);
    glBufferData(GL_ARRAY_BUFFER, sizeof corners, corners, GL_STATIC_DRAW);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 0, 0);

    /* Opened while booting, as engines do. The browser starts its context suspended. */
    SDL_AudioSpec want = {0}, have;
    want.freq = 48000; want.format = AUDIO_F32; want.channels = 1; want.samples = 1024; want.callback = audio;
    SDL_AudioDeviceID device = SDL_OpenAudioDevice(NULL, 0, &want, &have, 0);
    if (device) SDL_PauseAudioDevice(device, 0);

    if (!og_saves_mount("/save", on_saves, NULL)) loaded = -1;
    if (og_connect(NULL, NULL)) { connected = 1; og_init(on_platform, NULL); }
    emscripten_set_main_loop(frame, 0, 0);
    return 0;
}
