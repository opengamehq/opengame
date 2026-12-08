import test from 'node:test';
import assert from 'node:assert/strict';
import { Parser } from 'acorn';
import { defaultTreeAdapter } from 'parse5';
import { LIMITS } from '@opengame/shared';
import { remembered, RUN_BUDGET, sharingReadings, withRunClock } from '../src/parse-run';
import { SCRIPT_LIMITS } from '../src/script-source';
import { platformPreflight } from '../src/platform';
import type { PreflightFile } from '../src/index';

/* The store that makes a check read each page and script once, and the budget a check
   has for all of them. The first version of the store had no test: a review turned it off
   and every test still passed, and its key, the text itself, made 12,000 files of one
   length run past the scan's timeout. */

const file = (path: string, content: string): PreflightFile => ({ path, size: Buffer.byteLength(content), text: async () => content });
const codes = (result: { findings: { code: string; severity: string }[] }, severity: string) =>
  result.findings.filter(finding => finding.severity === severity).map(finding => finding.code).sort();

/** Counts what the two parsers are asked to do while `work` runs: acorn's `parse` once for
 * each grammar tried on a script, and parse5's document once for each page. Counted at the
 * parsers, not at the store, so a rule that went round the store would be counted too. */
async function countingParses<T>(work: () => Promise<T>): Promise<{ result: T; scripts: number; pages: number }> {
  const prototype = Parser.prototype as unknown as { parse(): unknown };
  const parse = prototype.parse, createDocument = defaultTreeAdapter.createDocument;
  let scripts = 0, pages = 0;
  prototype.parse = function (this: unknown) { scripts++; return parse.call(this); };
  defaultTreeAdapter.createDocument = () => { pages++; return createDocument(); };
  try { return { result: await work(), scripts, pages }; }
  finally { prototype.parse = parse; defaultTreeAdapter.createDocument = createDocument; }
}

test('a reading is made once for each text in a check, and afresh outside one', async () => {
  let reads = 0;
  const reading = remembered((text: string) => { reads++; return { last: text.slice(-8) }; });
  const nothing = remembered((_text: string) => { reads++; return undefined; });
  reading('a'); reading('a');
  assert.equal(reads, 2, 'outside a check nothing is kept');
  reads = 0;
  await sharingReadings(async () => {
    const first = reading('abc');
    assert.equal(reading('abc'), first, 'the same object, not an equal one');
    assert.deepEqual(reading('abd'), { last: 'abd' });
    assert.equal(reads, 2);
    // A check inside a check (platformPreflight calls preflight) shares the outer one's readings.
    await sharingReadings(async () => { assert.equal(reading('abc'), first); });
    assert.equal(reading('abc'), first, 'and the inner one ending clears nothing');
    assert.equal(reads, 2);
    // A reading that found nothing is still a reading.
    nothing('x'); nothing('x');
    assert.equal(reads, 3);
  });
  await sharingReadings(async () => { reading('abc'); });
  assert.equal(reads, 4, 'the next check starts with nothing kept');
});

test('two checks going at once each have their own readings and their own budget', async () => {
  let reads = 0;
  const reading = remembered((text: string) => { reads++; return { text }; });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const first = sharingReadings(async () => { const mine = reading('same'); await held; return [mine, reading('same')]; });
  const second = sharingReadings(async () => { const mine = reading('same'); release(); return [mine, reading('same')]; });
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a[0], a[1]);
  assert.equal(b[0], b[1]);
  assert.notEqual(a[0], b[0], 'one check does not answer from another one\'s readings');
  assert.equal(reads, 2);
  /* The count of script nodes is each check's. Two games of 30,001 nodes, under a bound of
     40,000: with one count between them the second to be read would go unread. */
  const game = (name: string) => [
    file('index.html', `<!doctype html><html><body><canvas></canvas><script type="module" src="${name}.js"></script></body></html>`),
    file(`${name}.js`, `window.addEventListener("keydown", go);\n// ${name}\n${'go();\n'.repeat(10_000)}`),
  ];
  const real = SCRIPT_LIMITS.nodes;
  try {
    SCRIPT_LIMITS.nodes = 40_000;
    const results = await Promise.all([platformPreflight(game('one')), platformPreflight(game('two')), platformPreflight(game('three'))]);
    for (const result of results) {
      assert.equal(result.findings.some(finding => finding.code === 'script-not-parsed'), false);
      assert.equal(result.checks.desktop, 'passed');
    }
  } finally { SCRIPT_LIMITS.nodes = real; }
});

