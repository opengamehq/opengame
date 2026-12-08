import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { calleeName, Names, parseScript, scriptFactsWithin, SCRIPT_LIMITS, type ScriptFacts, type ScriptNode } from '../src/script-source';
import { platformPreflight } from '../src/platform';
import type { PreflightFile } from '../src/index';

/* The reading the rules did until 5 Dec 2026, kept here as the thing to agree with: parse
   the whole script, then walk the whole tree. Imports as module-paths.ts found them, call
   names as engine-findings.ts did, the orientation lock and listeners as platform.ts did. */
function wholeTree(text: string): Omit<ScriptFacts, 'state'> & { state: 'parsed' | 'unparsed' } {
  const facts = { state: 'unparsed' as 'parsed' | 'unparsed', imports: [] as ScriptFacts['imports'], modalDialog: false, portraitLock: false, touch: false, desktop: false };
  const root = parseScript(text);
  if (!root) return facts;
  facts.state = 'parsed';
  const pending: ScriptNode[] = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type)) {
      const source = node.source as ScriptNode | undefined;
      if (typeof source?.value === 'string') facts.imports.push({ value: source.value, dynamic: node.type === 'ImportExpression', line: text.slice(0, Number(source.start ?? 0)).split('\n').length });
    }
    if (node.type === 'NewExpression' || node.type === 'CallExpression') {
      const callee = calleeName(node.callee);
      const first = (Array.isArray(node.arguments) ? node.arguments[0] : undefined) as ScriptNode | undefined;
      if (node.type === 'CallExpression' && /^(?:(?:window|globalThis)\.)?(?:alert|confirm|prompt)$/.test(callee)) facts.modalDialog = true;
      facts.portraitLock ||= /^(?:window\.)?screen\.orientation\.lock$/.test(callee) && first?.type === 'Literal' && /^portrait(?:-primary|-secondary)?$/.test(String(first.value));
      if (callee.endsWith('.addEventListener') || callee === 'addEventListener') {
        const event = first?.type === 'Literal' ? first.value : null;
        facts.touch ||= typeof event === 'string' && /^touch(?:start|move|end)$/.test(event);
        facts.desktop ||= typeof event === 'string' && /^(?:key(?:down|up)|mouse(?:down|move|up)|pointer(?:down|move|up)|click)$/.test(event);
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) { for (const child of value) if (child && typeof child === 'object' && 'type' in child) pending.push(child as ScriptNode); }
      else if (value && typeof value === 'object' && 'type' in value) pending.push(value as ScriptNode);
    }
  }
  return facts;
}

/* Every place acorn hands a statement back to something that reads it again, and every
   shape the rules look for, in both grammars. The reader replaces a finished statement
   with an empty one, so the cases that matter are the ones where acorn looks back: an
   export's declaration, a for-in over a declaration, a label, a directive, a pattern that
   began life as an expression. */
