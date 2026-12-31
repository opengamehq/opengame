local loaded, host = pcall(require, "opengame_solar2d")
if not loaded then return { available = function() return false end } end
return host
