import { Parser, defaultTreeAdapter, type DefaultTreeAdapterTypes } from "parse5";
import { remembered, runOutOfTime } from "./parse-run";

/* A PAGE PARSED IN MEMORY THAT GROWS WITH THE PAGE, NOT THIRTY TIMES FASTER.

   parse5 builds every run of text, every attribute value and every comment one character
   at a time (`chars += ch`). V8 keeps each of those additions as a node of a tree, about
   31 bytes a character, until something reads the string, so a 36 MB inline script was a
   1.15 GB string before the tree builder saw it, and the rules parsed the page three
   times. That, not the file's size, is what killed the check at its 1,024 MB on a
   creator's 37 MB single-file game on 3 Dec 2026.

   Nothing here changes what parse5 decides. The page goes in through the same tokenizer,
   in pieces of `chunkChars` (its streaming entry point, the one parse5-parser-stream
   uses), and between pieces the strings still being built are read once, which makes V8
   lay each out flat in place. The tree adapter is parse5's own with three additions: it
   flattens what arrives, it gathers a text node's pieces and joins them once, and it
   counts. tests/html-source.test.ts holds the result to parse5's own `parse` over a corpus
   at several piece sizes, because a parser that disagreed with the browser by one node
   would be worse than one that used too much memory.

   FOUR BOUNDS, and past any of them pageFacts answers "too-large" with which, and
   module-paths.ts refuses the upload by name, as it does a page with two <base> elements
   or a srcdoc nested too deep: a page the check cannot read is not a page the check
   passed.

   `chars` is the page's length: the tokenizer's copy and the text nodes are each as long
   as the page, so a page costs about three times itself.

   `units` is the elements, attributes, text runs, comments and template contents the
   tree holds. Measured on 6 Dec 2026 on Node 18 and Node 22, an element with nothing in
   it is the dearest at about 185 bytes, a <template> is 320 (which is why its content
   counts as a unit of its own), and an attribute is about 100. The bound was 1,500,000
   for a day, and that refused a 6.2 MB page of 800,000 paragraphs which the check before
   had read in 2.4 seconds. 2,500,000 is the most that fits beside the worst of the other
   bound with a quarter of the heap to spare: a 64 MB page with a wide character in it
   (128 MB as a string) and 2,500,000 empty elements passes the whole check with a 768 MB
   heap on both Nodes, and 3,000,000 does not. The scan gives 1,024
   (platform.deploy.preflightMemoryMb). The largest page among 21 published games read
   that day (117 pages) held 4,419.

   `depth` is how far the open elements nest. parse5 asks of most tags whether a <p> or a
   list item is open above them and walks the open elements to answer, so a page costs
   its units times its depth. 2,500,000 units under 2,000 open <div> took 17.6 seconds on
   Node 22 and 19.5 on Node 18; under 4,000, 34 and 38. Without the bound, 150,000 nested
   <div> or <ul> (600 KB) took 94 to 114 seconds of the scan's 120. The deepest page among
   those published games was 15 deep, and 2,000 is more than a hundred times that.

   The fourth is the check's time, which is every page's and every script's together
   (parse-run.ts, RUN_BUDGET). */
export const HTML_LIMITS = { chars: 64 * 1024 * 1024, units: 2_500_000, depth: 2_000, chunkChars: 1 << 20 };
/** Why a page was not read: its length, its units, its nesting, or the check's time. */
export type PageRefusal = "length" | "units" | "depth" | "time";
/** The clock is asked once in this many units, not on each (parse-run.ts, runOutOfTime). */
const CLOCK_EVERY = 256;
/** A text node's pieces are joined each time this many characters have gathered. */
const RUN_CHARS = 1 << 16;
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

class TooLarge extends Error { constructor(readonly why: PageRefusal) { super(why); } }

type Document = DefaultTreeAdapterTypes.Document;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type TextNode = DefaultTreeAdapterTypes.TextNode;
type Attribute = { name: string; value: string };

/** Reading one character of a string V8 holds as a tree of additions makes it lay the
 * string out flat, in place. Under 13 characters V8 never builds the tree. */
const flat = (text: string) => { if (text.length > 12) text.charCodeAt(0); return text; };

