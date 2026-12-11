/**
 * Measuring a game page media file from its own bytes: what kind of file it is, its size in
 * pixels, and for a video its length and frame rate. The facts `checkMedia` (gallery.ts)
 * holds to the spec, before anything is uploaded or counted.
 *
 * WHY HERE. The plan's rule is that the browser, `opengame media check` and the server
 * measure a file the same way, so a file the uploader passes is not refused by the CLI and
 * the reverse. The pieces already existed (video.ts for the two video box trees,
 * image-header.ts for the four image headers); this puts them behind one function that reads
 * windows through a callback, so a browser `Blob.slice` and a Node file handle both drive it
 * and neither ever holds the whole file. A 100 MB video costs one 1 MiB read, two when its
 * index sits at the end.
 *
 * The name a file came with is never consulted. A `.mp4` that is a renamed MKV is an MKV.
 *
 * Browser-safe and free of limits: the CLI bundles it, and the spec numbers stay in
 * gallery.ts's reading of limits.json.
 */
import { imageHeaderSize } from "./image-header";
import { probeVideo, videoFrameRate } from "./video";
import type { GallerySlot, MediaFacts } from "./gallery";

/** Reads `length` bytes at `offset`; may return fewer at the end of the file. */
export type ReadWindow = (offset: number, length: number) => Promise<Uint8Array>;

/**
 * How much is read per look. Every header this measures sits in the first few kilobytes,
 * except an MP4's `moov`, whose sample tables for a minute of 60 fps video with sound run to
 * a few hundred. One mebibyte holds all of it with room, and is still one read.
 */
export const MEASURE_WINDOW_BYTES = 1 << 20;

const IMAGE_FORMATS = new Set(["png", "jpeg", "webp", "avif"]);
const VIDEO_FORMATS = new Set(["mp4", "mov", "webm"]);

/** The content type a format is uploaded as. */
export const FORMAT_MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

const ascii = (b: Uint8Array, at: number, text: string) => [...text].every((char, index) => b[at + index] === char.charCodeAt(0));

/**
 * The format the first bytes say, or "" when they say nothing we know. Names come back in
 * the spec's own vocabulary (gallery.ts FORMAT_NAME), including the ones it refuses (gif,
 * heic, mkv, avi, and animated AVIF, WebP and PNG), so the refusal can say "This is a GIF
 * file" rather than "unknown".
 */
export function sniffFormat(head: Uint8Array): string {
  if (head.length >= 8 && head[0] === 0x89 && ascii(head, 1, "PNG")) return pngAnimated(head) ? "apng" : "png";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (head.length >= 6 && ascii(head, 0, "GIF8")) return "gif";
  if (head.length >= 12 && ascii(head, 0, "RIFF")) {
    /* VP8X's flags byte carries the animation bit (0x02). */
    if (ascii(head, 8, "WEBP")) return head.length >= 21 && ascii(head, 12, "VP8X") && (head[20]! & 0x02) ? "webp_animated" : "webp";
    return ascii(head, 8, "AVI ") ? "avi" : "";
  }
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    /* DocType sits in the EBML header, a few dozen bytes in. */
    const header = head.subarray(0, Math.min(head.length, 64));
    for (let at = 4; at + 6 <= header.length; at++) if (ascii(header, at, "webm")) return "webm";
    return "mkv";
  }
  if (head.length >= 12 && ascii(head, 4, "ftyp")) {
    const size = Math.min(((head[0]! << 24) | (head[1]! << 16) | (head[2]! << 8) | head[3]!) >>> 0, head.length);
    /* The major brand, then the compatible brands after the minor version. */
    const brands = [8, ...Array.from({ length: Math.max(0, Math.floor((size - 16) / 4)) }, (_, i) => 16 + i * 4)]
      .filter(at => at + 4 <= size).map(at => String.fromCharCode(head[at]!, head[at + 1]!, head[at + 2]!, head[at + 3]!));
    /* An image sequence: the review takes stills and refuses one, so it is stopped here, before the upload. */
    if (brands.includes("avis")) return "avif_animated";
    if (brands[0] === "avif") return "avif";
    if (["heic", "heix", "hevc", "heim", "heis"].includes(brands[0]!)) return "heic";
    if (brands[0] === "mif1" || brands[0] === "msf1") return brands.includes("avif") ? "avif" : "heic";
    return brands[0] === "qt  " ? "mov" : "mp4";
  }
  /* Ancient QuickTime starts with `moov`, `mdat` or `free`; video.ts accepts those too. */
  if (head.length >= 8 && ["moov", "mdat", "free", "wide"].some(box => ascii(head, 4, box))) return "mov";
  return "";
}

/** An APNG has an `acTL` chunk before its first `IDAT`. */
function pngAnimated(head: Uint8Array): boolean {
  for (let at = 8; at + 8 <= head.length;) {
    const length = ((head[at]! << 24) | (head[at + 1]! << 16) | (head[at + 2]! << 8) | head[at + 3]!) >>> 0;
    if (ascii(head, at + 4, "acTL")) return true;
    if (ascii(head, at + 4, "IDAT") || ascii(head, at + 4, "IEND")) return false;
    at += 12 + length;
  }
  return false;
}

/** Which slot a format would fill in the gallery when nobody said: videos are videos, the rest images. */
export function gallerySlotFor(format: string): GallerySlot {
  return VIDEO_FORMATS.has(format) ? "video" : "image";
}

/**
 * The facts for one file, or facts with a zero size when its header could not be read,
 * which `checkMedia` reports as unreadable in the spec's words. Never throws for a strange
 * file: a refusal sentence is the answer to one, not an exception.
 */
export async function measureMedia(read: ReadWindow, bytes: number): Promise<MediaFacts> {
  const head = await read(0, Math.min(bytes, MEASURE_WINDOW_BYTES));
  const format = sniffFormat(head);
  const facts: MediaFacts = { format, bytes, width: 0, height: 0 };
  if (IMAGE_FORMATS.has(format)) {
    const size = imageHeaderSize(head, FORMAT_MIME[format]!);
    if (size) { facts.width = size.width; facts.height = size.height; }
    return facts;
  }
  if (!VIDEO_FORMATS.has(format)) return facts;
  let window = head, from = 0;
  let probe = probeVideo(window, 0);
  /* An index after the media data: one more read, where the walk says it starts. */
  if (probe?.kind === "resume" && probe.resumeAt < bytes) {
    from = probe.resumeAt;
    window = await read(from, Math.min(bytes - from, MEASURE_WINDOW_BYTES));
    probe = probeVideo(window, from);
  }
  facts.durationMs = null;
  facts.fps = null;
  if (probe?.kind !== "meta") return facts;
  facts.width = probe.meta.width;
  facts.height = probe.meta.height;
  facts.durationMs = probe.meta.durationMs;
  facts.fps = videoFrameRate(window, from);
  return facts;
}
