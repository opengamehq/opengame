// Copy into a single persistent controller's Create event.
persistent = true;
owns_opengame = opengame_connect();
og_initialized = false;
og_drawn = false;
og_ready_sent = false;
og_paused = false;
og_muted = false;
og_fullscreen = false;
og_environment = undefined;
og_player = undefined;
og_init_request = -1;
og_status = "OpenGame unavailable";
og_score = 0;

if (owns_opengame) {
    og_init_request = opengame_init();
    og_status = "Initializing OpenGame";
}
