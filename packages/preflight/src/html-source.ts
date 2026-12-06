import { Parser, defaultTreeAdapter, type DefaultTreeAdapterTypes } from "parse5";
import { remembered } from "./parse-run";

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

   TWO BOUNDS. `chars` is the page's length: the tokenizer's copy and the text nodes are
   each as long as the page, so a page costs about three times itself. `units` is the
   elements, attributes, text runs and comments the tree holds, 130 to 210 bytes each. Past
   either, pageFacts answers "too-large" and index.ts refuses the upload by name, as it
   does a page with two <base> elements or a srcdoc nested too deep: a page the check
   cannot read is not a page the check passed. No page over 30 MB could be read before
   this, so nothing that passed is refused by it. */
export const HTML_LIMITS = { chars: 64 * 1024 * 1024, units: 1_500_000, chunkChars: 1 << 20 };
/** A text node's pieces are joined each time this many characters have gathered. */
const RUN_CHARS = 1 << 16;
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

class TooLarge extends Error {}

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
  const { chars, units, chunkChars } = { ...HTML_LIMITS, ...limits };
  if (text.length > chars) return null;
  let spent = 0;
  const spend = (count: number) => { if ((spent += count) > units) throw new TooLarge(); };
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
      spend(1 + attrs.length);
      flatAttributes(attrs);
      return defaultTreeAdapter.createElement(flat(tagName), namespaceURI, attrs);
    },
    createCommentNode(data) { spend(1); return defaultTreeAdapter.createCommentNode(flat(data)); },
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
      const end = Math.min(text.length, at + chunkChars);
      parser.tokenizer.write(text.slice(at, end), end === text.length);
      flatten();
    }
    settle();
  } catch (error) {
    if (error instanceof TooLarge) return null;
    throw error;
  }
  return parser.document;
}

/** An element a rule reads: every script, link, base, iframe and canvas, and anything
 * with an `on...` handler. `html` is false for an element in the SVG or MathML namespace,
 * which shares a tag name and nothing else. `text` is a script's text children. */
export type PageElement = { tagName: string; html: boolean; attrs: Attribute[]; text: string };
export type PageFacts = { state: "parsed" | "too-large"; elements: PageElement[] };

const READ = new Set(["script", "link", "base", "iframe", "canvas"]);

function readPage(text: string, limits: Partial<typeof HTML_LIMITS> = {}): PageFacts {
  const document = parseDocument(text, limits);
  if (!document) return { state: "too-large", elements: [] };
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
