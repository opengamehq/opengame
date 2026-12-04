/**
 * Small files that are what their headers say, for game page media's tests: an MP4 (index in
 * front or behind the samples), a WebM, a PNG and a JPEG, each with the size, length and frame
 * rate a test asks for. Only the boxes and elements the measuring reads are real; the rest is
 * padding, so a "60 second 1080p video" is a few kilobytes and the suite needs no ffmpeg.
 */

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [(n >>> 8) & 255, n & 255];
const chars = (text: string) => [...text].map(char => char.charCodeAt(0));
const box = (type: string, ...payload: number[][]) => { const body = payload.flat(); return [...be32(8 + body.length), ...chars(type), ...body]; };
const zeros = (n: number) => new Array<number>(n).fill(0);

export interface VideoSpec { width: number; height: number; seconds: number; fps: number; timescale?: number; moovLast?: boolean; audioFirst?: boolean; padBytes?: number; brand?: string }

/** An ISO base media file: ftyp, then moov and mdat in either order. */
export function mp4(spec: VideoSpec): Uint8Array {
  const timescale = spec.timescale ?? 90_000;
  const frames = Math.round(spec.seconds * spec.fps);
  const delta = Math.round(timescale / spec.fps);
  const header = (scale: number, duration: number) => [0, 0, 0, 0, ...zeros(8), ...be32(scale), ...be32(duration), ...zeros(80)];
  const handler = (kind: string) => box("hdlr", [0, 0, 0, 0, ...zeros(4), ...chars(kind), ...zeros(12), 0]);
  const visual = box("avc1", zeros(24), be16(spec.width), be16(spec.height), zeros(50));
  const video = box("trak", box("tkhd", zeros(84)), box("mdia", box("mdhd", header(timescale, frames * delta).slice(0, 24)), handler("vide"),
    box("minf", box("stbl", box("stsd", [0, 0, 0, 0], be32(1), visual), box("stts", [0, 0, 0, 0], be32(1), be32(frames), be32(delta))))));
  const audio = box("trak", box("tkhd", zeros(84)), box("mdia", box("mdhd", header(48_000, Math.round(spec.seconds * 48_000)).slice(0, 24)), handler("soun"),
    box("minf", box("stbl", box("stsd", [0, 0, 0, 0], be32(1), box("mp4a", zeros(8), be16(2), be16(16), zeros(16)))))));
  const moov = box("moov", box("mvhd", header(1000, Math.round(spec.seconds * 1000))), ...(spec.audioFirst ? [audio, video] : [video]));
  /* The samples are zeros of the asked length, written as bytes rather than built as a list. */
  const pad = spec.padBytes ?? 4096;
  const mdat = new Uint8Array(8 + pad);
  mdat.set([...be32(8 + pad), ...chars("mdat")]);
  const ftyp = box("ftyp", chars(spec.brand ?? "isom"), be32(0x200), chars("isom"), chars("mp41"));
  const parts = [Uint8Array.from(ftyp), ...(spec.moovLast ? [mdat, Uint8Array.from(moov)] : [Uint8Array.from(moov), mdat])];
  const file = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) { file.set(part, at); at += part.byteLength; }
  return file;
}

/** EBML: an id as written, an eight-byte size (0x01 and seven bytes), the payload. */
const element = (id: number[], payload: number[]) => [...id, 0x01, 0, 0, 0, ...be32(payload.length), ...payload];
const uintBytes = (n: number) => { const out: number[] = []; let v = n; do { out.unshift(v & 255); v = Math.floor(v / 256); } while (v > 0); return out; };

/** A WebM with one video track carrying DefaultDuration, the way ffmpeg writes one. */
export function webm(spec: { width: number; height: number; seconds: number; fps: number; padBytes?: number }): Uint8Array {
  const float64 = (n: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n); return [...b]; };
  const header = element([0x1a, 0x45, 0xdf, 0xa3], element([0x42, 0x82], chars("webm")));
  const info = element([0x15, 0x49, 0xa9, 0x66], [...element([0x2a, 0xd7, 0xb1], uintBytes(1_000_000)), ...element([0x44, 0x89], float64(spec.seconds * 1000))]);
  const track = element([0xae], [...element([0x83], [1]), ...element([0x23, 0xe3, 0x83], uintBytes(Math.round(1e9 / spec.fps))),
    ...element([0xe0], [...element([0xb0], uintBytes(spec.width)), ...element([0xba], uintBytes(spec.height))])]);
  const segment = element([0x18, 0x53, 0x80, 0x67], [...info, ...element([0x16, 0x54, 0xae, 0x6b], track), ...element([0x1f, 0x43, 0xb6, 0x75], zeros(spec.padBytes ?? 2048))]);
  return Uint8Array.from([...header, ...segment]);
}

/** A PNG whose IHDR says this size, padded to `bytes`. */
export function png(width: number, height: number, bytes = 4096): Uint8Array {
  const head = [0x89, ...chars("PNG"), 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...chars("IHDR"), ...be32(width), ...be32(height), 8, 6, 0, 0, 0];
  return Uint8Array.from([...head, ...zeros(Math.max(0, bytes - head.length))]);
}

/** A JPEG with an APP0 segment and then its SOF0, padded to `bytes`. */
export function jpeg(width: number, height: number, bytes = 4096): Uint8Array {
  const head = [0xff, 0xd8, 0xff, 0xe0, ...be16(16), ...chars("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xc0, ...be16(17), 8, ...be16(height), ...be16(width), 3, ...zeros(9)];
  return Uint8Array.from([...head, ...zeros(Math.max(0, bytes - head.length))]);
}
