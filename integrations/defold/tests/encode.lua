-- Run from this package: lua tests/encode.lua, with Lua 5.1, which is Defold's. No engine is required: `json` and the
-- native module are stand-ins, and `json` writes numbers in fourteen digits, as Defold's does.
json = { null = newproxy() }
function json.encode(value)
    if value == json.null then return "null" end
    if type(value) == "number" then return string.format("%.14g", value) end
    if type(value) == "table" then
        local parts = {}
        for key, held in pairs(value) do parts[#parts + 1] = json.encode(tostring(key)) .. ":" .. json.encode(held) end
        return "{" .. table.concat(parts, ",") .. "}"
    end
    return type(value) == "string" and '"' .. value:gsub('[\\"]', "\\%0") .. '"' or tostring(value)
end
local sent
opengame_native = { attach = function() return true end, request = function(_, args) sent = args; return 1 end, poll = function() end }
local og = dofile("opengame/opengame.lua")
assert(og.connect())
local function saved(data)
    og.request("saves.save", { data = data })
    return (sent:match('^{"data":(.*)}$'))
end

for _, number in ipairs({ 9007199254740991, -9007199254740991, 3.141592653589793, 0.1, 1 / 3, 1e300, 5e-324, 0, -7 }) do
    assert(tonumber(saved(number)) == number, saved(number))
end
assert(saved(0.1) == "0.1" and saved(3) == "3", "as short as it can be")
assert(saved({ 1, { 2, 3 }, "a\"b" }) == '[1,[2,3],"a\\"b"]')
assert(saved({ 1, nil, 3 }) == "[1,null,3]")
assert(saved({ [1000] = "far" }) == '{"1000":"far"}', saved({ [1000] = "far" }))
assert(saved({}) == "{}" and saved({ on = true }) == '{"on":true}' and saved({ none = json.null }) == '{"none":null}')
og.save_list()
assert(sent == "{}")
local ring = {}
ring.ring = ring
assert(not pcall(saved, ring) and not pcall(saved, 0 / 0) and not pcall(saved, math.huge))
print("ok")
