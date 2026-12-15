/**
 * Game page media: the spec a creator's banner, share image and gallery are held to, and the
 * one sentence each problem is told in.
 *
 * WHY ONE FILE. The plan (docs/plans/game-page-media.md) names seven places that state this
 * spec: the uploader's help text, `opengame media check`, GET /api/v1/media/spec, the docs
 * page, the agent files, the refusal email and the SQL caps. Each of those would otherwise
 * grow its own copy of "1920×1080" and its own way of saying it, and the copies drift the
 * way `specs.ts` drifted from limits.json. So the numbers come from `gallery` in limits.json
 * and the words come from here, and every surface asks `galleryProblem` for both. A code is
 * the contract (the API returns it, the CLI exits on it, the docs list it); the message and
 * the fix are what a person reads, and they are written once.
 *
 * Browser-safe: it reads the browser projection of limits, which carries the `gallery` paths
 * the uploader needs and none of the review thresholds or budgets.
 */
import { GALLERY } from "./limits-browser";

export type GallerySlot = "banner" | "share_image" | "image" | "video";

/** What a file is, as measured from its own bytes (never from its name or a posted claim). */
export interface MediaFacts {
  /** png, jpeg, webp, avif, mp4, mov, webm, or whatever else the sniff found. */
  format: string;
  bytes: number;
  width: number;
  height: number;
  /** Videos only. */
  durationMs?: number | null;
  /** Videos only: the average frame rate. */
  fps?: number | null;
}

/** Problems found before anything is uploaded, so nothing is spent. */
export type PreUploadCode =
  | "media.format"
  | "media.too_large"
  | "media.too_small"
  | "media.not_16_9"
  | "media.share_size"
  | "media.too_long"
  | "media.too_short"
  | "media.fps"
  | "media.unreadable"
  | "gallery.videos_full"
  | "gallery.images_full"
  | "media.daily_limit";

/** Verdicts from the media review. The same codes reach the tile, the email, the CLI and the docs. */
export type ReviewCode =
  | "review.not_this_game"
  | "review.text"
  | "review.sexual"
  | "review.minors"
  | "review.gore"
  | "review.hate"
  | "review.self_harm"
  | "review.other_ip"
  | "review.flashing"
  | "review.audio_harsh"
  | "review.audio"
  | "review.damaged"
  | "review.unavailable";

export type GalleryCode = PreUploadCode | ReviewCode;

export const REVIEW_CODES: readonly ReviewCode[] = [
  "review.not_this_game",
  "review.text",
  "review.sexual",
  "review.minors",
  "review.gore",
  "review.hate",
  "review.self_harm",
  "review.other_ip",
  "review.flashing",
  "review.audio_harsh",
  "review.audio",
  "review.damaged",
  "review.unavailable",
];

export const PRE_UPLOAD_CODES: readonly PreUploadCode[] = [
  "media.format",
  "media.too_large",
  "media.too_small",
  "media.not_16_9",
  "media.share_size",
  "media.too_long",
  "media.too_short",
  "media.fps",
  "media.unreadable",
  "gallery.videos_full",
  "gallery.images_full",
  "media.daily_limit",
];

/**
 * Refusals whose evidence frame may be shown back to the creator. For sexual content, minors,
 * gore and hate the email and the dialog name the category and show no frame (the plan's
 * refusal email section), so the frame is never even fetched for those.
 */
export const FRAME_SAFE_CODES: ReadonlySet<ReviewCode> = new Set<ReviewCode>([
  "review.not_this_game",
  "review.text",
  "review.other_ip",
  "review.flashing",
  "review.damaged",
]);

export interface GalleryProblem {
  code: GalleryCode;
  /** One sentence saying what is wrong, with the measured number in it. */
  message: string;
  /** What to do about it. */
  fix: string;
}

/* ------------------------------------------------------------------ words */

const NOUN: Record<GallerySlot, string> = {
  banner: "Banners",
  share_image: "Share images",
  image: "Gallery images",
  video: "Gallery videos",
};

const THING: Record<GallerySlot, string> = {
  banner: "image",
  share_image: "image",
  image: "image",
  video: "video",
};

const FORMAT_NAME: Record<string, string> = {
  png: "PNG",
  jpeg: "JPEG",
  webp: "WebP",
  avif: "AVIF",
  mp4: "MP4",
  mov: "MOV",
  webm: "WebM",
  mkv: "MKV",
  gif: "GIF",
  heic: "HEIC",
  avi: "AVI",
  avif_animated: "animated AVIF",
  webp_animated: "animated WebP",
  apng: "animated PNG",
};

