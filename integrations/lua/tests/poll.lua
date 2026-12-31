-- Run from this package: lua tests/poll.lua. No engine or JS VM is required.
local opengame = dofile("src/opengame.lua")
local function fixture()
    local calls = {}
    local host = {
        available = function() return true end,
        poll = function() return "batch" end,
        close = function() calls[#calls + 1] = "close" end,
    }
    local codec = { decode = function()
        return {
            { kind = "event", id = 0, name = "pause", json = "true" },
            { kind = "result", id = 2, name = "init", json = '{"ok":true}' },
        }
    end }
    return opengame.connect(host, codec), calls
end
local client, calls = fixture()
local messages = client.poll()
assert(#messages == 2 and messages[2].id == 2)
assert(#calls == 0)

client, calls = fixture()
local seen = {}
client.set_handler(function(message) seen[#seen + 1] = message.name end)
assert(#client.poll() == 2)
assert(table.concat(seen, ",") == "pause,init")

client, calls = fixture()
local delivered = 0
client.set_handler(function() delivered = delivered + 1; client.close() end)
assert(#client.poll() == 0)
assert(delivered == 1)
assert(table.concat(calls, ",") == "close")
assert(not pcall(client.poll))