test('texts that differ anywhere are different readings', async () => {
  const reading = remembered((text: string) => ({ text }));
  const long = 'p'.repeat(20_000);
  /* Pairs a careless key would fold together: one length and a different end, start or
     middle; a lone surrogate and the character UTF-8 writes in its place; a pair of
     surrogates split where the key is read in slices; nothing and a NUL. */
  const pairs: [string, string][] = [
    [long + 'a', long + 'b'], ['a' + long, 'b' + long], [long + 'a' + long, long + 'b' + long],
    ['\uD800', '�'], ['\uD800x', '\uDBFFx'], ['', '\0'], ['ab', 'ba'],
    ['x'.repeat((1 << 20) - 1) + '😀', 'x'.repeat((1 << 20) - 1) + '😁'],
    ['x'.repeat(1 << 20), 'x'.repeat((1 << 20) + 1)],
  ];
  await sharingReadings(async () => {
    for (const [a, b] of pairs) {
      assert.equal(reading(a).text, a);
      assert.equal(reading(b).text, b);
      assert.notEqual(reading(a), reading(b));
      // And an equal text built another way is the same reading.
      assert.equal(reading(a.slice(0, 1) + a.slice(1)), reading(a));
    }
  });
});

/* THE SHAPE THAT TIMED OUT. V8 hashes a string over 16,383 characters by its length, so a
   Map keyed by these texts puts them all in one bucket and compares text down the chain
   on every question: 3,000 such files took the whole check 28 seconds on Node 22 and 116
   on Node 18, and 12,000 ran past 120 on both. Here it is the store alone, asked as the
   rules ask it, four times a file. Keyed by the text, it had not finished after seven
   minutes on either Node when it was stopped (6 Dec 2026); keyed by a digest it
   takes 0.9 seconds on both. The bound is eleven times that, for a loaded runner. */
test('twelve thousand long files of one length cost what their bytes cost', async () => {
  const prefix = `/*${'p'.repeat(16_985)}*/x=`;
  const texts = Array.from({ length: 12_000 }, (_, i) => `${prefix}${String(i).padStart(8, '0')};`);
  assert.ok(texts.every(text => text.length === 17_000));
  let reads = 0;
  const reading = remembered((text: string) => { reads++; return text.slice(-9, -1); });
  const began = performance.now();
  await sharingReadings(async () => {
    for (let round = 0; round < 4; round++)
      for (const [i, text] of texts.entries()) assert.equal(reading(text), String(i).padStart(8, '0'));
  });
  const took = performance.now() - began;
  assert.equal(reads, texts.length, 'each read once, and none answered with another one\'s reading');
  assert.ok(took < 10_000, `${Math.round(took)} ms`);
});

const GAME = [
  file('index.html', `<!doctype html><html><head><script type="importmap">{"imports":{"lib":"./lib.js"}}</script></head>
    <body onload="boot()"><canvas id="c" onclick="shoot(1)"></canvas>
    <script>window.addEventListener("keydown", () => {});</script>
    <script type="module">import "./main.js"; alert("hello");</script>
    <script type="module" src="./main.js"></script>
    <iframe srcdoc="<script>parent.postMessage(1, '*')</script>"></iframe></body></html>`),
  file('main.js', 'import { go } from "lib"; import "./other.js"; go(); window.addEventListener("mousedown", go);'),
  file('lib.js', 'export function go() { return 1; }'),
  file('other.js', 'export const other = 2;'),
  file('unused.js', 'export const unused = 3;'),
];

