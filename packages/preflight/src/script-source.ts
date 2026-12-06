import { parse, Parser } from 'acorn';
import { remembered, runOutOfTime, runSpending, RUN_BUDGET, type Spending } from './parse-run';

export type ScriptNode = { type: string; [key: string]: unknown };

/** Both module and classic script grammar occur in uploaded browser builds. */
export function parseScript(source: string): ScriptNode | null {
  try { return parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowReturnOutsideFunction: true }) as unknown as ScriptNode; }
  catch {
    try { return parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true }) as unknown as ScriptNode; }
    catch { return null; }
  }
}

/* WHAT THE RULES READ FROM A SCRIPT, FROM ONE PASS THAT NEVER HOLDS THE WHOLE TREE.

   Until 5 Dec 2026 three rules each called parseScript on every script and walked the
   tree it returned: module paths for imports, the engine findings for call names, the
   desktop check for an orientation lock and its listeners. acorn's tree costs 110 to 160
   bytes a node and minified code is about half a node a byte, so a 16.5 MB script was
   967 MB of tree, built three times, inside the 1,024 MB the scan gives this check
   (platform.deploy.preflightMemoryMb). A creator's 37 MB single-file game ended
   scan_exhausted three times on 3 Dec 2026, as a fault of ours that no retry could fix.

   Now a statement is read the moment acorn finishes it, and what goes back into the
   block, the program, the switch case or the static block that holds it is an empty
   statement with the same span. Those four lists are the only places acorn never looks
   at a statement again; a statement it does go back to (an export's declaration, the body
   of an `if`, a loop or a label) is left whole and is read with the statement around it.
   Each node is still read exactly once. What stays in memory is the statement being read
   and one small object for each finished one.

   TWO BOUNDS, because one statement can still be anything: `liveNodes` is the nodes held
   at once (a single array literal of three million numbers is one statement), and
   `nodes` is the nodes made in all, which is time. Past either the script is not read,
   and scriptFacts says "too-large" instead of guessing. index.ts turns that into a
   finding that names the file, and the desktop check reads it as it reads a script acorn
   cannot parse: inconclusive, never passed.

   `nodes` IS COUNTED OVER EVERY SCRIPT OF ONE CHECK since 6 Dec 2026, not over each. It
   was a bound on time that ten scripts could each spend: ten of 29 million nodes took
   110 to 119 seconds of the scan's 120. Both grammars count, since a script the module
   grammar refuses near its end has been read nearly twice. The check's clock is asked
   here too (parse-run.ts, RUN_BUDGET). Outside a check a reading counts from nothing. */
export const SCRIPT_LIMITS = { liveNodes: 2_500_000, nodes: RUN_BUDGET.scriptNodes };
/** Why a script was not read: one statement too large, the check's node count, or its time. */
export type ScriptRefusal = 'statement' | 'total' | 'time';

class TooLarge extends Error { constructor(readonly why: ScriptRefusal) { super(why); } }

const isNode = (value: unknown): value is ScriptNode => Boolean(value && typeof value === 'object' && 'type' in value);

/** Every node under `root`, parents first and in source order. A loop, never recursion or
 * a spread: `pending.push(...children)` passes each child as an argument, and a script
 * with a few hundred thousand statements overflowed the stack there, which ended the
 * whole check with exit 1 (the second failure of 5 Dec 2026). */
function walk(root: ScriptNode, visit: (node: ScriptNode) => void) {
  const pending: ScriptNode[] = [root];
  while (pending.length) {
    const node = pending.pop()!;
    visit(node);
    const values = Object.values(node);
    for (let i = values.length - 1; i >= 0; i--) {
      const value = values[i];
      if (Array.isArray(value)) { for (let j = value.length - 1; j >= 0; j--) if (isNode(value[j])) pending.push(value[j]); }
      else if (isNode(value)) pending.push(value);
    }
  }
}

/* acorn keeps the names a scope declares in three arrays and asks `indexOf` of them on
   every declaration, to refuse a second `let a`. In a module every top-level function is
   such a declaration, so a flat bundle of 370,000 functions was 68 billion comparisons:
   84 seconds for a 30 MB page on 5 Dec 2026, against a check that has 120. The same
   arrays with the same two methods, and once a scope is large a Map behind them from
   each name to the first place it stands.

   The first version kept a Set and answered only a miss from it; a name that was there
   still went to the array. acorn asks for every name a module exports, and each of those
   is a hit, so `var a0, ..., aN; export { a0, ..., aN }` was quadratic again: 28 to 33
   seconds at 100,000 names, and past the scan's 120 at 260,000 (3.8 MB). */