const SYNTAX = [
  'import a from "./a.js";\nimport * as b from "./b.js";\nimport "./side.js";\nexport { c } from "./c.js";\nexport * from "./d.js";\nexport * as e from "./e.js";',
  'export const one = 1, { two, three: [four] } = thing;\nexport function five() { return import("./five.js"); }\nexport class Six { static { import("./six.js"); } }\nexport default async function () { await import("./seven.js"); }',
  'export var a = 1;\nexport var a2 = 2;\nexport let b = () => import("./b.js");\nexport { a as default, b as "string name" };',
  'export const dup = 1; export const dup = 2;',
  'let a; let a;', 'var a; let a;', 'let a; var a;', 'function a() {} let a;', 'let a; function a() {}', 'var a; var a; function a() {} function a() {}',
  'try {} catch (e) { var e; }', 'try {} catch (e) { let e; }', 'function f(a) { let a; }', 'function f() { let a; { var a; } }', 'class A {} class A {}', 'import a from "./a.js"; let a;',
  Array.from({ length: 200 }, (_, i) => `function f${i}() {}`).join(';') + '; import "./many.js";',
  Array.from({ length: 200 }, (_, i) => `function f${i}() {}`).join(';') + '; function f77() {} import "./many-then-a-second.js";',
  Array.from({ length: 200 }, (_, i) => `let v${i} = ${i};`).join('') + 'let v150; import("./redeclared-late.js");',
  Array.from({ length: 200 }, (_, i) => `var v${i} = ${i};`).join('') + 'let v150; import("./var-then-let.js");',
  Array.from({ length: 200 }, (_, i) => `let v${i} = ${i};`).join('') + '{ let v150; } function g(v150) { var v3; } import("./shadowing-is-fine.js");',
  'export { missing };',
  'const load = (name) => import(`./levels/${name}.js`);\nconst fixed = import("./fixed.js", { with: { type: "json" } });\nif (x) { import("./lazy.js").then(m => m.go()); }',
  '"use strict";\nfunction f() { "use strict"; with (a) {} }',
  'function sloppy() { with (a) { b(); } }\nfunction strict() { "use strict"; return 010; }',
  '"use strict"; var let = 1;',
  'for (var i in obj) step(i);\nfor (const [k, v] of Object.entries(o)) { alert(k); }\nfor (let i = 0, n = a.length; i < n; i++) window.confirm("x");\nfor (var x = 1 in obj) {}\nfor await (const item of stream) use(item);',
  'outer: for (;;) { inner: while (true) { if (a) continue outer; else break inner; } }\nlabel: { break label; }\ndup: dup: ;',
  'switch (import("./in-test.js"), k) { case alert("in a test"): go(); break; case 2: { prompt("p"); } default: import("./in-default.js"); }',
  'const { a, b: [c = import("./default-in-pattern.js")], ...rest } = source;\n[a, b] = [b, a];\n({ a, b } = pair);\nvar f = ({ x }, [y], z = 1, ...more) => x + y;\nasync (a, { b }) => { await b; };',
  'screen.orientation.lock("portrait-primary");',
  'window.screen.orientation.lock("portrait").catch(() => {});',
  'screen.orientation.lock("landscape"); screen.orientation?.lock?.("portrait-secondary");',
  'screen.orientation.lock(mode); screen["orientation"].lock("portrait");',
  'window.addEventListener("touchstart", onTouch, { passive: true });\ncanvas.addEventListener("keydown", (e) => { document.addEventListener("pointerdown", go); });',
  'addEventListener("click", go); el.addEventListener(type, go); new Thing.addEventListener("touchmove");',
  'class Game { #secret = 1; static count = 0; get value() { return this.#secret; } static { globalThis.alert("static block"); } async *run() { yield* this.steps(); } [computed]() {} }',
  'function* gen() { yield 1; }\nasync function main() { for await (const x of y) {} try { await go(); } catch { window.alert("failed"); } finally { done(); } }',
  'const re = /[/]\\/(?<name>x)/giu; const div = a / b / c; if (x) /re/.test(y); x = y\n/re/g.exec(z);',
  'const t = `a ${b} c ${`nested ${import("./in-template.js")}`}`; tag`x${y}`; String.raw`\\u{zzz}`;',
  'label: function hoisted() {}\nif (a) function inIf() {} else function inElse() {}',
  'var a = 1\nvar b = 2\n;[a, b].forEach(alert)\n++a\nreturn a',
  'do x++; while (x < 5) y();\nif (a) b(); else if (c) d(); else { e(); }\nwhile (x) confirm("again?");\ntry {} catch ({ message }) {}',
  'new Foo; new Foo(); new (bar())(); new a.b.c(1); a?.b?.(); a?.[b]; x ??= y; x ||= z; 1_000n ** 2n;',
  'const o = { a, b() {}, get c() { return 1; }, set c(v) {}, async *d() {}, [e]: 1, "f": 2, 3: 4, ...g, __proto__: null };',
  'await top; import.meta.url; const { default: d } = await import("./top-level-await.js");',
  '<!-- an html comment line\nalert("classic only");\n--> and its end',
  'var yield = 1, await = 2, async = 3, of = 4, get = 5; async\nfunction f() {}',
  'a = b ? c : d ? e : f; g = (h, i); j = k in l; m = n instanceof o; delete p.q; void 0; typeof r;',
  'if (a) { b; } else c; { let d; { const e = 1; { var f; } } }',
  'function outer() { function inner() { return () => { return function deep() { import("./deep.js"); prompt("deep"); }; }; } }',
  'this is not javascript at all {{{',
  'import a from "./ok.js"; this is not',
  '',
  ';;;',
  '#!/usr/bin/env node\nimport "./after-hashbang.js";',
];

function compare(text: string, label: string, ordered: boolean) {
  const expected = wholeTree(text), actual = scriptFactsWithin(text);
  const key = (item: ScriptFacts['imports'][number]) => `${item.line}:${item.dynamic}:${item.value}`;
  const sorted = (items: ScriptFacts['imports']) => items.map(key).sort();
  assert.equal(actual.state, expected.state, `${label}: state`);
  assert.deepEqual(ordered ? actual.imports.map(key) : sorted(actual.imports), ordered ? expected.imports.map(key) : sorted(expected.imports), `${label}: imports`);
  assert.deepEqual([actual.modalDialog, actual.portraitLock, actual.touch, actual.desktop],
    [expected.modalDialog, expected.portraitLock, expected.touch, expected.desktop], `${label}: calls`);
}