/** Formats that are a refused animation of an accepted still format. */
const ANIMATED = new Set(["avif_animated", "webp_animated", "apng"]);

/** "PNG, JPEG, WebP or AVIF". */
export function formatList(formats: readonly string[]): string {
  const names = formats.map((f) => FORMAT_NAME[f] ?? f.toUpperCase());
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

/** 1:27, 0:58. Seconds round down, so a 60.4 s file reads 1:00 and a 60.9 s one too. */
export function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** 148 MB, 4.2 MB, 420 KB. Megabytes of 1,048,576 bytes, which is what every OS file browser
 * shows; under a tenth of one, kilobytes, so a small still does not read "0 MB". */
export function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return mb >= 10 ? `${Math.round(mb)} MB` : `${Math.round(mb * 10) / 10} MB`;
}

const px = (w: number, h: number) => `${w}×${h}`;

function slotSpec(slot: GallerySlot) {
  switch (slot) {
    case "banner":
      return GALLERY.banner;
    case "share_image":
      return GALLERY.shareImage;
    case "image":
      return GALLERY.image;
    case "video":
      return GALLERY.video;
  }
}

/** The formats a slot takes. */
export function slotFormats(slot: GallerySlot): readonly string[] {
  if (slot === "video") return GALLERY.video.containers;
  const spec = slotSpec(slot);
  return "formats" in spec ? spec.formats : [];
}

export function slotBytesMax(slot: GallerySlot): number {
  return slotSpec(slot).bytesMax;
}

/** Whether a width and height are 16:9 within the spec's tolerance. */
export function isSixteenNine(width: number, height: number): boolean {
  if (!(width > 0 && height > 0)) return false;
  const want = GALLERY.aspect.width / GALLERY.aspect.height;
  return Math.abs(width / height / want - 1) <= GALLERY.aspect.tolerance;
}

/**
 * The one sentence for a problem. `facts` carries the measured numbers the sentence quotes;
 * `game` is the game's title for the review codes that name it.
 */