export class Names extends Array<string> {
  first?: Map<string, number>;
  override push(...names: string[]) {
    if (this.first) for (let i = 0; i < names.length; i++) if (!this.first.has(names[i]!)) this.first.set(names[i]!, this.length + i);
    return super.push(...names);
  }
  override indexOf(name: string, from?: number) {
    // acorn never passes `from`. If it ever does, the array's own answer is the right one.
    if (from !== undefined || this.length < 64) return super.indexOf(name, from);
    if (!this.first) {
      this.first = new Map();
      for (let i = 0; i < this.length; i++) if (!this.first.has(this[i]!)) this.first.set(this[i]!, i);
    }
    return this.first.get(name) ?? -1;
  }
}

type Reading = { live: number; spending: Spending; whole: boolean; visit: (node: ScriptNode) => void; limits: typeof SCRIPT_LIMITS };
type Spanned = ScriptNode & { start: number; end: number };
/* acorn's plugin surface, which its type declarations leave out: startNode and startNodeAt
   are where every node is made, parseStatement and parseExportDeclaration are methods its
   own plugins override, and enterScope is where a scope's three name lists are made
   (acorn only ever pushes to them, asks indexOf, and reads the first). The version is pinned exactly in package.json, and
   tests/script-facts.test.ts compares this reader with a walk of the whole tree over every
   script it can find in node_modules. */
type AcornBase = new (options: object, input: string) => {
  og?: Reading;
  scopeStack: { var: string[]; lexical: string[]; functions: string[] }[];
  enterScope(flags: number): void;
  parse(): unknown;
  startNode(): unknown;
  startNodeAt(position: number, location: unknown): unknown;
  parseStatement(context: string | null | undefined, topLevel: unknown, exports: unknown): Spanned;
  parseExportDeclaration(node: unknown): unknown;
};
const Streaming = (Parser as unknown as { extend(plugin: (base: AcornBase) => AcornBase): AcornBase }).extend((Base) => class extends Base {
  count() {
    const state = this.og;
    if (!state) return;
    if (++state.live > state.limits.liveNodes) throw new TooLarge('statement');
    const made = ++state.spending.scriptNodes;
    if (made > state.limits.nodes) throw new TooLarge('total');
    // Once in 1,024 nodes: asking the clock costs more than making a node.
    if (!(made & 1023) && runOutOfTime()) throw new TooLarge('time');
  }
  enterScope(flags: number) {
    super.enterScope(flags);
    const scope = this.scopeStack[this.scopeStack.length - 1]!;
    scope.var = new Names(); scope.lexical = new Names(); scope.functions = new Names();
  }
  startNode() { this.count(); return super.startNode(); }
  startNodeAt(position: number, location: unknown) { this.count(); return super.startNodeAt(position, location); }
  /* `export const a = 1` hands its declaration straight back to parseExport, which reads
     the names it declares. That one statement stays whole. */
  parseExportDeclaration(node: unknown) { this.og!.whole = true; return super.parseExportDeclaration(node); }
  parseStatement(context: string | null | undefined, topLevel: unknown, exports: unknown) {
    const state = this.og!;
    const whole = context != null || state.whole;
    state.whole = false;
    const before = state.live;
    const statement = super.parseStatement(context, topLevel, exports);
    if (whole) return statement;
    walk(statement, state.visit);
    state.live = before + 1;
    return { type: 'EmptyStatement', start: statement.start, end: statement.end };
  }
});

/** Read `source` once, calling `visit` on every node. "unparsed" is a script acorn refuses
 * in both grammars; "too-large" is one past `limits` or past what the check has left, and
 * comes with which. Nothing `visit` saw in an attempt that did not end "parsed" may be
 * kept, so the caller starts over on each `begin`. */
export function readScript(source: string, begin: () => (node: ScriptNode) => void, limits = SCRIPT_LIMITS): { state: 'parsed' | 'unparsed' } | { state: 'too-large'; why: ScriptRefusal } {
  const spending = runSpending();
  // A check that has nothing left answers before acorn reads a character.
  if (runOutOfTime()) return { state: 'too-large', why: 'time' };
  if (spending.scriptNodes >= limits.nodes) return { state: 'too-large', why: 'total' };
  for (const sourceType of ['module', 'script']) {
    const parser = new Streaming({ ecmaVersion: 'latest', sourceType, allowReturnOutsideFunction: true }, source);
    parser.og = { live: 0, spending, whole: false, visit: begin(), limits };
    try { parser.parse(); return { state: 'parsed' }; }
    catch (error) { if (error instanceof TooLarge) return { state: 'too-large', why: error.why }; }
  }
  return { state: 'unparsed' };
}

