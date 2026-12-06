/**
 * Video dimensions and duration, read from the container's own header.
 *
 * Shared by creator uploads and Studio provider assets, written for the same reason and in the same
 * register: a number posted alongside a file is a claim, not a measurement, and
 * `game_media` stores width, height and `duration_ms` so the spec can be checked
 * against the file rather than against the browser's opinion of it.
 *
 * **`specs.ts` used to argue that this should not exist**, and the argument was
 * that "the sandbox pipeline already measures every video it touches and writes
 * the result back to `game_media`, so the row is created with `state =
 * 'processing'` and the numbers arrive from the place that was going to produce
 * them anyway". The premise is false. `record.py` writes and deletes only
 * `source = 'generated'` rows -- its delete is literally
 * `game_media?version_id=eq.<id>&source=eq.generated` -- so nothing was ever
 * coming for a creator's upload. The row sat at `processing` for ever, `showable()`
 * refused it, and the file was invisible from the moment it landed. Another instance
 * of the shape AGENTS.md opens with: one half of a handover finished and the other
 * half owned by nobody.
 *
 * Header walking rather than a decoder, exactly as `dimensions.ts` argues. Nothing
 * is decoded, nothing is allocated in proportion to the file, and a container we
 * cannot read produces `null` rather than a parser working very hard on somebody's
 * fuzzing attempt. Two families cover the four types the specs accept: ISO base
 * media (`video/mp4` and `video/quicktime`, which are the same box tree) and
 * Matroska (`video/webm`).
 *
 * Both report the CODED size -- the pixel grid -- rather than the display size a
 * player derives from it. See `trackSize` for the live measurement that settled it.
 */

export interface VideoMeta {
  /** The coded pixel grid, which is what every other `game_media` row records. */
  width: number;
  height: number;
  /** Null when the container carries no duration, which is legal and rare. */
  durationMs: number | null;
  /** What the bytes say it is, which is not necessarily what the filename says. */
  mime: string;
}

/**
 * What one window of the file was able to answer.
 *
 * Three outcomes rather than two, because of where MP4 keeps its index. A file
 * exported for the web puts `moov` in front of `mdat`, so the first window has
 * everything; a file exported by anything else puts `moov` *after* the media data,
 * and the first window then holds `ftyp` and the first eight bytes of a hundred
 * megabytes of samples. That is not a failure and it is not an answer -- it is a
 * known offset to go and read instead, which is what `resumeAt` carries.
 */
export type VideoProbe =
  | { kind: "meta"; meta: VideoMeta }
  | { kind: "resume"; resumeAt: number }
  | null;

/**
 * Measure a window of a video file.
 *
 * `from` is where this window starts in the file, and it is what makes the second
 * read possible: the box walk needs absolute offsets to say where to look next, and
 * only the caller knows where it read from. It also decides how strict the sniff
 * is -- a window at offset zero has to start with a container signature, and a
 * window taken from the middle of a file has already been vouched for by the walk
 * that asked for it.
 */
export function probeVideo(bytes: Uint8Array, from = 0): VideoProbe {
  if (from === 0) {
    const matroska = webm(bytes);
    if (matroska) return { kind: "meta", meta: matroska };
    if (!looksLikeIsoBmff(bytes)) return null;
  }
  return isoBmff(bytes, from);
}

/**
 * The average frame rate of the video track, from the same window `probeVideo` answered
 * `meta` for, or null when the file does not say.
 *
 * Kept apart from `probeVideo` rather than added to `VideoMeta`, because the creator upload
 * and the console's gameplay measure store `VideoMeta` as it is and their tests hold it
 * field for field; game page media (gallery-measure.ts) is the reader that needs a rate,
 * since its spec refuses anything under 24 or over 60 fps before a byte is uploaded.
 *
 * MP4: samples over duration in the track's own timescale, off `stts`, which sits right
 * after `stsd` and so inside the same window that measured the size. WebM: the video
 * track's `DefaultDuration`, which ffmpeg and every editor write and a browser's
 * MediaRecorder does not; a file without it answers null, and the caller says so.
 */