export function galleryProblem(
  code: GalleryCode,
  slot: GallerySlot,
  facts: Partial<MediaFacts> = {},
  game = "this game",
): GalleryProblem {
  const noun = NOUN[slot];
  const thing = THING[slot];
  const v = GALLERY.video;
  const size = facts.width && facts.height ? px(facts.width, facts.height) : null;
  const min = slot === "video" ? px(v.minWidth, v.minHeight) : slot === "share_image" ? px(GALLERY.shareImage.width, GALLERY.shareImage.height) : px(GALLERY.image.minWidth, GALLERY.image.minHeight);
  const say = (message: string, fix: string): GalleryProblem => ({ code, message, fix });

  switch (code) {
    case "media.format": {
      if (facts.format && ANIMATED.has(facts.format)) {
        return say(
          `This is an ${FORMAT_NAME[facts.format]} file. ${noun} need to be a still image: ${formatList(slotFormats(slot))}.`,
          "Export one frame as a still image and add it again.",
        );
      }
      const found = facts.format ? FORMAT_NAME[facts.format] ?? facts.format.toUpperCase() : null;
      return say(
        `${found ? `This is ${/^[AEFHILMNORSX]/.test(found) ? "an" : "a"} ${found} file. ` : "We could not tell what kind of file this is. "}${noun} can be ${formatList(slotFormats(slot))}.`,
        "Export to one of those and add it again.",
      );
    }
    case "media.too_large": {
      const bytes = facts.bytes ?? 0;
      const max = slotBytesMax(slot);
      const maxLabel = megabytes(max);
      let actualLabel = megabytes(bytes);
      if (bytes > max && actualLabel === maxLabel) {
        actualLabel = `${(Math.ceil((bytes / (1024 * 1024)) * 10) / 10).toFixed(1)} MB`;
      }
      return say(
        `This ${thing} is ${actualLabel}. ${noun} can be up to ${maxLabel}.`,
        `Export it smaller and add it again.`,
      );
    }
    case "media.too_small":
      return say(
        `This ${thing} is ${size ?? "too small"}. ${noun} need to be at least ${min}.`,
        `Export at ${slot === "video" ? GALLERY.video.minHeight : GALLERY.image.minHeight}p or higher and add it again.`,
      );
    case "media.not_16_9":
      return say(
        `This ${thing} is ${size ?? "not 16:9"}, which is not 16:9. ${noun} need to be 16:9 and at least ${min}.`,
        "Crop it to 16:9 and add it again.",
      );
    case "media.share_size":
      return say(
        `This image is ${size ?? "the wrong size"}. Share images need to be exactly ${px(GALLERY.shareImage.width, GALLERY.shareImage.height)}.`,
        "Export it at exactly that size, or leave it out and the card is built from your banner.",
      );
    case "media.too_long": {
      const ms = facts.durationMs ?? 0;
      const shown = ms > v.secondsMax * 1000 && Math.floor(ms / 1000) <= v.secondsMax
        ? clock(Math.ceil(ms / 1000) * 1000)
        : clock(ms);
      return say(
        `This video runs ${shown}. Gallery videos can be up to ${v.secondsMax} seconds.`,
        "Trim it, or record a shorter cut.",
      );
    }
    case "media.too_short":
      return say(
        `This video runs ${clock(facts.durationMs ?? 0)}. Gallery videos need at least ${v.secondsMin} seconds.`,
        "Add a longer cut.",
      );
    case "media.fps":
      return say(
        `This video plays at ${Math.round(facts.fps ?? 0)} fps. Gallery videos need ${v.fpsMin} fps or more.`,
        `Export at ${v.fpsMin} fps or more and add it again.`,
      );
    case "media.unreadable":
      return say(
        `We could not read this ${thing}'s size${slot === "video" ? ", length or frame rate" : ""}.`,
        "Export it again from your editor and add the new file.",
      );
    case "gallery.videos_full":
      return say(`Your gallery already has ${v.max} videos.`, "Remove one to add this one.");
    case "gallery.images_full":
      return say(`Your gallery already has ${GALLERY.image.max} images.`, "Remove one to add this one.");
    case "media.daily_limit":
      return say(
        "You have used today's checks for this kind of file.",
        "They reset at midnight UTC. A refused file sent again is refused at once and does not use one.",
      );

    case "review.not_this_game":
      return slot === "video"
        ? say(
            `We could not match this video to ${game}.`,
            `Gallery videos need to show ${game}. Title cards and logos are fine for up to a quarter of the running time. If it does show ${game}, reply to the email and we will look again.`,
          )
        : say(
            `We could not match this image to ${game}.`,
            `${slot === "image" ? "Gallery images" : noun} need to show ${game}: a screenshot or art from this game. If it does, reply to the email and we will look again.`,
          );
    case "review.text":
      return say(
        `The ${slot === "banner" ? "banner" : slot === "share_image" ? "share image" : thing} has words in it we can't show, like a web address, a handle or a price.`,
        `${noun} can carry the game's title and a short tagline only. Remove the rest and add it again.`,
      );
    case "review.sexual":
      return say(`This ${thing} shows sexual content.`, `${noun} follow the same rules as games. Add a different ${thing}.`);
    case "review.minors":
      return say(`This ${thing} can't be shown on OpenGame.`, "Our safety team has been told, as the law requires.");
    case "review.gore":
      return say(
        `This ${thing} shows real-world gore.`,
        `${noun} follow the same rules as games: game violence is fine, real-world gore is not. ${slot === "video" ? "Cut that stretch, or add a different video." : "Add a different image."}`,
      );
    case "review.hate":
      return say(`This ${thing} shows hateful content.`, `${noun} follow the same rules as games. Add a different ${thing}.`);
    case "review.self_harm":
      return say(`This ${thing} shows self-harm.`, `${noun} follow the same rules as games. Add a different ${thing}.`);
    case "review.other_ip":
      return say(
        `This ${thing} shows another game or a brand we can't show here.`,
        `${noun} need to show ${game}. Add a different ${thing}.`,
      );
    case "review.flashing":
      return say(
        "This video flashes more than three times in one second.",
        "Cut or slow down that stretch and add it again.",
      );
    case "review.audio_harsh":
      return say("Its sound is still too harsh after we level it.", "Lower the loud or piercing parts and add it again.");
    case "review.audio":
      return say(
        "Its sound has something we can't play on a game page.",
        "Gallery sound follows the same rules as games. Replace that part of the track and add it again.",
      );
    case "review.damaged":
      return say(
        `This file did not match what your ${slot === "video" ? "browser" : "browser"} measured, or could not be read.`,
        "Export it again and add the new file.",
      );
    case "review.unavailable":
      return say(
        "We could not check this file in time.",
        "Nothing was wrong with it as far as we know. Try again and it is checked again.",
      );
  }
}

