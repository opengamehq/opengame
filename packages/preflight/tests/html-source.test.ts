import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { HTML_LIMITS, inlineScripts, pageFactsWithin, parseDocument } from '../src/html-source';

type Node = DefaultTreeAdapterTypes.Node;

/** Everything parse5 decided, without the parent links: names, namespaces, attributes,
 * text, comments, the doctype, the document mode and each template's own fragment. */
function shape(node: Node): unknown {
  const out: Record<string, unknown> = { name: node.nodeName };
  if ('mode' in node) out.mode = node.mode;
  if ('tagName' in node) { out.ns = node.namespaceURI; out.attrs = node.attrs.map(({ name, value, namespace, prefix }) => ({ name, value, namespace, prefix })); }
  if ('value' in node) out.value = node.value;
  if ('data' in node) out.data = node.data;
  if ('publicId' in node) { out.doctype = node.name; out.publicId = node.publicId; out.systemId = node.systemId; }
  if ('content' in node) out.content = shape(node.content);
  if ('childNodes' in node) out.children = node.childNodes.map(shape);
  return out;
}

/* Where HTML parsing is least like reading tags in order: text the parser moves out of a
   table, misnested formatting, raw text and its false ends, foreign content, templates,
   the characters the tokenizer rewrites, and input that stops mid-token. */
const TRICKY = [
  '',
  'plain text, no markup',
  '<!doctype html><html><head><title>a &amp; b</title></head><body><p>one<p>two</body></html>',
  '<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd"><p>quirks?',
  '<table>stray text<tr><td>cell</td>more stray<script>var a = "<td>";</script></tr></table>after',
  '<table><base href="//elsewhere.example/"><tr><td><base href="/inner/"></td></tr></table>',
  '<b><p>misnested</b> formatting</p><i><b>adoption</i> agency</b> tail',
  '<a href="1">one<a href="2">two</a></a><nobr>x<nobr>y',
  '<script>if (a < b && c > d) { document.write("<\\/script>"); }</script><p>after</p>',
  '<script><!-- <script> alert(1) </script> --> still script</script><p>out</p>',
  '<script type="importmap">{"imports":{"three":"./three.js"}}</script><script type=module src=main.js></script>',
  '<style>a::before { content: "</style"; }</style><textarea><b>not bold</b></textarea><title><i>t</i></title>',
  '<xmp><b>raw</b></xmp><noscript><p>ns</p></noscript><iframe><p>frame text</p></iframe><plaintext><b>all text now',
  '<svg viewBox="0 0 1 1"><script>svg < script</script><base href="x"/><foreignObject><p>html again</p></foreignObject><title>t</title></svg>',
  '<math><mi>x</mi><annotation-xml encoding="text/html"><b>html</b></annotation-xml><mglyph></mglyph></math>',
  '<template><tr><td>in a template</td></tr><script>inert()</script></template><div><template shadowrootmode=open>x</template></div>',
  '<select><option>a<optgroup label=g><option>b</select><input><select><table>',
  '<p title="a&amp;b &lt; c &notanentity; &#x1F3AE; &#0; &#xD800;" data-x=unquoted data-y=\'single\' DATA-Z="UPPER" data-y="duplicate">text &amp; &lt;tag&gt; &copy; &nbsp;&#128512;&unknown;</p>',
  'line one\r\nline two\rline three\nnull\u0000byte and form\ffeed and \u{1F3AE} astral \uD83C lone surrogate',
  '<!-- comment --><!--> short<!---> also<!-- a -- b --!> bang<!-- unterminated',
  '<![CDATA[ not cdata in html ]]><svg><![CDATA[ cdata <in> svg ]]></svg><?php echo 1 ?></ > </3>',
  '<div <b>attr soup="x" / y= z=\'1\' =w ">text</div><br/><p/>self closing<img src=a alt="b"/>',
  '<body onload="start()" class=a><body class=b id=late><html lang=en data-late=1><p onclick="go(1)">x',
  '<frameset><frame src=a><noframes>nf</noframes></frameset>',
  '<ul><li>one<li>two<ul><li>nested</ul><dl><dt>t<dd>d<dt>t2</dl><h1>h<h2>h2</h1></h2>',
  '<button>a<button>b</button><form><form>nested</form></form><ruby>r<rt>t<rp>p</ruby>',
  '<canvas width=320 height=640 hidden></canvas><canvas width="320" height="640"></canvas><link rel="MODULEPRELOAD stylesheet" href="./m.js">',
  '<iframe srcdoc="&lt;script type=module&gt;import &quot;./a.js&quot;&lt;/script&gt;"></iframe>',
  '<p>unterminated <b attr="never closed',
  '<p>ends inside a tag <di',
  '<script>ends inside a script, "</scr',
  '</p></div></table></html></body><head></head>late head',
];

