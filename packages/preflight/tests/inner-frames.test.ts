import test from 'node:test';
import assert from 'node:assert/strict';
import { platformPreflight } from '../src/platform';
import { innerFrames } from '../src/inner-frames';
import type { PreflightFile } from '../src/index';

/* "Committed" (8 Dec 2026): index.html was a loading shell framing ./title.html. Every
   contract says `frame-src 'none'`, so Chrome refused the frame, the player said the game
   had not started, and the deploy passed without a word. */
const file = (path: string, content: string): PreflightFile => ({ path, size: Buffer.byteLength(content), text: async () => content });
const GAME = '<!doctype html><html><body><canvas id="game"></canvas><script type="module" src="game.js"></script></body></html>';
const run = (index: string, extra: PreflightFile[] = []) =>
  platformPreflight([file('index.html', index), file('game.js', 'console.log(1);'), file('title.html', GAME), ...extra]);
const frameFindings = async (index: string, extra: PreflightFile[] = []) => (await run(index, extra)).findings.filter(f => f.code === 'inner-frame');

const COMMITTED = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>COMMITTED</title>
  <style>html, body, #game-frame { margin: 0; width: 100%; height: 100%; border: 0; }</style>
</head>
<body>
  <iframe id="game-frame" title="COMMITTED" allow="autoplay; fullscreen; gamepad" allowfullscreen src="./title.html"></iframe>
  <script>
    const frame = document.getElementById("game-frame");
    frame.src = "./title.html" + location.search + location.hash;
  </script>
