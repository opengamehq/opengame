import { engineInit, drawRect, vec2, Color, mouseWasPressed, mousePos, keyWasPressed, setCanvasFixedSize } from 'littlejsengine';
import { createOpenGamePlugin } from '../opengame.js';

const platform = createOpenGamePlugin();
const score = document.querySelector('#score'), status = document.querySelector('#status');
let points = 0, target = vec2(0, 0), playable = false;
setCanvasFixedSize(vec2(640, 440));
async function init() {
  const result = await platform.init({ manifest: {
    leaderboards: [{ key: 'points', order: 'desc' }],
  } });
  playable = true;
  status.textContent = result.ok ? 'Press Space or click the target.' : 'OpenGame services are unavailable.';
}
function update() {
  if (!playable || platform.state.paused) return;
  const controlFocused = document.activeElement?.matches('button, input, textarea, select, a[href]');
  if (!controlFocused && keyWasPressed('Space') || mouseWasPressed(0) && mousePos.distance(target) < 1.5) collect();
}
function collect() {
  if (!playable || platform.state.paused) return;
  points++; score.textContent = String(points);
  target = vec2(Math.random() * 10 - 5, Math.random() * 6 - 3);
}
function render() {
  drawRect(target, vec2(2), new Color(1, .75, .3));
  if (playable) platform.afterRender();
}
document.querySelector('#point').addEventListener('click', collect);
document.querySelector('#record').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await platform.leaderboard('points').submit(points);
    status.textContent = !result.ok ? (result.reason ?? 'The score could not be recorded.')
      : result.value.state === 'ok' ? 'Score recorded.' : 'The board did not take this score.';
  } catch { status.textContent = 'OpenGame services are unavailable.'; }
  finally { button.disabled = false; }
});
// A router or hot-reload owner should call the same cleanup when removing this game.
window.addEventListener('pagehide', event => { if (!event.persisted) platform.dispose(); });
engineInit(init, update, () => {}, render, () => {}, [], document.querySelector('#game'));