export function videoFrameRate(bytes: Uint8Array, from = 0): number | null {
  if (from === 0) {
    const out = { fps: null as number | null };
    if (webm(bytes, out)) return out.fps;
    if (!looksLikeIsoBmff(bytes)) return null;
  }
  return isoFrameRate(bytes, from);
}

/* -------------------------------------------------------------------------- */
/* ISO base media: MP4 and QuickTime                                          */
/* -------------------------------------------------------------------------- */

const u16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u32 = (b: Uint8Array, i: number) =>
  ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;

/**
 * A 64-bit field, read as a double.
 *
 * Durations and box sizes are both u64 in the version-1 shapes, and neither ever
 * approaches 2^53 for anything a person uploads -- a 90 second clip is about 8
 * million in a 90 kHz timescale. Losing precision above a petabyte is not a case
 * this has to be right about; producing a wrong small number is, which is why this
 * is a multiply rather than the shifts that would silently wrap at 2^31.
 */
const u64 = (b: Uint8Array, i: number) => u32(b, i) * 0x1_0000_0000 + u32(b, i + 4);

const type = (b: Uint8Array, i: number) => String.fromCharCode(b[i]!, b[i + 1]!, b[i + 2]!, b[i + 3]!);

/**
 * Is this the front of an ISO base media file?
 *
 * `ftyp` is required to be first by the specification and is what both MP4 and the
 * modern QuickTime writers emit. The `moov`/`mdat`/`free` alternatives exist for
 * ancient QuickTime files and are accepted too -- they cost one comparison each and
 * a creator with a fifteen-year-old exporter is a real person, not an attack.
 */
function looksLikeIsoBmff(b: Uint8Array): boolean {
  if (b.length < 12) return false;
  const first = type(b, 4);
  return first === "ftyp" || first === "moov" || first === "mdat" || first === "free";
}

/**
 * One box header: its type, where its payload starts, and where it ends.
 *
 * `end` is `Infinity` for the size-zero form, which means "to the end of the file"
 * and is legal only on the last box. Returning infinity rather than the file length
 * is deliberate: every caller either descends into it or gives up, and neither
 * needs the real number, whereas a caller handed a wrong finite number would walk
 * off into the samples.
 */
interface Box {
  type: string;
  start: number;
  end: number;
}

function readBox(b: Uint8Array, at: number, base: number): Box | null {
  if (at + 8 > b.length) return null;
  const declared = u32(b, at);
  const name = type(b, at + 4);

  if (declared === 1) {
    if (at + 16 > b.length) return null;
    const large = u64(b, at + 8);
    if (large < 16) return null;
    return { type: name, start: at + 16, end: base + at + large };
  }
  if (declared === 0) return { type: name, start: at + 8, end: Infinity };
  if (declared < 8) return null;
  return { type: name, start: at + 8, end: base + at + declared };
}

/**
 * Walk top-level boxes looking for `moov`, and say where to look next when it is
 * not in this window.
 *
 * The walk deliberately does NOT require `moov` to fit in the buffer. `mvhd` is the
 * first child of `moov` and `tkhd` is the first child of each `trak`, so everything
 * this function wants sits in the first few hundred bytes of a structure whose bulk
 * is sample tables at the far end. A truncated `moov` is the ordinary case for a
 * long video and it answers perfectly well.
 */
