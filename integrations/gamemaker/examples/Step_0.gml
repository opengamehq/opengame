// Poll even while simulation is paused. Only the owning controller drains events.
if (!owns_opengame) exit;
var _event = opengame_poll();
while (!is_undefined(_event)) {
    var _value = _event.value;
    if (_event.kind == "result") {
        if (!_value.ok) {
            og_status = _value.error;
            if (variable_struct_exists(_value, "reason")) og_status = _value.reason;
        } else if (_event.id == og_init_request) {
            og_initialized = true;
            og_environment = _value.value;
            og_player = opengame_player();
            og_status = "OpenGame initialized";
            if (array_contains(og_environment.capabilities, "analytics")) {
                opengame_track("game_started", { mode: "example" });
            }
        } else if (_event.name == "board.submit" && _value.value.state != "ok") {
            // The service answered, and the score is not on the board.
            og_status = "Score not accepted";
        } else {
            // Board, track and achievement results can all be routed by request ID.
            og_status = _event.name + " completed";
        }
    } else {
        switch (_event.name) {
            case "player": og_player = _value; break;
            case "pause": og_paused = _value; break;
            case "mute":
                og_muted = _value;
                // A game with its own volume setting should combine both values.
                audio_master_gain(og_muted ? 0 : 1);
                break;
            case "fullscreen": og_fullscreen = _value; break;
        }
    }
    _event = opengame_poll();
}

if (!og_initialized) exit;
og_environment = opengame_env();
if (!is_struct(og_environment)) exit;
if (og_drawn) {
    if (!og_ready_sent) og_ready_sent = opengame_ready();
}

var _caps = og_environment.capabilities;
if (array_contains(_caps, "identity")) {
    if (keyboard_check_pressed(ord("P"))) opengame_sign_in();
}
if (array_contains(_caps, "leaderboards")) {
    if (keyboard_check_pressed(ord("B"))) opengame_board_submit("score", og_score);
    if (keyboard_check_pressed(ord("T"))) opengame_board_top("score");
}
if (keyboard_check_pressed(ord("F"))) opengame_fullscreen();
if (array_contains(_caps, "external-links")) {
    if (keyboard_check_pressed(ord("L"))) opengame_open_link("https://opengame.io");
}

if (!og_paused) {
    // Run your simulation here. Polling and platform controls remain outside this block.
}
