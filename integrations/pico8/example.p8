pico-8 cartridge // http://www.pico-8.com
version 42
__lua__
#include opengame.lua

function _init()
  score=0
  og_init()
end

function _update()
  -- Drawing continues so the player sees why input has paused.
  if og_paused() then return end
  if btnp(4) then score=min(32767,score+1) end
  if btnp(5) then og_submit(score) end
end

function _draw()
  cls(1)
  print("opengame / pico-8",12,12,7)
  print("z: add a point",12,32,7)
  print("x: submit score",12,42,7)
  print("score: "..score,12,62,10)
  print("status: "..og_status(),12,72,7)
  if og_paused() then print("paused",12,92,7) end
  if og_muted() then print("muted",12,102,7) end
  -- The host reports readiness only after this playable frame exists.
  og_ready()
end
