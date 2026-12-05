/**
 * Image sizes read from the file's own header, shared by the reference-image composer, the
 * play capture, and game page media (gallery-measure.ts), so the browser, the CLI and the
 * server measure a picture the same way. It imports nothing: the CLI bundles it, and a
 * module that reached limits would put numbers on npm that no CLI reads.
 */

/**
 * Width and height from the container header, read before any decoder runs. A 50 KB PNG
 * can declare a 60000 px square of zeros, and createImageBitmap would try to allocate all
 * of it; the header is the only point at which that costs nothing to refuse. Returns
 * undefined for anything it cannot read, which the caller treats as unreadable. The
 * Worker re-reads the header of what arrives with `image-size`, so this is a guard for the
 * creator's tab and not the server's check.
 */
export function imageHeaderSize(bytes: Uint8Array, mime: string): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at: number, text: string) => [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));
  if (mime === "image/png") {
    if (bytes.length < 24 || bytes[0] !== 0x89 || !ascii(1, "PNG") || !ascii(12, "IHDR")) return;
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (mime === "image/webp") {
    if (bytes.length < 32 || !ascii(0, "RIFF") || !ascii(8, "WEBP")) return;
    if (ascii(12, "VP8X")) return { width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) };
    if (ascii(12, "VP8L") && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    if (ascii(12, "VP8 ")) return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    return;
  }
  if (mime === "image/jpeg") {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return;
      const marker = bytes[at + 1];
      if (marker === 0xff) { at += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
      // SOF0 to SOF15, less DHT (C4), JPG (C8) and DAC (CC), which share the range.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
      }
      at += 2 + view.getUint16(at + 2);
    }
  }

  if (mime === "image/avif") return avifSize(bytes);
}

/**
 * AVIF keeps its size in an `ispe` property inside `meta`, near the front of the file. The
 * primary image and any thumbnail each have one, so the largest is the picture. Scanning for
 * the four letters rather than walking `meta` is deliberate: `ispe` is a full box with a
 * fixed shape (version and flags, then two big-endian u32s), the walk would need `iinf`,
 * `iprp` and `ipma` to name the primary item, and a false match inside pixel data would have
 * to land in the first window and claim a larger size than the real one to matter, which
 * the 16:9 and pixel checks after it would still read.
 */
function avifSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let best: { width: number; height: number } | undefined;
  for (let at = 4; at + 16 <= bytes.length; at++) {
    if (bytes[at] !== 0x69 || bytes[at + 1] !== 0x73 || bytes[at + 2] !== 0x70 || bytes[at + 3] !== 0x65) continue;
    const width = view.getUint32(at + 8), height = view.getUint32(at + 12);
    if (width > 0 && height > 0 && (!best || width * height > best.width * best.height)) best = { width, height };
  }
  return best;
}