</body>
</html>`;

test('a shell index.html framing its own title page is warned about, with file, line and src', async () => {
  const result = await run(COMMITTED);
  const found = result.findings.filter(f => f.code === 'inner-frame');
  assert.equal(found.length, 1);
  const [finding] = found;
  assert.equal(finding!.severity, 'warning');
  assert.equal(finding!.path, 'index.html');
  assert.equal(finding!.line, 9);
  assert.equal(finding!.title, 'index.html line 9 loads ./title.html in an iframe, and that frame will not load on OpenGame.');
  assert.match(finding!.detail!, /inside the player's frame/);
  assert.match(finding!.detail!, /location\.href/);
  assert.match(finding!.detail!, /Third-party embeds/);
  assert.doesNotMatch(`${finding!.title} ${finding!.detail}`, /—/, 'no em dashes in creator copy');
  // A warning: the deploy still goes ahead, and the creator is told.
  assert.equal(result.findings.some(f => f.severity === 'blocker'), false);
  // The detection keeps same-origin apart from cross-origin, for frame-src 'self'.
  assert.deepEqual(innerFrames('index.html', COMMITTED), [{ tag: 'iframe', src: './title.html', sameOrigin: true, line: 9 }]);
});

test('an absolute third-party src is warned about and read as cross-origin', async () => {
  const page = '<!doctype html><html><body>\n<canvas></canvas>\n<iframe width="560" height="315" src="https://www.youtube.com/embed/abc123"></iframe>\n</body></html>';
  const [finding, ...rest] = await frameFindings(page);
  assert.equal(rest.length, 0);
  assert.equal(finding!.title, 'index.html line 3 loads https://www.youtube.com/embed/abc123 in an iframe, and that frame will not load on OpenGame.');
  assert.deepEqual(innerFrames('index.html', page).map(f => [f.src, f.sameOrigin]), [['https://www.youtube.com/embed/abc123', false]]);
  // Protocol-relative and other schemes leave the game too; a root path does not.
  assert.deepEqual(innerFrames('sub/page.html', '<iframe src="//cdn.example.com/x.html"></iframe><iframe src="/title.html"></iframe><iframe src="../title.html"></iframe><iframe src="data:text/html,hi"></iframe>')
    .map(f => f.sameOrigin), [false, true, true, false]);
});

test('every framing page is named, the rest in the list, and a <frame> counts', async () => {
  const frameset = '<!doctype html><html><frameset cols="50%,50%"><frame src="left.html"><frame src="https://example.com/"></frameset></html>';
  const found = await frameFindings(COMMITTED, [file('menu.html', frameset)]);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.path, 'index.html');
  assert.deepEqual(found[0]!.more, ['menu.html:1 → left.html', 'menu.html:1 → https://example.com/']);
  assert.deepEqual(innerFrames('menu.html', frameset).map(f => f.tag), ['frame', 'frame']);
});

test('srcdoc, about:blank, no src, an empty src and the word iframe in a comment or string are not reported', async () => {
  for (const body of [
    '<iframe srcdoc="<p>hello</p>"></iframe>',
    '<iframe srcdoc="<p>hello</p>" src="./title.html"></iframe>',
    '<iframe src="about:blank"></iframe>',
    '<iframe src=" ABOUT:blank "></iframe>',
    '<iframe></iframe>',
    '<iframe src=""></iframe>',
    '<iframe src="   "></iframe>',
    '<iframe src="javascript:void(0)"></iframe>',
    '<!-- <iframe src="./title.html"></iframe> -->',
    '<script>const html = \'<iframe src="./title.html"></iframe>\'; document.title = "iframe";</script>',
    '<template><iframe src="./title.html"></iframe></template>',
    '<p>Put the game in an iframe src="./title.html" on your site.</p>',
    '<svg><iframe src="./title.html"></iframe></svg>',
  ]) {
    assert.deepEqual(await frameFindings(`<!doctype html><html><body><canvas></canvas>${body}</body></html>`), [], body);
  }
});

test('the line skips a commented-out frame with the same src', () => {
  const page = '<!doctype html>\n<!-- <iframe src="./title.html"></iframe> -->\n<body>\n<iframe src="./title.html"></iframe>\n</body>';
  const inert: [number, number][] = [[page.indexOf('<!--'), page.indexOf('-->') + 3]];
  assert.equal(innerFrames('index.html', page, inert)[0]!.line, 4);
  // Through the whole check, which finds the comment itself.
  return frameFindings(page).then(found => assert.equal(found[0]!.line, 4));
});

test('a <base> on another host makes a relative frame cross-origin, wherever the base is', () => {
  assert.equal(innerFrames('index.html', '<base href="https://cdn.example.com/"><iframe src="title.html"></iframe>')[0]!.sameOrigin, false);
  assert.equal(innerFrames('index.html', '<base href="./sub/"><iframe src="title.html"></iframe>')[0]!.sameOrigin, true);
  // The first <base href> applies to the whole document, frames before it included.
  assert.equal(innerFrames('index.html', '<iframe src="title.html"></iframe><base href="https://cdn.example.com/">')[0]!.sameOrigin, false);
});

test("a blob: URL is never the game's own origin, since frame-src 'self' does not match it", () => {
  assert.deepEqual(innerFrames('index.html', '<iframe src="blob:https://game.invalid/1234"></iframe><iframe src="filesystem:https://game.invalid/x"></iframe>')
    .map(f => f.sameOrigin), [false, false]);
});

test('a frame inside an iframe srcdoc is reported, since the srcdoc has the page\'s policy', async () => {
  const page = '<!doctype html><body>\n<iframe srcdoc="&lt;iframe src=&quot;./title.html&quot;&gt;&lt;/iframe&gt;"></iframe>\n</body>';
  const [finding, ...rest] = await frameFindings(page);
  assert.equal(rest.length, 0);
  assert.equal(finding!.title, 'index.html loads ./title.html in an iframe, and that frame will not load on OpenGame.');
  assert.deepEqual(innerFrames('index.html', page), [{ tag: 'iframe', src: './title.html', sameOrigin: true }]);
});

test('the line skips a tag in a script string and reads a > inside a quoted attribute', () => {
  const page = '<!doctype html>\n<script>\nel.innerHTML = \'<iframe src="./title.html"></iframe>\';\n</script>\n<iframe title="a > b" src="./title.html"></iframe>\n<iframe src="./data.html"></iframe>\n<iframe src="./a.html"></iframe>';
  assert.deepEqual(innerFrames('index.html', page).map(f => [f.src, f.line]), [['./title.html', 5], ['./data.html', 6], ['./a.html', 7]]);
});

test('a frame whose src is written with entities is still reported, without a line', async () => {
  const page = '<!doctype html><body><iframe src="./title.html?a=1&amp;b=2"></iframe></body>';
  const [finding] = await frameFindings(page);
  assert.equal(finding!.title, 'index.html loads ./title.html?a=1&b=2 in an iframe, and that frame will not load on OpenGame.');
  assert.equal(finding!.line, undefined);
});