function isoBmff(b: Uint8Array, base: number): VideoProbe {
  let at = 0;
  while (at + 8 <= b.length) {
    const box = readBox(b, at, base);
    if (!box) return null;

    if (box.type === "moov") return movie(b, box.start);

    if (box.end === Infinity) return null;
    const next = box.end - base;
    /* A box that claims to end at or before where it started is a malformed file,
       and following it is an infinite loop rather than a wrong answer. */
    if (next <= at) return null;
    if (next > b.length) {
      /* Almost always `mdat`, and this is the whole reason `resumeAt` exists.
         The caller reads a fresh window there and the walk continues from `moov`. */
      return { kind: "resume", resumeAt: box.end };
    }
    at = next;
  }
  return null;
}

/**
 * `moov`: the timescale and duration off `mvhd`, the coded size off the video track.
 *
 * The video track is found by its handler, not by being first and not by having a
 * non-zero `tkhd`. A muxer is free to put audio first, and an audio sample entry has
 * a channel count and a sample size sitting exactly where a visual entry keeps its
 * width and height -- so a file with sound in front of picture would measure 2x16
 * and be refused for being small rather than measured at all.
 */
function movie(b: Uint8Array, start: number): VideoProbe {
  let timescale = 0;
  let duration = 0;
  let size: { width: number; height: number } | null = null;

  let at = start;
  while (at + 8 <= b.length) {
    const box = readBox(b, at, 0);
    if (!box) break;

    if (box.type === "mvhd") {
      const header = movieHeader(b, box.start);
      if (header) {
        timescale = header.timescale;
        duration = header.duration;
      }
    } else if (box.type === "trak" && !size) {
      size = trackSize(b, box.start, Math.min(box.end, b.length));
    }

    if (box.end === Infinity || box.end <= at) break;
    at = box.end;
  }

  if (!size) return null;
  return {
    kind: "meta",
    meta: {
      width: size.width,
      height: size.height,
      durationMs: timescale > 0 && duration > 0 ? Math.round((duration / timescale) * 1000) : null,
      /* One box tree, two media types. The bytes cannot tell them apart in any way
         worth acting on -- a QuickTime file and an MP4 differ by their `ftyp` brand
         and by which codecs the industry expects inside -- so the type reported is
         the one the whole product is built around, and `.mov` uploads are recorded
         as what they are structurally. */
      mime: "video/mp4",
    },
  };
}

interface MovieHeader {
  timescale: number;
  duration: number;
}

function movieHeader(b: Uint8Array, at: number): MovieHeader | null {
  if (at + 4 > b.length) return null;
  const version = b[at]!;
  if (version === 1) {
    if (at + 32 > b.length) return null;
    return { timescale: u32(b, at + 20), duration: u64(b, at + 24) };
  }
  if (at + 20 > b.length) return null;
  return { timescale: u32(b, at + 12), duration: u32(b, at + 16) };
}

/** One named child of a container, or null. Boxes are ordered but not positioned. */
function findBox(b: Uint8Array, start: number, limit: number, name: string): Box | null {
  let at = start;
  while (at + 8 <= Math.min(limit, b.length)) {
    const box = readBox(b, at, 0);
    if (!box) return null;
    if (box.type === name) return box;
    if (box.end === Infinity || box.end <= at) return null;
    at = box.end;
  }
  return null;
}

/**
 * A video track's CODED size: the pixel grid, off the sample description.
 *
 * **Not `tkhd`, and that is the correction worth reading.** The first draft took the
 * width and height at the end of `tkhd`, which are the DISPLAY size -- the coded size
 * after the sample aspect ratio and the transform matrix. It measured every file we
 * had correctly and then met the live data: two of the ten submission videos in
 * quarantine are exactly 1920x1080 out of a screen recorder that wrote a sample
 * aspect of 2799:2800 and 5589:5584, and `tkhd` therefore says 1919 and 1921. One of
 * those is under 1920, so a rule reading "at least 1920x1080" would have refused a
 * genuine 1080p export for a rounding in a field the creator has never heard of.
 *
 * The coded size is also the number every other row in `game_media` holds: a still
 * is measured from its PNG header, and the pipeline records what it filmed. Two
 * meanings in one column, differing by less than a pixel in the common case and by
 * a lot in the odd one, is the worse of the two mistakes available here.
 *
 * The cost is anamorphic footage -- a 1440x1080 file meant to display as 16:9 is
 * measured as 4:3 and refused by the aspect rule. That is a real trade and it is the
 * right way round: a screen recording of a browser game is square-pixelled, and two
 * of ten live files already prove the other case happens.
 */