/* What the tokenizer is in the middle of building. Read here and never written: if a
   later parse5 renames one, the flattening stops, the parse is still parse5's, and the
   memory test fails. */
type Building = {
  currentCharacterToken?: Record<string, unknown> | null;
  currentToken?: (Record<string, unknown> & { attrs?: Attribute[] }) | null;
  currentAttr?: Record<string, unknown> | null;
};

/** parse5's `parse`, bounded. Null when the page is past `limits`. */
export function parseDocument(text: string, limits: Partial<typeof HTML_LIMITS> = {}): Document | null {
  const read = readDocument(text, limits);
  return "document" in read ? read.document : null;
}

/** The same, saying which bound a page it did not read was past. */
export function readDocument(text: string, limits: Partial<typeof HTML_LIMITS> = {}): { document: Document } | { refused: PageRefusal } {
  const { chars, units, depth, chunkChars } = { ...HTML_LIMITS, ...limits };
  if (text.length > chars) return { refused: "length" };
  let spent = 0, clockAt = CLOCK_EVERY;
  const spend = (count: number) => {
    if ((spent += count) > units) throw new TooLarge("units");
    if (spent >= clockAt) { clockAt = spent + CLOCK_EVERY; if (runOutOfTime()) throw new TooLarge("time"); }
  };
  /* One text node gathers at a time. The parser moves on to another only when it starts
     a new node or returns to an old one (foster parenting), and then this one is joined. */
  let gathering: TextNode | null = null, joined: string[] = [], pieces: string[] = [], pending = 0;
  const settle = () => {
    if (!gathering) return;
    if (pieces.length) joined.push(pieces.join(""));
    gathering.value = flat(joined.length === 1 ? joined[0]! : joined.join(""));
    gathering = null;
  };
  const gather = (node: TextNode, piece: string) => {
    if (node !== gathering) { settle(); gathering = node; joined = node.value ? [node.value] : []; pieces = []; pending = 0; }
    pieces.push(piece);
    if ((pending += piece.length) >= RUN_CHARS) { joined.push(flat(pieces.join(""))); pieces = []; pending = 0; }
  };
  const flatAttributes = (attrs: Attribute[]) => { for (const attribute of attrs) { flat(attribute.name); flat(attribute.value); } };
  const adapter: typeof defaultTreeAdapter = { ...defaultTreeAdapter,
    createElement(tagName, namespaceURI, attrs) {
      /* The new element would sit one below the current one, which is at `stackTop`,
         counted from zero: <html> is 1, <body> 2, and the first <div> in it 3. */
      if (parser.openElements.stackTop + 2 > depth) throw new TooLarge("depth");
      spend(1 + attrs.length);
      flatAttributes(attrs);
      return defaultTreeAdapter.createElement(flat(tagName), namespaceURI, attrs);
    },
    createCommentNode(data) { spend(1); return defaultTreeAdapter.createCommentNode(flat(data)); },
    // A <template>'s content is a node of its own, and nearly doubles what the element costs.
    createDocumentFragment() { spend(1); return defaultTreeAdapter.createDocumentFragment(); },
    setDocumentType(document, name, publicId, systemId) { defaultTreeAdapter.setDocumentType(document, flat(name), flat(publicId), flat(systemId)); },
    adoptAttributes(recipient, attrs) { spend(attrs.length); flatAttributes(attrs); defaultTreeAdapter.adoptAttributes(recipient, attrs); },
    insertText(parent, piece) {
      const previous = parent.childNodes[parent.childNodes.length - 1];
      if (previous && defaultTreeAdapter.isTextNode(previous)) { gather(previous, piece); return; }
      spend(1);
      const node = defaultTreeAdapter.createTextNode("");
      defaultTreeAdapter.appendChild(parent, node);
      gather(node, piece);
    },
    insertTextBefore(parent, piece, reference) {
      const previous = parent.childNodes[parent.childNodes.indexOf(reference) - 1];
      if (previous && defaultTreeAdapter.isTextNode(previous)) { gather(previous, piece); return; }
      spend(1);
      const node = defaultTreeAdapter.createTextNode("");
      defaultTreeAdapter.insertBefore(parent, node, reference);
      gather(node, piece);
    },
  };
  const parser = new Parser({ treeAdapter: adapter });
  const building = parser.tokenizer as unknown as Building;
  let tag: unknown = null, flattened = 0;
  const flatten = () => {
    for (const part of [building.currentCharacterToken, building.currentToken, building.currentAttr])
      if (part) for (const value of Object.values(part)) if (typeof value === "string") flat(value);
    /* A tag's finished attributes wait on the tag until it closes. Each is flattened
       once, not on every piece, or a tag with a million attributes is a million reads a
       piece. */
    const attrs = building.currentToken?.attrs;
    if (building.currentToken !== tag) { tag = building.currentToken ?? null; flattened = 0; }
    if (Array.isArray(attrs)) { for (; flattened < attrs.length; flattened++) { flat(attrs[flattened]!.name); flat(attrs[flattened]!.value); } }
  };
  try {
    if (!text.length) parser.tokenizer.write("", true);
    for (let at = 0; at < text.length; at += chunkChars) {
      // Here as well as in `spend`: a megabyte of one string is one unit, and no element.
      if (runOutOfTime()) throw new TooLarge("time");
      const end = Math.min(text.length, at + chunkChars);
      parser.tokenizer.write(text.slice(at, end), end === text.length);
      flatten();
    }
    settle();
  } catch (error) {
    if (error instanceof TooLarge) return { refused: error.why };
    throw error;
  }
  return { document: parser.document };
}

