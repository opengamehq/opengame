package = "opengame"
version = "0.1.0-1"
source = { url = "file://." }
description = {
  summary = "Host-specific Lua bindings over OpenGame.bridge",
  homepage = "https://github.com/opengamehq",
  license = "MIT"
}
dependencies = { "lua >= 5.1", "dkjson >= 2.6" }
build = {
  type = "builtin",
  modules = {
    opengame = "src/opengame.lua",
    ["opengame.hosts.wasmoon"] = "hosts/wasmoon.lua",
    ["opengame.hosts.solar2d"] = "hosts/solar2d.lua",
    ["opengame.hosts.love"] = "hosts/love.lua"
  }
}
