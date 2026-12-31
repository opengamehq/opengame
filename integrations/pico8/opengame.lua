-- GPIO v1 is a single pending request. Commit the sequence last, and do
-- not touch its score bytes until the host acknowledges that sequence.
function og_init()
  poke(0x5f80,1)
  -- Preserve the mailbox during an in-place cart restart. A submitted score
  -- can still be awaiting acknowledgement from the previous round.
  poke(0x5f88,0)
end

function og_ready()
  poke(0x5f88,1)
end

function og_paused()
  return peek(0x5f89)==1
end

function og_muted()
  return peek(0x5f8a)==1
end

function og_available()
  return peek(0x5f8b)==1
end

function og_pending()
  return peek(0x5f81)!=peek(0x5f86)
end

function og_status()
  if og_pending() then return 1 end
  return peek(0x5f87)
end

function og_submit(score,board)
  board=board or 0
  if og_pending() then return false end
  if score<0 or score>32767 or score!=flr(score) then return false end
  if board<0 or board>255 or board!=flr(board) then return false end
  local seq=peek(0x5f81)%255+1
  poke(0x5f82,1)
  poke(0x5f83,board)
  poke(0x5f84,score%256)
  poke(0x5f85,flr(score/256))
  poke(0x5f81,seq)
  return true
end