function trackSize(b: Uint8Array, start: number, limit: number): { width: number; height: number } | null {
  const mdia = findBox(b, start, limit, "mdia");
  if (!mdia) return null;
  const inner = Math.min(mdia.end, limit, b.length);

  /* `hdlr` is what says this track carries pictures. Version and flags, four bytes
     of pre-defined, then the four-character handler type. */
  const hdlr = findBox(b, mdia.start, inner, "hdlr");
  if (!hdlr || hdlr.start + 12 > b.length || type(b, hdlr.start + 8) !== "vide") return null;

  const minf = findBox(b, mdia.start, inner, "minf");
  if (!minf) return null;
  const stbl = findBox(b, minf.start, Math.min(minf.end, inner), "stbl");
  if (!stbl) return null;
  /* First child of `stbl`, and deliberately so: the sample tables that make `moov`
     large all come after it, which is why a truncated window still reaches this. */
  const stsd = findBox(b, stbl.start, Math.min(stbl.end, inner), "stsd");
  if (!stsd) return null;

  /* Version and flags, then the entry count, then the first sample entry. */
  const entry = readBox(b, stsd.start + 8, 0);
  if (!entry) return null;

  /* Inside a VisualSampleEntry: six reserved bytes, a data reference index, two
     pre-defined, two reserved and twelve more pre-defined, then width and height as
     plain unsigned shorts. */
  if (entry.start + 28 > b.length) return null;
  const width = u16(b, entry.start + 24);
  const height = u16(b, entry.start + 26);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** `videoFrameRate` for the box tree: the same walk to `moov` as `isoBmff`, then the video track's `stts`. */
function isoFrameRate(b: Uint8Array, base: number): number | null {
  let at = 0;
  while (at + 8 <= b.length) {
    const box = readBox(b, at, base);
    if (!box) return null;
    if (box.type === "moov") {
      let inner = box.start;
      const end = Math.min(box.end - base, b.length);
      while (inner + 8 <= end) {
        const child = readBox(b, inner, 0);
        if (!child) return null;
        if (child.type === "trak") {
          const rate = trackRate(b, child.start, Math.min(child.end, b.length));
          if (rate !== undefined) return rate;
        }
        if (child.end === Infinity || child.end <= inner) return null;
        inner = child.end;
      }
      return null;
    }
    if (box.end === Infinity) return null;
    const next = box.end - base;
    if (next <= at || next > b.length) return null;
    at = next;
  }
  return null;
}

/** A track's frame rate: undefined when it is not the video track, null when it is and does not say. */
function trackRate(b: Uint8Array, start: number, limit: number): number | null | undefined {
  const mdia = findBox(b, start, limit, "mdia");
  if (!mdia) return undefined;
  const inner = Math.min(mdia.end, limit, b.length);
  const hdlr = findBox(b, mdia.start, inner, "hdlr");
  if (!hdlr || hdlr.start + 12 > b.length || type(b, hdlr.start + 8) !== "vide") return undefined;
  /* `mdhd` has the same leading shape as `mvhd`: version and flags, two times, the timescale. */
  const mdhd = findBox(b, mdia.start, inner, "mdhd");
  const timescale = mdhd ? movieHeader(b, mdhd.start)?.timescale ?? 0 : 0;
  const minf = findBox(b, mdia.start, inner, "minf");
  const stbl = minf ? findBox(b, minf.start, Math.min(minf.end, inner), "stbl") : null;
  const stts = stbl ? findBox(b, stbl.start, Math.min(stbl.end, inner), "stts") : null;
  if (!timescale || !stts || stts.start + 8 > b.length) return null;
  /* Version and flags, the entry count, then (sample count, sample delta) pairs. */
  const entries = u32(b, stts.start + 4);
  let samples = 0, ticks = 0;
  for (let i = 0, at = stts.start + 8; i < entries; i++, at += 8) {
    if (at + 8 > Math.min(stts.end, b.length)) return null;
    const count = u32(b, at);
    samples += count;
    ticks += count * u32(b, at + 4);
  }
  return samples > 0 && ticks > 0 ? Math.round(samples * timescale / ticks * 1000) / 1000 : null;
}

/* -------------------------------------------------------------------------- */
/* Matroska: WebM                                                             */
/* -------------------------------------------------------------------------- */

/**
 * EBML ids, as the numbers the specification prints them as.
 *
 * Written with their length marker intact, which is how every Matroska document
 * writes them and how they appear in the byte stream -- `0xB0` really is one byte on
 * the wire, and stripping the marker would make `PixelWidth` collide with any
 * two-byte id whose payload happens to start `0x30`.
 */
const EBML = {
  header: 0x1a45dfa3,
  segment: 0x18538067,
  info: 0x1549a966,
  timecodeScale: 0x2ad7b1,
  duration: 0x4489,
  tracks: 0x1654ae6b,
  trackEntry: 0xae,
  video: 0xe0,
  pixelWidth: 0xb0,
  pixelHeight: 0xba,
  trackType: 0x83,
  defaultDuration: 0x23e383,
} as const;

/** A vint the caller has to know the flavour of: ids keep their marker, sizes lose it. */
interface Vint {
  value: number;
  length: number;
  /** All value bits set, which in a size means "until the parent ends". */
  unknown: boolean;
}

function vint(b: Uint8Array, at: number, keepMarker: boolean): Vint | null {
  if (at >= b.length) return null;
  const first = b[at]!;
  if (first === 0) return null;

  let length = 1;
  for (let mask = 0x80; mask > 0 && (first & mask) === 0; mask >>= 1) length += 1;
  if (length > 8 || at + length > b.length) return null;

  let value = keepMarker ? first : first & (0xff >> length);
  let unknown = (first & (0xff >> length)) === 0xff >> length;
  for (let i = 1; i < length; i += 1) {
    value = value * 256 + b[at + i]!;
    if (b[at + i]! !== 0xff) unknown = false;
  }
  return { value, length, unknown };
}

function uint(b: Uint8Array, at: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i += 1) value = value * 256 + b[at + i]!;
  return value;
}