/** Every page among this package's fixtures: real exports, written by engines and by hand. */
function fixturePages(folder = resolve(import.meta.dirname, 'fixtures')): string[] {
  const pages: string[] = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) pages.push(...fixturePages(path));
    else if (/\.html?$/i.test(name)) pages.push(readFileSync(path, 'utf8'));
  }
  return pages;
}

test('the bounded parse builds the tree parse5 builds, whatever size of piece it is fed', () => {
  for (const page of TRICKY) {
    const expected = shape(parse(page));
    // One character at a time puts a boundary inside every token, entity and surrogate pair.
    for (const chunkChars of [1, 2, 3, 7, 64, HTML_LIMITS.chunkChars])
      assert.deepEqual(shape(parseDocument(page, { chunkChars })!), expected, `${JSON.stringify(page.slice(0, 60))} in pieces of ${chunkChars}`);
  }
});

test('the bounded parse agrees with parse5 on the fixture pages', () => {
  const pages = fixturePages();
  assert.ok(pages.length >= 2, 'expected the fixtures to hold some HTML to compare on');
  for (const page of pages) {
    const expected = shape(parse(page));
    for (const chunkChars of [997, 65_536, HTML_LIMITS.chunkChars]) assert.deepEqual(shape(parseDocument(page, { chunkChars })!), expected);
  }
});

test('long text, attributes and comments come out whole across many pieces', () => {
  const code = 'var a = "' + 'x'.repeat(300_000) + '"; go( 1 );\n'.repeat(5_000);
  const page = `<!doctype html><body data-big="${'q'.repeat(200_000)}"><!--${'c'.repeat(200_000)}--><script>${code}</script><p>${'word '.repeat(50_000)}</p>`;
  const expected = shape(parse(page));
  assert.deepEqual(shape(parseDocument(page, { chunkChars: 4_096 })!), expected);
  assert.deepEqual(shape(parseDocument(page)!), expected);
  assert.deepEqual(inlineScripts(pageFactsWithin(page)), [code]);
});

test('a page past either bound is not parsed, and says so', () => {
  const cells = '<table><tr>' + '<td class=c>1</td>'.repeat(1_000) + '</tr></table>';
  // Each cell is an element, an attribute and a run of text.
  assert.equal(parseDocument(cells, { units: 2_000 }), null);
  assert.notEqual(parseDocument(cells, { units: 3_100 }), null);
  assert.equal(parseDocument(cells, { chars: cells.length - 1 }), null);
  assert.notEqual(parseDocument(cells, { chars: cells.length }), null);
  assert.deepEqual(pageFactsWithin(cells, { units: 2_000 }), { state: 'too-large', why: 'units', elements: [] });
  assert.deepEqual(pageFactsWithin(cells, { chars: cells.length - 1 }), { state: 'too-large', why: 'length', elements: [] });
  // Attributes count however they arrive: these land on <body> one tag at a time.
  assert.equal(parseDocument('<body a=1 b=2 c=3>'.repeat(500), { units: 600 }), null);
  /* A <template> is two units: its content is a node of its own, and 2,500,000 empty
     templates measured 800 MB where as many empty elements were 440. <html>, <head> and
     <body> are the other three. */
  const templates = '<template></template>'.repeat(100);
  assert.equal(parseDocument(templates, { units: 202 }), null);
  assert.notEqual(parseDocument(templates, { units: 203 }), null);
});

/* 150,000 nested <ul>, 600 KB, took 94 to 111 seconds of the scan's 120 on 6 Dec 2026, and
   <div> 110 to 114: parse5 walks the open elements on most tags, so a page costs its
   elements times its depth. Past the bound the page is not read, and says that depth is
   why. */
