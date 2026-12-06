import test from 'node:test';
import assert from 'node:assert/strict';
import { platformPreflight } from '../src/platform';
import type { PreflightFile } from '../src/index';
import { HTML_LIMITS } from '../src/html-source';
import { SCRIPT_LIMITS } from '../src/script-source';

/* What each rule does with a file too large to parse, held here so that "large" can never
   quietly come to mean "unchecked".
   A page past the bounds is refused. A script past them is named in a warning, the desktop
   check ends inconclusive, and every rule that reads text still runs. */

const file = (path: string, content: string): PreflightFile => ({ path, size: Buffer.byteLength(content), text: async () => content });
const page = (body: string) => `<!doctype html><html><body><canvas id="c"></canvas>${body}</body></html>`;
const codes = (result: { findings: { code: string; severity: string }[] }, severity: string) =>
  result.findings.filter(finding => finding.severity === severity).map(finding => finding.code).sort();

test('a single-file game with megabytes of data in one string is checked like any other page', async () => {
  // The shape that ended scan_exhausted on 3 Dec 2026, at a size a unit test can afford.
  const script = (asset: string) => `const ASSET="data:application/octet-stream;base64,${asset}";console.log(ASSET.length);window.addEventListener("keydown",()=>{});`;
  const small = await platformPreflight([file('index.html', page(`<script>${script('QUJD')}</script>`))]);
  const large = await platformPreflight([file('index.html', page(`<script>${script('QUJD'.repeat(2_000_000))}</script>`))]);
  assert.equal(large.ok, true);
  assert.deepEqual(large.checks, small.checks);
  assert.deepEqual(large.findings.map(finding => finding.code), small.findings.map(finding => finding.code));
  // And a rule that reads the syntax still reads it, after eight megabytes of string.
  const locked = await platformPreflight([file('index.html', page(`<script>${script('QUJD'.repeat(2_000_000))}screen.orientation.lock("portrait");</script>`))]);
  assert.equal(locked.checks.desktop, 'failed');
});

test('a page longer than the check reads is refused by name, not passed unread', async () => {
  const body = `<script type="importmap">{"imports":{"three":"http://cdn.example/three.js"}}</script><script>${' '.repeat(HTML_LIMITS.chars)}</script>`;
  const result = await platformPreflight([file('index.html', page(body))]);
  assert.equal(result.ok, false);
  assert.equal(result.checks.preflight, 'failed');
  assert.equal(result.checks.desktop, 'inconclusive');
  const refusal = result.findings.find(finding => finding.code === 'unreadable-file');
  assert.equal(refusal?.severity, 'blocker');
  assert.equal(refusal?.path, 'index.html');
  assert.match(refusal!.detail!, /64 MB of HTML/);
  /* Refused once, for its size, and nothing else is said of it: the rules that read a
     page as text each lay it out again, and a page this size twice over ended the whole
     check before this was here. They read the page that replaces it. */
  assert.deepEqual(codes(result, 'blocker'), ['unreadable-file']);
  // Read, the same import map is judged: that is the rule a page must not grow its way past.
  const read = await platformPreflight([file('index.html', page(body.replace(' '.repeat(HTML_LIMITS.chars), ' ')))]);
  assert.equal(read.findings.some(finding => finding.code === 'unreadable-file'), false);
  assert.ok(read.findings.some(finding => finding.code === 'import-map-remote-target'));
});

test('a page with more elements than the check holds is refused, and so is one inside a srcdoc', async () => {
  const cells = '<i>x</i>'.repeat(HTML_LIMITS.units / 2 + 1);
  const direct = await platformPreflight([file('index.html', page(cells))]);
  assert.equal(direct.ok, false);
  assert.deepEqual(codes(direct, 'blocker'), ['unreadable-file']);
  assert.match(direct.findings.find(finding => finding.code === 'unreadable-file')!.detail!, /64 MB of HTML, or 2,500,000 elements, attributes and runs of text/);
  // The outer page is small. The document in its srcdoc is not, and is a page all the same.
  const framed = await platformPreflight([file('index.html', page(`<iframe srcdoc="${cells}"></iframe>`))]);
  assert.equal(framed.ok, false);
  assert.equal(framed.findings.find(finding => finding.code === 'unreadable-file')?.title, 'Could not read index.html (iframe srcdoc).');
});

/* The first units bound, 1,500,000, refused this page, which the check before it had read
   in 2.4 seconds, and refused the whole deploy when it was a credits page beside the game.
   The decision entry of 5 Dec 2026 said no game that passed was refused. */