/** An element a rule reads: every script, link, base, iframe, frame and canvas, and anything
 * with an `on...` handler. `html` is false for an element in the SVG or MathML namespace,
 * which shares a tag name and nothing else. `text` is a script's text children. */
export type PageElement = { tagName: string; html: boolean; attrs: Attribute[]; text: string };
export type PageFacts = { state: "parsed" | "too-large"; why?: PageRefusal; elements: PageElement[] };

const READ = new Set(["script", "link", "base", "iframe", "frame", "canvas"]);

function readPage(text: string, limits: Partial<typeof HTML_LIMITS> = {}): PageFacts {
  const read = readDocument(text, limits);
  if ("refused" in read) return { state: "too-large", why: read.refused, elements: [] };
  const { document } = read;
  const elements: PageElement[] = [];
  /* In document order, as module paths reads a page: the first import map and the first
     <base> are the ones that count. A <template>'s content is its own fragment and is not
     among its children, so it is not read, as before. */
  const pending: (ParentNode | ChildNode)[] = [document];
  while (pending.length) {
    const node = pending.pop()!;
    if ("tagName" in node && (READ.has(node.tagName) || node.attrs.some(attribute => /^on[a-z]+$/.test(attribute.name)))) {
      let script = "";
      if (node.tagName === "script") {
        const parts: string[] = [];
        for (const child of node.childNodes) if ("value" in child) parts.push(child.value);
        script = parts.length === 1 ? parts[0]! : parts.join("");
      }
      elements.push({ tagName: node.tagName, html: node.namespaceURI === HTML_NAMESPACE, attrs: node.attrs, text: script });
    }
    if ("childNodes" in node) for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]!);
  }
  return { state: "parsed", elements };
}

/** What the rules read from one page, parsed once however many rules ask during a check. */
export const pageFacts = remembered((text: string) => readPage(text));
/** For tests, which lower the bounds instead of building a page that reaches them. */
export const pageFactsWithin = readPage;

const SCRIPT_TYPES = new Set(["", "module", "text/javascript", "application/javascript", "text/ecmascript", "application/ecmascript"]);
/** Whether a <script type> is JavaScript: trimmed and lower-cased, as the rules always read it. */
export const isScriptType = (type: string | undefined) => SCRIPT_TYPES.has((type ?? "").trim().toLowerCase());

/** The JavaScript a page carries in itself: each classic or module script with no src, and
 * each `on...` handler. These are the scripts the rules parse; one with a src is read as
 * the file it names. */
export function inlineScripts(page: PageFacts): string[] {
  const scripts: string[] = [];
  for (const element of page.elements) {
    if (element.tagName === "script" && !element.attrs.find(attribute => attribute.name === "src")?.value
        && isScriptType(element.attrs.find(attribute => attribute.name === "type")?.value)) scripts.push(element.text);
    for (const attribute of element.attrs) if (/^on[a-z]+$/.test(attribute.name)) scripts.push(attribute.value);
  }
  return scripts;
}