test('a page that nests past the depth bound is not parsed, and says that is why', () => {
  // <html> is 1 and <body> 2, so 48 <div> reach 50.
  assert.equal(pageFactsWithin('<div>'.repeat(48), { depth: 50 }).state, 'parsed');
  assert.deepEqual(pageFactsWithin('<div>'.repeat(49), { depth: 50 }), { state: 'too-large', why: 'depth', elements: [] });
  // Closed again, the same elements are never more than three deep.
  assert.equal(pageFactsWithin('<div><i>x</i></div>'.repeat(5_000), { depth: 4 }).state, 'parsed');
  // An element with no end tag still has a depth, and so does one a table or a list puts there.
  assert.equal(pageFactsWithin('<div>'.repeat(47) + '<br>', { depth: 50 }).state, 'parsed');
  assert.equal(pageFactsWithin('<div>'.repeat(48) + '<br>', { depth: 50 }).why, 'depth');
  assert.equal(pageFactsWithin('<table><tr><td>'.repeat(20), { depth: 50 }).why, 'depth');
  assert.equal(pageFactsWithin('<svg>' + '<g>'.repeat(48), { depth: 50 }).why, 'depth');
  assert.equal(pageFactsWithin('<b>'.repeat(49), { depth: 50 }).why, 'depth');
  // At the real bound, and in the time it takes to say no. Each of these ran for over 90 seconds.
  for (const tag of ['ul', 'div']) {
    const began = performance.now();
    assert.deepEqual(pageFactsWithin(`<${tag}>`.repeat(150_000)), { state: 'too-large', why: 'depth', elements: [] });
    assert.ok(performance.now() - began < 10_000, `${tag}: ${Math.round(performance.now() - began)} ms`);
  }
  assert.equal(pageFactsWithin('<div>'.repeat(HTML_LIMITS.depth - 2)).state, 'parsed');
  assert.equal(pageFactsWithin('<div>'.repeat(HTML_LIMITS.depth - 1)).why, 'depth');
});

test('the rules are given every element they read, in document order, and nothing from a template', () => {
  const page = '<base href="/a/"><link rel=modulepreload href=m.js><svg><script>svg()</script><base href="/svg/"></svg>'
    + '<p onclick="tap()">x</p><template><script>inert()</script></template><canvas width=1 height=2></canvas>'
    + '<script type="text/plain">data</script><script src="a.js">ignored()</script><iframe srcdoc="<p>"></iframe><script type=" Module ">import "./a.js"</script>';
  const facts = pageFactsWithin(page);
  assert.equal(facts.state, 'parsed');
  assert.deepEqual(facts.elements.map(element => `${element.html ? '' : 'foreign:'}${element.tagName}`),
    ['base', 'link', 'foreign:script', 'foreign:base', 'p', 'canvas', 'script', 'script', 'iframe', 'script']);
  assert.deepEqual(inlineScripts(facts), ['svg()', 'tap()', 'import "./a.js"']);
});

/* The memory bound, measured where it binds: a child process with a small heap. parse5
   alone needs about 31 bytes a character for these strings before anything reads them,
   so this 24 MB page is about 750 MB there; flattened it is the page two or three times
   over. The child gets 160 MB. Without the flattening between pieces, or without the
   joined text runs, it dies as the scan worker did on 3 Dec 2026. */
test('a 24 MB page of long strings parses inside a 160 MB heap', () => {
  const directory = mkdtempSync(join(tmpdir(), 'og-html-source-'));
  try {
    const child = join(directory, 'child.ts');
    writeFileSync(child, `
      import { parseDocument } from ${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, '../src/html-source.ts')).href)};
      const page = '<!doctype html><body data-art="' + 'a'.repeat(6_000_000) + '"><!--' + 'c'.repeat(6_000_000) + '--><script>const ASSET="' + 'b'.repeat(6_000_000) + '";'
        + 'tick( 1 ); '.repeat(550_000) + '</script>';
      const document = parseDocument(page);
      let nodes = 0;
      const pending = [document];
      while (pending.length) { const node = pending.pop(); nodes++; if (node.childNodes) for (const next of node.childNodes) pending.push(next); }
      process.stdout.write(JSON.stringify({ chars: page.length, nodes }));
    `);
    const run = spawnSync(process.execPath, ['--max-old-space-size=160', '--import', 'tsx', child], { cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8', timeout: 120_000 });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    const result = JSON.parse(run.stdout);
    assert.ok(result.chars > 24_000_000 && result.nodes >= 6, run.stdout);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