test('one check parses each page and each script once, however many rules ask', async () => {
  const { result, scripts, pages } = await countingParses(() => platformPreflight(GAME));
  assert.equal(result.ok, true);
  assert.equal(result.checks.desktop, 'passed');
  /* Two documents: index.html and the one in its srcdoc. Nine scripts, each valid as a
     module and so parsed in one grammar: the two handlers, the two inline scripts, the
     srcdoc's script and the four files. And the import map, twice: the modal dialog note
     asks every <script> whatever its type, and JSON is refused by both grammars. Module
     paths, the note of what was not parsed, the engine findings and the desktop check all
     asked. With the store turned off this is 6 pages and 26 scripts. */
  assert.deepEqual({ pages, scripts }, { pages: 2, scripts: 11 });
  // The same text in two files is one reading; a second check reads again.
  const twin = await countingParses(() => platformPreflight([...GAME, file('copy/lib.js', 'export function go() { return 1; }')]));
  assert.deepEqual({ pages: twin.pages, scripts: twin.scripts }, { pages: 2, scripts: 11 });
});

/* WHAT A CHECK MAY SPEND, IN ALL (parse-run.ts, RUN_BUDGET). Ten scripts each just under
   the bound on one script took 110 to 119 seconds of the scan's 120, so the nodes are
   counted over the check. The bound is lowered here, as script-facts.test.ts lowers it,
   instead of building thirty million nodes. */
test('the script node bound is the whole check\'s: past it a script is named, and the ones before it are read', async () => {
  // 30,001 nodes each: three a statement, and the program.
  const body = 'go();\n'.repeat(10_000);
  const files = [
    file('index.html', '<!doctype html><html><body><canvas></canvas><script type="module" src="a.js"></script><script type="module" src="b.js"></script><script type="module" src="c.js"></script></body></html>'),
    file('a.js', `window.addEventListener("keydown", go);\n${body}`),
    file('b.js', `import three from "three";\n${body}`),
    file('c.js', `import "./gone.js";\nimport bare from "bare";\nscreen.orientation.lock("portrait");\n${body}`),
  ];
  const real = SCRIPT_LIMITS.nodes;
  try {
    SCRIPT_LIMITS.nodes = 200_000;
    const read = await platformPreflight(files);
    assert.deepEqual(codes(read, 'blocker'), ['bare-import', 'bare-import', 'missing-module-path', 'platform-desktop']);
    assert.equal(read.findings.some(finding => finding.code === 'script-not-parsed'), false);

    // Room for a.js and b.js, and not for c.js.
    SCRIPT_LIMITS.nodes = 70_000;
    const short = await platformPreflight(files);
    const named = short.findings.find(finding => finding.code === 'script-not-parsed');
    assert.equal(named?.severity, 'warning');
    assert.equal(named?.path, 'c.js');
    assert.equal(named?.more, undefined);
    assert.equal(named?.title, 'c.js has code the check did not read, because this game has more than it reads.');
    assert.match(named!.detail!, /^The check reads 70,000 syntax nodes of JavaScript across a game.*Its imports were not followed, and it was not checked for a portrait lock/);
    // b.js was read before the count ran out, and what it does is still refused.
    assert.ok(short.findings.some(finding => finding.code === 'bare-import' && finding.path === 'b.js'));
    // c.js: the rule that reads imports from the text still refuses the file that is not
    // there. Its bare import and its portrait lock are the two things the warning says
    // went unread, and the desktop check says it does not know, never that it passed.
    assert.deepEqual(codes(short, 'blocker'), ['bare-import', 'missing-import']);
    assert.equal(short.checks.desktop, 'inconclusive');
    assert.equal(short.ok, false);

    // Room for one: both of the others are named, in one finding.
    SCRIPT_LIMITS.nodes = 40_000;
    const one = await platformPreflight(files);
    const both = one.findings.filter(finding => finding.code === 'script-not-parsed');
    assert.equal(both.length, 1);
    assert.deepEqual([both[0]!.path, both[0]!.more], ['b.js', ['c.js']]);
    assert.equal(both[0]!.title, '2 files have code the check did not read, because this game has more than it reads.');
  } finally { SCRIPT_LIMITS.nodes = real; }
});

test('the time a check has is taken from the scan\'s own timeout, with room left for the rest', () => {
  const timeout = LIMITS.platform.deploy.preflightTimeoutMs;
  assert.equal(RUN_BUDGET.ms, Math.floor(timeout * 0.6));
  assert.ok(timeout - RUN_BUDGET.ms >= 45_000, 'the rules that read text have no hook to stop in');
  assert.equal(SCRIPT_LIMITS.nodes, RUN_BUDGET.scriptNodes);
});