/** Matroska floats are IEEE, four or eight bytes, big-endian. Anything else is junk. */
function float(b: Uint8Array, at: number, length: number): number | null {
  const view = new DataView(b.buffer, b.byteOffset + at, length);
  if (length === 4) return view.getFloat32(0);
  if (length === 8) return view.getFloat64(0);
  return null;
}

/**
 * WebM, read straight down the element tree.
 *
 * Only the masters on the path are descended into -- Segment, Info, Tracks,
 * TrackEntry, Video -- and everything else is skipped by its own declared length.
 * That matters most for Cluster, which is where the entire video lives: descending
 * into one would walk a hundred megabytes of frames looking for a field that is
 * required to appear before them.
 *
 */
function webm(b: Uint8Array, out?: { fps: number | null }): VideoMeta | null {
  if (b.length < 4 || u32(b, 0) !== EBML.header) return null;

  /* Four plain numbers rather than two nullable pairs, because every one of them
     is written inside the closure below and read after it. TypeScript's control
     flow analysis does not follow an assignment through a call, so a nullable
     local reads as `null` at the bottom of this function no matter what `walk`
     did to it. Zero is not a legal value for any of these, so it carries "not
     stated" perfectly well and needs no second representation. */
  let timecodeScale = 1_000_000;
  let rawDuration = 0;
  let pixelWidth = 0;
  let pixelHeight = 0;
  /* Per TrackEntry, so the rate is the video track's and never the audio track's. */
  let entryType = 0;
  let entryDuration = 0;
  let frameNs = 0;

  const descend = new Set<number>([
    EBML.segment,
    EBML.info,
    EBML.tracks,
    EBML.trackEntry,
    EBML.video,
  ]);

  /**
   * The real path is five deep — Segment, Info or Tracks, TrackEntry, Video, leaf —
   * and this is eight because a limit that is exactly the answer is a limit that
   * breaks on the next legal variation.
   *
   * It is a bound and not a tidy-up. The masters below are descended into by id, and
   * an id is four bytes an uploader chooses: a file that is a Segment containing a
   * Segment containing a Segment, twenty thousand times, is a few kilobytes to write
   * and a stack overflow to read. That crashes the function rather than refusing the
   * file, which on a route that runs before anything is recorded means an upload
   * that fails with our generic 502 instead of a sentence about the file.
   */
  const MAX_DEPTH = 8;

  const walk = (from: number, to: number, depth = 0): void => {
    if (depth > MAX_DEPTH) return;
    let at = from;
    while (at < to) {
      const id = vint(b, at, true);
      if (!id) return;
      const size = vint(b, at + id.length, false);
      if (!size) return;

      const start = at + id.length + size.length;
      /* An unknown length is legal on Segment in a streamed file and means "to the
         end of the parent". Clamping to `to` rather than refusing is what lets a
         live-muxed WebM be measured at all. */
      const end = size.unknown ? to : Math.min(start + size.value, to);
      if (end < start) return;

      if (id.value === EBML.trackEntry) {
        entryType = 0; entryDuration = 0;
        walk(start, end, depth + 1);
        if (entryType === 1 && entryDuration > 0 && !frameNs) frameNs = entryDuration;
      } else if (descend.has(id.value)) {
        walk(start, end, depth + 1);
      } else if (id.value === EBML.trackType) {
        entryType = uint(b, start, end - start);
      } else if (id.value === EBML.defaultDuration) {
        entryDuration = uint(b, start, end - start);
      } else if (id.value === EBML.timecodeScale) {
        timecodeScale = uint(b, start, end - start) || timecodeScale;
      } else if (id.value === EBML.duration) {
        rawDuration = float(b, start, end - start) ?? 0;
      } else if (id.value === EBML.pixelWidth) {
        pixelWidth = uint(b, start, end - start);
      } else if (id.value === EBML.pixelHeight) {
        pixelHeight = uint(b, start, end - start);
      }

      /* No progress means a malformed document, and continuing on it is a loop
         rather than a wrong answer. */
      if (end <= at) return;
      at = end;
    }
  };

  walk(0, b.length);

  /* `PixelWidth` and never `DisplayWidth`, matching what the MP4 side reads and for
     the same reason: the coded grid is what every other row in `game_media` holds,
     and a display size is the coded one after an aspect correction that is a few
     thousandths off in real files. Matroska requires the pixel fields, so there is
     nothing to fall back to and nothing to prefer between. */
  if (pixelWidth <= 0 || pixelHeight <= 0) return null;
  /* DefaultDuration is nanoseconds a frame. */
  if (out) out.fps = frameNs > 0 ? Math.round(1e12 / frameNs) / 1000 : null;

  return {
    width: pixelWidth,
    height: pixelHeight,
    /* `Duration` is in timecode-scale units and the scale is in nanoseconds, so this
       is nanoseconds over a million. The default scale of 1,000,000 makes the common
       case milliseconds already, which is exactly why it is easy to get wrong by
       assuming the default is the only case. */
    durationMs: rawDuration > 0 ? Math.round((rawDuration * timecodeScale) / 1_000_000) : null,
    mime: "video/webm",
  };
}