test('one pass that keeps no tree reads what a walk of the whole tree read', () => {
  /* In the same order too, with one exception this names: acorn makes a switch case's
     statements before its test, so the old walk met a `case` test's imports after the
     statements under it. */
  for (const text of SYNTAX) compare(text, JSON.stringify(text.slice(0, 50)), !text.startsWith('switch'));
});

/* Real scripts, from wherever this package's own parser is installed: bundles, CommonJS,
   modules, minified and not. acorn, parse5, esbuild and tsx are there in any checkout that
   can run this test; the rest are read when they happen to be. */
function installedScripts(): string[] {
  const acorn = createRequire(import.meta.url).resolve('acorn');
  const modules = acorn.slice(0, acorn.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length);
  const found: string[] = [];
  const names = ['acorn/dist', 'parse5/dist', 'parse5/dist/tokenizer', 'parse5/dist/parser', 'esbuild/lib', 'tsx/dist', 'typescript/lib', 'react-dom/cjs', 'react/cjs',
    'three/build', 'zod/lib', 'zod/v4/core', 'next/dist/compiled/react-dom/cjs', 'next/dist/server', 'happy-dom/lib/nodes/element', '@supabase/supabase-js/dist/module', 'postcss/lib'];
  for (const name of names) {
    let entries: string[] = [];
    try { entries = readdirSync(join(modules, name)); } catch { continue; }
    for (const entry of entries) {
      const path = join(modules, name, entry);
      if (/\.(?:[cm]?js)$/.test(entry) && statSync(path).isFile() && statSync(path).size < 12_000_000) found.push(path);
    }
  }
  return found;
}

test('and agrees with it on every script it can find installed here', () => {
  const scripts = installedScripts();
  assert.ok(scripts.length >= 12, `expected a corpus of real scripts, found ${scripts.length}`);
  let parsed = 0, imports = 0;
  for (const path of scripts) {
    const text = readFileSync(path, 'utf8');
    compare(text, path, false);
    const facts = scriptFactsWithin(text);
    if (facts.state === 'parsed') parsed++;
    imports += facts.imports.length;
  }
  // A corpus where nothing parsed or nothing imported would agree about nothing.
  assert.ok(parsed >= 12 && imports >= 12, `${parsed} parsed, ${imports} imports`);
});

test('what is held is one statement, so many statements cost what one does', () => {
  const statement = (i: number) => `var a${i} = function (x) { return x * ${i} + Math.sin(x); };\n`;
  let many = '';
  for (let i = 0; i < 20_000; i++) many += statement(i);
  // About 320,000 nodes in all, sixteen at a time.
  const tight = { liveNodes: 20_100, nodes: SCRIPT_LIMITS.nodes };
  assert.equal(scriptFactsWithin(many + 'import("./last.js");', tight).state, 'parsed');
  assert.deepEqual(scriptFactsWithin(many + 'import("./last.js");', tight).imports, [{ value: './last.js', line: 20_001, dynamic: true }]);
  // Nested blocks hand their statements back as they finish, at every depth.
  const nested = 'function outer() {\n' + '  if (ready) { for (const item of list) { step(item); step(item); step(item); } }\n'.repeat(5_000) + '}\nimport("./after.js");';
  assert.equal(scriptFactsWithin(nested, { liveNodes: 5_200, nodes: SCRIPT_LIMITS.nodes }).state, 'parsed');
});

/* The count above is the reader's own arithmetic. This is the memory itself, in a child
   with a small heap: 400,000 statements are 6.4 million nodes, about 900 MB as a tree, and
   the child has 192 MB. A reader that counted a statement as released and went on holding
   it would pass every other test here and die in this one. */