test('a page of 800,000 paragraphs is read, as the entry page and as a page beside the game', async () => {
  const paragraphs = `<!doctype html><html><body><canvas></canvas>${`<div>${'<p>x</p>'.repeat(1_000)}</div>`.repeat(800)}<script>window.addEventListener("keydown",()=>{})</script></body></html>`;
  const result = await platformPreflight([file('index.html', paragraphs), file('docs/credits.html', paragraphs.replace('<canvas></canvas>', ''))]);
  assert.equal(result.findings.some(finding => finding.code === 'unreadable-file'), false);
  assert.deepEqual(codes(result, 'blocker'), []);
  assert.equal(result.ok, true);
  assert.equal(result.checks.desktop, 'passed');
});

test('a page nested deeper than the check reads is refused by name, and says that nesting is why', async () => {
  const deep = '<ul>'.repeat(HTML_LIMITS.depth);
  const direct = await platformPreflight([file('index.html', page(deep))]);
  assert.equal(direct.ok, false);
  assert.equal(direct.checks.preflight, 'failed');
  assert.equal(direct.checks.desktop, 'inconclusive');
  assert.deepEqual(codes(direct, 'blocker'), ['unreadable-file']);
  const refusal = direct.findings.find(finding => finding.code === 'unreadable-file')!;
  assert.equal(refusal.path, 'index.html');
  assert.equal(refusal.title, 'Could not read index.html.');
  assert.equal(refusal.detail, 'This page nests elements more than 2,000 deep, which is deeper than the check reads. That is usually a tag opened in a loop and never closed. Close the elements, or build the page with less nesting, then check again.');
  // A page beside the game, and a document in a srcdoc, are pages all the same.
  const beside = await platformPreflight([file('index.html', page('<script>window.addEventListener("keydown",()=>{})</script>')), file('docs/tree.html', deep)]);
  assert.equal(beside.findings.find(finding => finding.code === 'unreadable-file')?.path, 'docs/tree.html');
  const framed = await platformPreflight([file('index.html', page(`<iframe srcdoc="${deep}"></iframe>`))]);
  assert.equal(framed.findings.find(finding => finding.code === 'unreadable-file')?.title, 'Could not read index.html (iframe srcdoc).');
  // One level inside the bound, the same page is read and nothing is said of it.
  const read = await platformPreflight([file('index.html', page('<ul>'.repeat(HTML_LIMITS.depth - 4) + '<script>window.addEventListener("keydown",()=>{})</script>'))]);
  assert.equal(read.findings.some(finding => finding.code === 'unreadable-file'), false);
  assert.equal(read.ok, true);
});

test('a script too large to parse is named, leaves the desktop check inconclusive, and is still read as text', async () => {
  const data = (elements: number) => `var D=[${'0,'.repeat(elements)}0];`;
  const code = (elements: number) => `import three from "three";\nimport "./gone.js";\nscreen.orientation.lock("portrait");\n${data(elements)}`;
  const entry = file('index.html', page('<script type="module" src="game.js"></script>'));
  const read = await platformPreflight([entry, file('game.js', code(1_000))]);
  // Read in full: the bare import and the portrait lock are both refused.
  assert.deepEqual(codes(read, 'blocker'), ['bare-import', 'missing-module-path', 'platform-desktop']);
  assert.equal(read.checks.desktop, 'failed');

  const unread = await platformPreflight([entry, file('game.js', code(SCRIPT_LIMITS.liveNodes))]);
  const named = unread.findings.find(finding => finding.code === 'script-not-parsed');
  assert.equal(named?.severity, 'warning');
  assert.equal(named?.path, 'game.js');
  assert.match(named!.title, /^game\.js has more code than the check reads in one script\.$/);
  // Never "passed": the same state a script acorn cannot parse has always had.
  assert.equal(unread.checks.desktop, 'inconclusive');
  assert.ok(unread.findings.some(finding => finding.code === 'platform-desktop' && finding.severity === 'warning'));
  // The rule that reads imports from the text still refuses the file that is not there.
  assert.deepEqual(codes(unread, 'blocker'), ['missing-import']);
  assert.equal(unread.ok, false);

  // Inline, the page is the file named, and the page itself is still read.
  const inline = await platformPreflight([file('index.html', page(`<canvas width="320" height="640"></canvas><script>${data(SCRIPT_LIMITS.liveNodes)}</script>`))]);
  assert.equal(inline.findings.find(finding => finding.code === 'script-not-parsed')?.path, 'index.html');
  assert.equal(inline.findings.some(finding => finding.code === 'unreadable-file'), false);
  assert.equal(inline.ok, true);
});

test('a data block in a script element is not a script the check failed to read', async () => {
  // Not JavaScript by its type, so nothing parses it for imports or listeners.
  const result = await platformPreflight([file('index.html', page(`<script type="application/json">[${'0,'.repeat(SCRIPT_LIMITS.liveNodes)}0]</script><script>window.addEventListener("keydown",()=>{})</script>`))]);
  assert.equal(result.findings.some(finding => finding.code === 'script-not-parsed'), false);
  assert.equal(result.checks.desktop, 'passed');
});
