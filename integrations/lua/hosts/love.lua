-- This module is compiled into the love.js runtime, not inferred from os.execute.
local loaded, host = pcall(require, "opengame_love_native")
if not loaded then return { available = function() return false end } end
return host