export type ScriptImport = { value: string; line: number; dynamic: boolean };
export type ScriptFacts = {
  state: 'parsed' | 'unparsed' | 'too-large';
  /** With "too-large": which bound. */
  why?: ScriptRefusal;
  /** Static and dynamic imports with a literal specifier, last in the source first, which
   * is the order the walk of the whole tree found them in. */
  imports: ScriptImport[];
  /** `alert`, `confirm` or `prompt` is called, bare or on window or globalThis. */
  modalDialog: boolean;
  /** `screen.orientation.lock("portrait...")`. */
  portraitLock: boolean;
  touch: boolean;
  desktop: boolean;
};

/** `window.screen.orientation.lock` for the callee of that call: identifiers and member
 * names joined by dots, with an empty head where the chain starts from anything else
 * (`make().then` is `.then`). A loop: a chain can be as long as its author likes, and the
 * recursive version of this overflowed the stack on one of 100,000 links, which read as a
 * script that could not be parsed. */
export function calleeName(value: unknown): string {
  const names: string[] = [];
  let head = '';
  for (let node = value; isNode(node);) {
    if (node.type === 'Identifier') { head = String(node.name); break; }
    if (node.type === 'ChainExpression') { node = node.expression; continue; }
    if (node.type !== 'MemberExpression') break;
    const property = node.property as ScriptNode | undefined;
    const name = node.computed ? property?.value : property?.name;
    if (typeof name !== 'string') break;
    names.push(name);
    node = node.object;
  }
  return names.length ? `${head}.${names.reverse().join('.')}` : head;
}

const IMPORTING = new Set(['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression']);

function readFacts(source: string, limits = SCRIPT_LIMITS): ScriptFacts {
  let found: { value: string; start: number; dynamic: boolean }[] = [];
  const facts: ScriptFacts = { state: 'unparsed', imports: [], modalDialog: false, portraitLock: false, touch: false, desktop: false };
  const clear = () => { found = []; facts.modalDialog = facts.portraitLock = facts.touch = facts.desktop = false; };
  const read = readScript(source, () => {
    clear();
    return (node) => {
      if (IMPORTING.has(node.type)) {
        const specifier = node.source as ScriptNode | undefined;
        if (typeof specifier?.value === 'string') found.push({ value: specifier.value, start: Number(specifier.start ?? 0), dynamic: node.type === 'ImportExpression' });
      }
      if (node.type !== 'CallExpression' && node.type !== 'NewExpression') return;
      const callee = calleeName(node.callee);
      if (node.type === 'CallExpression' && /^(?:(?:window|globalThis)\.)?(?:alert|confirm|prompt)$/.test(callee)) facts.modalDialog = true;
      const first = Array.isArray(node.arguments) && isNode(node.arguments[0]) ? node.arguments[0] : undefined;
      facts.portraitLock ||= /^(?:window\.)?screen\.orientation\.lock$/.test(callee)
        && first?.type === 'Literal' && /^portrait(?:-primary|-secondary)?$/.test(String(first.value));
      if (callee.endsWith('.addEventListener') || callee === 'addEventListener') {
        const event = first?.type === 'Literal' ? first.value : null;
        facts.touch ||= typeof event === 'string' && /^touch(?:start|move|end)$/.test(event);
        facts.desktop ||= typeof event === 'string' && /^(?:key(?:down|up)|mouse(?:down|move|up)|pointer(?:down|move|up)|click)$/.test(event);
      }
    };
  }, limits);
  facts.state = read.state;
  if (read.state === 'too-large') facts.why = read.why;
  if (facts.state !== 'parsed') { clear(); return facts; }
  /* Lines in one pass over the text. This was `source.slice(0, start).split("\n").length`
     for each import, a copy of the script's lines every time. */
  found.sort((a, b) => a.start - b.start);
  let line = 1, at = 0;
  for (const item of found) {
    for (let next = source.indexOf('\n', at); next !== -1 && next < item.start; next = source.indexOf('\n', at)) { line++; at = next + 1; }
    facts.imports.push({ value: item.value, line, dynamic: item.dynamic });
  }
  facts.imports.reverse();
  return facts;
}

/** The facts for one script, read once however many rules ask during a check. */
export const scriptFacts = remembered((source: string) => readFacts(source));
/** For tests, which lower the bounds instead of building a script that reaches them. */
export const scriptFactsWithin = readFacts;