/* The clock is a count of how often it was asked, so the test is the same on any machine:
   a reading asks once before it starts, once in 1,024 script nodes, once in 256 units of a
   page and once for each megabyte of one. */
function tickingClock(budget: number) {
  let asked = 0;
  return withRunClock(() => asked++, budget);
}

test('a check that runs out of time while reading scripts names every script it did not read', async () => {
  const files = [
    file('index.html', '<!doctype html><html><body><canvas></canvas><script type="module" src="a.js"></script><script type="module" src="big.js"></script><script type="module" src="z.js"></script></body></html>'),
    file('a.js', 'window.addEventListener("keydown", () => {});'),
    // 600,001 nodes: the clock is asked 585 times in it.
    file('big.js', `screen.orientation.lock("portrait");\n${'go();\n'.repeat(200_000)}`),
    file('z.js', 'import bare from "bare";'),
  ];
  const restore = tickingClock(200);
  try {
    const result = await platformPreflight(files);
    const named = result.findings.filter(finding => finding.code === 'script-not-parsed');
    assert.equal(named.length, 1);
    assert.equal(named[0]!.severity, 'warning');
    // big.js, which was being read when the time went, and z.js, which was never started.
    assert.deepEqual([named[0]!.path, named[0]!.more], ['big.js', ['z.js']]);
    assert.equal(named[0]!.title, '2 files have code the check ran out of time to read.');
    assert.match(named[0]!.detail!, /^The check gives itself 72 seconds to read a game's pages and scripts, and this game used them first\. Their imports were not followed/);
    // Nothing half-read is kept: the lock at the top of big.js was seen and is not reported.
    assert.deepEqual(codes(result, 'blocker'), []);
    assert.equal(result.checks.desktop, 'inconclusive');
    // The page was read before the time went, so it is not refused.
    assert.equal(result.findings.some(finding => finding.code === 'unreadable-file'), false);
    // The next check has its own time, and the same files with time to spare are read in full.
    restore();
    const again = await platformPreflight(files);
    assert.deepEqual(codes(again, 'blocker'), ['bare-import', 'platform-desktop']);
    assert.equal(again.findings.some(finding => finding.code === 'script-not-parsed'), false);
  } finally { restore(); }
});

test('a check that runs out of time while reading pages refuses them by name, in one finding', async () => {
  const files = [
    file('index.html', '<!doctype html><html><body><canvas></canvas><script>window.addEventListener("keydown", () => {});</script></body></html>'),
    // 400,000 units and more: the clock is asked over 1,500 times in it.
    file('levels/big.html', `<!doctype html><html><body>${'<p>x</p>'.repeat(200_000)}</body></html>`),
    file('levels/next.html', '<!doctype html><html><body><script type="importmap">{"imports":{"three":"http://cdn.example/three.js"}}</script></body></html>'),
    file('levels/other.html', '<!doctype html><html><body></body></html>'),
  ];
  const restore = tickingClock(300);
  try {
    const result = await platformPreflight(files);
    assert.equal(result.ok, false);
    assert.equal(result.checks.preflight, 'failed');
    assert.equal(result.checks.desktop, 'inconclusive');
    const refused = result.findings.filter(finding => finding.code === 'unreadable-file');
    assert.equal(refused.length, 1);
    assert.equal(refused[0]!.severity, 'blocker');
    assert.deepEqual([refused[0]!.path, refused[0]!.more], ['levels/big.html', ['levels/next.html', 'levels/other.html']]);
    assert.equal(refused[0]!.title, 'Could not read 3 pages.');
    assert.match(refused[0]!.detail!, /^The check gives itself 72 seconds to read a game's pages and scripts, and this game used them before these pages were read\./);
    /* The import map on a page that was not read is not judged, by module paths or by the
       rules that read a page as text, and the refusal is why: both say so when it is read. */
    assert.deepEqual(codes(result, 'blocker'), ['unreadable-file']);
    restore();
    const again = await platformPreflight(files);
    assert.deepEqual(codes(again, 'blocker'), ['import-map-remote-target', 'outbound-origin']);
  } finally { restore(); }
});