/** The items a slot can hold, for the caps the Page tab and the reserve function both count. */
export const GALLERY_CAPS = { videos: GALLERY.video.max, images: GALLERY.image.max } as const;

/**
 * Check measured facts against the spec, in the order a person would fix them: what kind of
 * file, how big a file, then the picture, then the clock. Returns the first problem, or null.
 * Caps and the daily limit are the server's to count and are not checked here.
 */
export function checkMedia(slot: GallerySlot, facts: MediaFacts): GalleryProblem | null {
  if (!slotFormats(slot).includes(facts.format)) return galleryProblem("media.format", slot, facts);
  if (facts.bytes > slotBytesMax(slot)) return galleryProblem("media.too_large", slot, facts);
  if (!(facts.width > 0 && facts.height > 0)) return galleryProblem("media.unreadable", slot, facts);

  if (slot === "share_image") {
    const s = GALLERY.shareImage;
    return facts.width === s.width && facts.height === s.height ? null : galleryProblem("media.share_size", slot, facts);
  }

  const spec = slot === "video" ? GALLERY.video : slot === "banner" ? GALLERY.banner : GALLERY.image;
  if (!isSixteenNine(facts.width, facts.height)) return galleryProblem("media.not_16_9", slot, facts);
  if (facts.width < spec.minWidth || facts.height < spec.minHeight) return galleryProblem("media.too_small", slot, facts);

  if (slot === "video") {
    const v = GALLERY.video;
    if (facts.durationMs == null || facts.fps == null) return galleryProblem("media.unreadable", slot, facts);
    /* Rounded to the tenth the way the clock shows it, so a 60.04 s export is not refused for 40 ms. */
    if (facts.durationMs > v.secondsMax * 1000 + 499) return galleryProblem("media.too_long", slot, facts);
    if (facts.durationMs < v.secondsMin * 1000 - 499) return galleryProblem("media.too_short", slot, facts);
    /* 23.976 is 24 to everybody who exports it; 59.94 is 60. */
    /* A floor and no ceiling: `fpsMax` is the most the gallery plays, and the review encodes a
       faster source down to it (video_review.output_fps). Until 12 Dec 2026 it was also a
       refusal, so a 60 fps OpenGame recording, whose variable timestamps average a hair over 60
       (OG Warfare's "Jungle and Hijacked" measured 60.28), was refused as damaged when its
       creator featured it, from a review that would have written it at 60 anyway. */
    if (facts.fps < v.fpsMin - 0.1) return galleryProblem("media.fps", slot, facts);
  }
  return null;
}

/** The whole spec in one line per slot, for help text. Numbers from limits.json, words from here. */
export function specLine(slot: GallerySlot): string {
  const v = GALLERY.video;
  const i = GALLERY.image;
  switch (slot) {
    case "video":
      return `16:9, ${px(v.minWidth, v.minHeight)} or more, ${v.fpsMin} fps or more (played at up to ${v.fpsMax}), ${v.secondsMin} to ${v.secondsMax} seconds. ${formatList(v.containers)}, up to ${megabytes(v.bytesMax)}.`;
    case "image":
      return `16:9, ${px(i.minWidth, i.minHeight)} to ${px(i.maxWidth, i.maxHeight)}. ${formatList(i.formats)}, up to ${megabytes(i.bytesMax)}.`;
    case "banner": {
      const b = GALLERY.banner;
      return `16:9, ${px(b.minWidth, b.minHeight)} to ${px(b.maxWidth, b.maxHeight)}. ${formatList(b.formats)}, up to ${megabytes(b.bytesMax)}.`;
    }
    case "share_image": {
      const s = GALLERY.shareImage;
      return `Exactly ${px(s.width, s.height)}. ${formatList(s.formats)}, up to ${megabytes(s.bytesMax)}.`;
    }
  }
}

/** Which slot a gallery item of a given media_kind fills. */
export function slotForKind(kind: string): GallerySlot | null {
  switch (kind) {
    case "cover":
      return "banner";
    case "og_image":
      return "share_image";
    case "screenshot":
      return "image";
    case "gameplay_video":
    case "trailer":
    case "clip":
      return "video";
    default:
      return null;
  }
}