test('a 21 MB script of ordinary statements is read inside a 192 MB heap', () => {
  const directory = mkdtempSync(join(tmpdir(), 'og-script-source-'));
  try {
    const child = join(directory, 'child.ts');
    writeFileSync(child, `
      import { scriptFactsWithin } from ${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, '../src/script-source.ts')).href)};
      const lines = [];
      for (let i = 0; i < 400_000; i++) lines.push('var a' + i + '=function(x){return x*' + i + '+Math.sin(x)};');
      const text = 'import "./first.js";\\n' + lines.join('\\n') + '\\nscreen.orientation.lock("portrait");';
      const facts = scriptFactsWithin(text);
      process.stdout.write(JSON.stringify({ chars: text.length, state: facts.state, imports: facts.imports, portraitLock: facts.portraitLock }));
    `);
    const run = spawnSync(process.execPath, ['--max-old-space-size=192', '--import', 'tsx', child], { cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8', timeout: 180_000 });
    assert.equal(run.status, 0, run.stderr.slice(-600));
    const result = JSON.parse(run.stdout);
    assert.ok(result.chars > 21_000_000, run.stdout);
    assert.deepEqual([result.state, result.imports, result.portraitLock], ['parsed', [{ value: './first.js', line: 1, dynamic: false }], true]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('a script past either bound is not read, and nothing half-read is kept', () => {
  // One statement that is one array: held whole until it ends.
  const literal = 'import "./first.js"; alert(1); screen.orientation.lock("portrait");\nvar D = [' + '0,'.repeat(50_000) + '0];';
  const held = scriptFactsWithin(literal, { liveNodes: 40_000, nodes: SCRIPT_LIMITS.nodes });
  assert.deepEqual(held, { state: 'too-large', why: 'statement', imports: [], modalDialog: false, portraitLock: false, touch: false, desktop: false });
  assert.equal(scriptFactsWithin(literal, { liveNodes: 60_000, nodes: SCRIPT_LIMITS.nodes }).state, 'parsed');
  // Many small statements pass the first bound and meet the second, which is time: three
  // nodes a statement, and the program.
  const long = 'go();\n'.repeat(30_000);
  assert.equal(scriptFactsWithin(long, { liveNodes: SCRIPT_LIMITS.liveNodes, nodes: 90_000 }).why, 'total');
  assert.equal(scriptFactsWithin(long, { liveNodes: SCRIPT_LIMITS.liveNodes, nodes: 90_001 }).state, 'parsed');
  /* Both grammars count. `with` is refused by the module grammar, at the end here, so the
     script is read nearly twice: 90,000 nodes and the three `with` makes before it is
     refused, then all 90,005 again as a classic script. */
  const sloppy = long + 'with (a) b;';
  assert.equal(scriptFactsWithin(sloppy, { liveNodes: SCRIPT_LIMITS.liveNodes, nodes: 180_000 }).why, 'total');
  assert.equal(scriptFactsWithin(sloppy, { liveNodes: SCRIPT_LIMITS.liveNodes, nodes: 180_010 }).state, 'parsed');
});

/* acorn asks its scope for every name a module exports, and each of those is there. The
   first version of the name lists answered only a miss from its Set, so this module was
   quadratic: this reading took 28 seconds at 100,000 names on 6 Dec 2026, and the whole
   check ran past the scan's 120 at 260,000. It takes 0.24 seconds on Node 22 and 0.29 on
   Node 18 now; the bound is over thirty times that, for a loaded runner, and a third of
   what it was. */
test('a module that exports a hundred thousand names is read in linear time', () => {
  const names = Array.from({ length: 100_000 }, (_, i) => `a${i}`);
  const began = performance.now();
  const facts = scriptFactsWithin(`var ${names.join(',')};export{${names.join(',')}};import "./after.js";`);
  const took = performance.now() - began;
  assert.equal(facts.state, 'parsed');
  assert.deepEqual(facts.imports.map(item => item.value), ['./after.js']);
  assert.ok(took < 10_000, `${Math.round(took)} ms`);
  // What the lookups are for still holds in a large scope: an export of nothing is refused,
  // and so is a second `let`, by a module and then by a script.
  const some = names.slice(0, 200);
  assert.equal(scriptFactsWithin(`var ${some.join(',')};export{a7,a150};`).state, 'parsed');
  assert.equal(scriptFactsWithin(`var ${some.join(',')};export{a7,nowhere};`).state, 'unparsed');
  assert.equal(scriptFactsWithin(`let ${some.join(',')};let a150;`).state, 'unparsed');
  assert.equal(scriptFactsWithin(`var ${some.join(',')};var a150;export{a150};`).state, 'parsed');
});

test('the name lists answer as an array answers, before and after they grow a map', () => {
  for (const size of [0, 5, 63, 64, 65, 500]) {
    const names = new Names(), plain: string[] = [];
    const add = (...more: string[]) => { assert.equal(names.push(...more), plain.push(...more)); };
    // Repeats on purpose: `var a; var a` declares a name twice, and the first place is the answer.
    for (let i = 0; i < size; i++) add(`n${i % 40}`, `m${i}`);
    const asked = ['n0', 'n39', 'm0', `m${size - 1}`, 'never', '', 'constructor', '__proto__', 'toString'];
    for (const name of asked) assert.equal(names.indexOf(name), plain.indexOf(name), `${name} of ${size}`);
    // Pushed after the first question, one at a time and several at once, repeats among them.
    add('late'); add('m0', 'later', 'later', 'late');
    for (const name of [...asked, 'late', 'later']) assert.equal(names.indexOf(name), plain.indexOf(name), `${name} of ${size}, later`);
    assert.equal(names.indexOf('late', 3), plain.indexOf('late', 3));
    assert.equal(names[0], plain[0]);
    assert.equal(names.length, plain.length);
  }
});

/* acorn asks each scope's name lists `indexOf` on every declaration, and in a module every
   top-level function is one: 200,000 of them is twenty billion comparisons, half a minute
   on a fast machine. With the lists backed by a Set it is well under a second, so the
   margin here is wide enough for a loaded gate runner and still fails without it. */
test('two hundred thousand top-level declarations are read in linear time', () => {
  let flat = '';
  for (let i = 0; i < 200_000; i++) flat += `function f${i}(a){return a+${i}}`;
  const started = performance.now();
  const facts = scriptFactsWithin(flat + 'import("./end.js");');
  const seconds = (performance.now() - started) / 1000;
  assert.equal(facts.state, 'parsed');
  assert.equal(facts.imports.length, 1);
  assert.ok(seconds < 12, `took ${seconds.toFixed(1)} s`);
  // And the lists still refuse what they refused: a second declaration, however far apart.
  assert.equal(scriptFactsWithin(flat + 'let f150000;').state, 'unparsed');
  assert.equal(wholeTree('function a(){} let a;').state, 'unparsed');
});

test('a call is named by its chain, however long the chain is', () => {
  // An optional call is wrapped in a ChainExpression; the call is the node inside it.
  const callee = (code: string) => {
    const expression = (parseScript(code)!.body as ScriptNode[])[0]!.expression as ScriptNode;
    return calleeName((expression.type === 'ChainExpression' ? expression.expression as ScriptNode : expression).callee);
  };
  assert.deepEqual(['go()', 'a.b.c()', 'a?.b?.c()', 'a["b"].c()', 'a[b].c()', 'make().then()', '(x, y)()', 'this.go()', 'a.b[0]()'].map(callee),
    ['go', 'a.b.c', 'a.b.c', 'a.b.c', '.c', '.then', '', '.go', '']);
  // 100,000 links. Recursion ran out of stack here, and the script read as unparseable.
  const long = `screen.orientation.lock("portrait");\nwindow${'.next'.repeat(100_000)}.addEventListener("keydown", go);`;
  const facts = scriptFactsWithin(long);
  assert.deepEqual([facts.state, facts.portraitLock, facts.desktop], ['parsed', true, true]);
});

test('an import is on the line it was always on', () => {
  const text = '// one\n/* two\n three */ import a from "./a.js";\n\n\nconst b = import(\n  "./b.js"\n);\r\nexport * from "./c.js";';
  assert.deepEqual(scriptFactsWithin(text).imports, wholeTree(text).imports);
  assert.deepEqual(scriptFactsWithin(text).imports.map(item => item.line), [9, 7, 3]);
});

const file = (path: string, content: string): PreflightFile => ({ path, size: Buffer.byteLength(content), text: async () => content });

/* The second failure of 5 Dec 2026. `pending.push(...children)` passes every child as an
   argument, and V8 gives up near 120,000 of them: an inline script of 800,000 statements
   threw RangeError out of the modal dialog rule, the check exited 1, and the scan recorded
   an outage of ours three times over. */
test('a script with several hundred thousand statements is read, not a stack overflow', async () => {
  const code = 'tick(1);\n'.repeat(300_000) + 'alert("done"); window.addEventListener("keydown", go);';
  for (const files of [
    [file('index.html', `<!doctype html><html><body><canvas></canvas><script>${code}</script></body></html>`)],
    [file('index.html', '<!doctype html><html><body><canvas></canvas><script src="game.js"></script></body></html>'), file('game.js', code)],
  ]) {
    const result = await platformPreflight(files);
    assert.equal(result.ok, true);
    assert.equal(result.checks.desktop, 'passed');
    assert.ok(result.findings.some(finding => finding.code === 'engine-modal-dialog'));
    assert.equal(result.findings.some(finding => finding.code === 'script-not-parsed'), false);
  }
});

test('a page with several hundred thousand elements under one parent is read too', async () => {
  const page = `<!doctype html><html><body><canvas></canvas>${'<i>x</i>'.repeat(200_000)}<script>screen.orientation.lock("portrait")</script></body></html>`;
  const result = await platformPreflight([file('index.html', page)]);
  assert.equal(result.checks.desktop, 'failed');
});
