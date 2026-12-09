import { pageFacts } from "./html-source";

/* A PAGE THAT OPENS ANOTHER PAGE IN A FRAME, WHICH NEVER LOADS ON OPENGAME.

   Every runtime contract the og-games Worker serves (infra/worker/src/contracts.ts) says
   `frame-src 'none'`, so the browser refuses any frame the game itself opens, its own pages
   included. "Committed" (8 Dec 2026) shipped an index.html whose body was one
   `<iframe src="./title.html">`: Chrome refused the frame, nothing drew, the player said the
   game had not started, and the deploy's checks said nothing.

   Read from the parsed page, so the word iframe in a comment, a string or a script is not
   a frame. A `srcdoc` wins over `src` in the browser and makes no request, and an
   `about:` or `javascript:` src loads nothing from anywhere, so none of those is reported.
   A srcdoc document has the page's policy, though, so the frames inside one are read too,
   as deep as module paths reads them (SRCDOC_DEPTH there).

   `sameOrigin` is kept because the next contract is expected to let a game frame its own
   pages (`frame-src 'self'`). When it ships, the rule in index.ts narrows to the frames with
   `sameOrigin` false, which stay blocked. `'self'` matches no `blob:`, `data:` or
   `filesystem:` URL, whatever origin it carries, so those count as another origin. */
export type InnerFrame = { tag: "iframe" | "frame"; src: string; sameOrigin: boolean; line?: number };

/** Stands in for the game's origin. Only whether a src leaves it matters. */
const GAME = "https://game.invalid/";
const SRCDOC_DEPTH = 4;
type Spans = readonly (readonly [number, number])[];

export function innerFrames(path: string, text: string, inert: Spans = []): InnerFrame[] {
  let page: URL;
  try { page = new URL(path, GAME); } catch { page = new URL(GAME); }
  const frames: InnerFrame[] = [];
  const top = read(text, page, frames, 0);
  if (top.length) locate(text, top, inert);
  return frames;
}

/** The frames of one document, in order, into `frames`. Returns the ones that are this
 * document's own, which are the only ones the raw text can place on a line. */
function read(text: string, fallback: URL, frames: InnerFrame[], depth: number): InnerFrame[] {
  const page = pageFacts(text);
  if (page.state !== "parsed") return [];
  const elements = page.elements.filter(element => element.html);
  const attribute = (element: (typeof elements)[number], name: string) => element.attrs.find(row => row.name === name)?.value;
  /* The first <base href> sets the base for every URL in the document, frames before it
     included. An unparseable href leaves the document's own URL, as in a browser. */
  let base = fallback;
  const href = elements.find(element => element.tagName === "base" && attribute(element, "href") !== undefined);
  if (href) try { base = new URL(attribute(href, "href")!, fallback); } catch { /* fallback */ }
  const own: InnerFrame[] = [];
  for (const element of elements) {
    if (element.tagName !== "iframe" && element.tagName !== "frame") continue;
    const srcdoc = element.tagName === "iframe" ? attribute(element, "srcdoc") : undefined;
    if (srcdoc !== undefined) {
      // A srcdoc document's base is the page's (module-paths.ts says why).
      if (depth < SRCDOC_DEPTH) read(srcdoc, base, frames, depth + 1);
      continue;
    }
    const src = (attribute(element, "src") ?? "").trim();
    if (!src || /^(?:about|javascript):/i.test(src)) continue;
    let sameOrigin = false;
    try {
      const url = new URL(src, base);
      sameOrigin = /^https?:$/.test(url.protocol) && url.origin === new URL(GAME).origin;
    } catch { /* Unparseable: no frame of the game's. */ }
    const frame: InnerFrame = { tag: element.tagName, src, sameOrigin };
    frames.push(frame);
    own.push(frame);
  }
  return own;
}

/* The parsed page carries no positions, so each frame is matched, in order, to the next
   frame start tag in the text whose src is the frame's, outside a comment and outside a
   script. A frame that cannot be matched (its src written with entities, say) is reported
   without a line, and the frames after it are still matched. The finding names ten at
   most, so no more than that are looked for. */
const LOCATED = 10;

function locate(text: string, frames: InnerFrame[], inert: Spans) {
  // Quoted values may hold `>`. Each alternative starts on a different character, so a
  // failed match backs off once per character, never exponentially.
  const tag = /<(i?frame)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  const SRC = /(?:^|[\s"'/])src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
  const within = (spans: Spans, at: number) => spans.some(([start, end]) => at >= start && at < end);
  const scripts: [number, number][] = [];
  for (const script of text.matchAll(/<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi))
    if (!within(inert, script.index!)) scripts.push([script.index!, script.index! + script[0].length]);
  const quiet = (at: number) => within(inert, at) || within(scripts, at);
  let line = 1, counted = 0, from = 0;
  const lineAt = (at: number) => {
    for (; counted < at; counted++) if (text.charCodeAt(counted) === 10) line++;
    return line;
  };
  for (const frame of frames.slice(0, LOCATED)) {
    tag.lastIndex = from;
    for (let match = tag.exec(text); match; match = tag.exec(text)) {
      if (quiet(match.index) || match[1]!.toLowerCase() !== frame.tag) continue;
      const src = SRC.exec(match[2]!);
      if ((src?.[1] ?? src?.[2] ?? src?.[3] ?? "").trim() !== frame.src) continue;
      frame.line = lineAt(match.index);
      from = tag.lastIndex;
      break;
    }
  }
}
