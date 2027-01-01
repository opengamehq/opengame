-- One module instance owns the SDK bridge. A persistent script pumps update,
-- and no scene replaces the global event handler.
local M = {}
local connected = false
local pending = {}
local on_event

local function unavailable()
    return { ok = false, error = "unavailable", reason = "OpenGame requires an HTML5 export and the SDK global." }
end

local function invoke(fn, ...)
    if not fn then return end
    local ok, err = pcall(fn, ...)
    if not ok then print("OpenGame callback failed: " .. tostring(err)) end
end

-- Defold's json.encode writes fourteen digits of a number, so a large id or a precise position would be saved as
-- another one. This writes tables and numbers, every digit of them, and leaves the rest to it. An empty table is an
-- object, which is also what every bridge operation takes when it has no arguments.
local function encode(value, depth)
    depth = depth or 1
    if type(value) == "number" then
        if value ~= value or value == math.huge or value == -math.huge then error("JSON has no such number") end
        local short = string.format("%.14g", value)
        return tonumber(short) == value and short or string.format("%.17g", value)
    end
    if type(value) ~= "table" then return json.encode(value) end
    if depth > 100 then error("a table is too deep, or holds itself") end
    local count, last, list = 0, 0, true
    for key in pairs(value) do
        count = count + 1
        if type(key) == "number" and key >= 1 and key % 1 == 0 then last = math.max(last, key) else list = false end
    end
    local parts = {}
    -- A list with a few holes has nulls in them. One that is mostly holes is an object keyed by number.
    if list and count > 0 and last <= count * 2 + 10 then
        for at = 1, last do parts[at] = value[at] == nil and "null" or encode(value[at], depth + 1) end
        return "[" .. table.concat(parts, ",") .. "]"
    end
    for key, held in pairs(value) do
        if type(key) ~= "string" and type(key) ~= "number" then error("a key is neither text nor a number") end
        local name = type(key) == "number" and encode(key) or key
        parts[#parts + 1] = json.encode(name) .. ":" .. encode(held, depth + 1)
    end
    return "{" .. table.concat(parts, ",") .. "}"
end

function M.connect(handler)
    if connected then return false, { ok = false, error = "adapter_already_connected" } end
    if not opengame_native or not opengame_native.attach() then return false, unavailable() end
    connected = true
    on_event = handler
    return true
end

function M.request(operation, args, callback)
    if not connected then return nil, unavailable() end
    local id = opengame_native.request(operation, encode(args or {}))
    if id == 0 then return nil, unavailable() end
    -- Even fire-and-forget calls stay recorded until their one result arrives.
    pending[id] = callback or false
    return id
end

function M.update()
    if not connected then return end
    while connected do
        local encoded = opengame_native.poll()
        if not encoded then break end
        local event = json.decode(encoded)
        local value = json.decode(event.json)
        if event.kind == "result" then
            local callback = pending[event.id]
            pending[event.id] = nil
            if callback then invoke(callback, value) end
        else
            invoke(on_event, event.name, value)
        end
    end
end

function M.disconnect()
    if not connected then return end
    connected = false
    opengame_native.detach()
    local calls = pending
    pending = {}
    on_event = nil
    for _, callback in pairs(calls) do
        if callback then invoke(callback, { ok = false, error = "adapter_disposed" }) end
    end
end

function M.init(options, callback) return M.request("init", options, callback) end
function M.ready()
    if not connected then return false, unavailable() end
    opengame_native.ready()
    return true
end
function M.env() if connected then return json.decode(opengame_native.read(0)) end return nil, unavailable() end
function M.player() if connected then return json.decode(opengame_native.read(1)) end return nil, unavailable() end
function M.sign_in(callback) return M.request("signIn", {}, callback) end
function M.track(name, props, callback) return M.request("track", { name = name, props = props }, callback) end
function M.fullscreen(callback) return M.request("fullscreen", {}, callback) end
function M.open_link(url, callback) return M.request("openLink", { url = url }, callback) end

function M.board_submit(key, score, meta, callback)
    return M.request("board.submit", { key = key, score = score, meta = meta }, callback)
end
function M.board_top(key, limit, callback) return M.request("board.top", { key = key, limit = limit }, callback) end
function M.board_me(key, callback) return M.request("board.me", { key = key }, callback) end
function M.board_around(key, callback) return M.request("board.around", { key = key }, callback) end
function M.unlock_achievement(id, callback) return M.request("achievements.unlock", { id = id }, callback) end
function M.list_achievements(callback) return M.request("achievements.list", {}, callback) end

-- Saves. data is a table, string or number. An empty table is saved as an object, and a null is loaded
-- as nil. version is the number of your own save format: raise it when the shape changes. What a load
-- returns carries the version that wrote it.
function M.save_load(slot, version, callback) return M.request("saves.load", { slot = slot, version = version }, callback) end
function M.save_store(slot, data, label, version, callback)
    return M.request("saves.save", { slot = slot, data = data, label = label, version = version }, callback)
end
function M.save_flush(slot, callback) return M.request("saves.flush", { slot = slot }, callback) end
function M.save_clear(slot, callback) return M.request("saves.clear", { slot = slot }, callback) end
function M.save_list(callback) return M.request("saves.list", {}, callback) end
-- Say that this game reads the saveReplaced event for this slot. Without it the page starts the game
-- again when another save takes this one's place.
function M.save_watch(slot, callback) return M.request("saves.watch", { slot = slot }, callback) end

-- Stats declared in opengame.json. Use the call that matches the stat's op.
function M.stat_add(key, amount, callback) return M.request("stats.add", { key = key, value = amount }, callback) end
function M.stat_max(key, value, callback) return M.request("stats.max", { key = key, value = value }, callback) end
function M.stat_min(key, value, callback) return M.request("stats.min", { key = key, value = value }, callback) end
function M.stat_set(key, value, callback) return M.request("stats.set", { key = key, value = value }, callback) end
function M.stats_get(callback) return M.request("stats.get", {}, callback) end
function M.stats_flush(callback) return M.request("stats.flush", {}, callback) end
-- Call once, after init, or your options are ignored: the first call to reach the SDK starts it.
-- The event handler then gets statsChanged with value.stats once they are
-- read, and again whenever one changes: here, on another device or because your server changed it.
function M.stats_watch(callback) return M.request("stats.watch", {}, callback) end

return M
