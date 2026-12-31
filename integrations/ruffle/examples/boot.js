import { installRuffleHost } from './opengame-ruffle.js';

const start = document.getElementById('start');
const status = document.getElementById('status');
const error = document.getElementById('error');
let host, player;

start.addEventListener('click', async () => {
  start.disabled = true;
  error.textContent = '';
  try {
    if (!globalThis.OpenGame?.bridge) throw new Error('Put the approved opengame-global.js beside this page; index.html loads it first.');
    // This example uses a vendored runtime. Copy the complete approved Ruffle
    // distribution into ruffle/, including its hashed JS and Wasm siblings.
    if (!globalThis.RufflePlayer?.newest) {
      globalThis.RufflePlayer = { config: { polyfills: false, publicPath: './ruffle/' } };
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = './ruffle/ruffle.js';
        script.onload = resolve;
        script.onerror = () => { script.remove(); reject(new Error('The vendored Ruffle runtime is missing.')); };
        document.head.appendChild(script);
      });
    }
    player = globalThis.RufflePlayer.newest().createPlayer();
    document.getElementById('game').appendChild(player);
    host = installRuffleHost(player, { onError: () => { error.textContent = 'The game disconnected from OpenGame. Reload to try again.'; } });
    await player.ruffle(1).load({ url: './game.swf', allowScriptAccess: true, autoplay: 'on',
      allowNetworking: 'internal', openUrlMode: 'deny', showSwfDownload: false });
    status.textContent = 'Game loaded. Focus the game to use its keyboard controls.';
    start.hidden = true;
    player.tabIndex = 0;
    player.focus();
  } catch {
    host?.dispose(); host = null;
    player?.remove(); player = null;
    error.textContent = 'The game could not start. Check the SDK, Ruffle runtime and game.swf files.';
    start.disabled = false;
  }
});
