import React, { useEffect, useState } from 'react';
import { OpenGameProvider, useLeaderboard, useOpenGame, usePlayer } from '../index.js';
import manifest from './opengame.json';

function Game() {
  const game = useOpenGame(), player = usePlayer(), board = useLeaderboard('points');
  const [points, setPoints] = useState(0);
  const [message, setMessage] = useState(''), [saving, setSaving] = useState(false);
  useEffect(() => {
    if (game.status !== 'ready') return;
    const frame = requestAnimationFrame(game.ready);
    return () => cancelAnimationFrame(frame);
  }, [game.status, game.ready]);
  async function save() {
    setSaving(true);
    try {
      const result = await board.submit(points);
      setMessage(!result.ok ? (result.reason ?? 'The score could not be recorded. Try again.')
        : result.value.state === 'ok' ? 'Score recorded.' : 'The board did not take this score.');
    } finally { setSaving(false); }
  }
  return <main>
    <h1>Button game</h1>
    <p>{player?.handle ?? 'Guest'} · {points} points</p>
    {game.status === 'unavailable' && <p>Load the OpenGame SDK before starting the game.</p>}
    {game.paused && <p>Paused</p>}
    <button type="button" disabled={game.status !== 'ready' || game.paused} onClick={() => setPoints(n => n + 1)}>Add a point</button>
    {game.capabilities.includes('leaderboards') && <button type="button" disabled={saving} onClick={save}>{saving ? 'Recording score' : 'Record score'}</button>}
    {game.capabilities.includes('identity') && !player?.signedIn && <button type="button" onClick={() => {
      const result = game.signIn(); if (!result.ok) setMessage(result.reason ?? 'Sign-in is unavailable.');
    }}>Sign in</button>}
    <p role="status">{message}</p>
  </main>;
}

export default function App() {
  return <OpenGameProvider options={{ manifest }}><Game /></OpenGameProvider>;
}
