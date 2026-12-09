/**
 * The shape of a game page's media as the Page tab, the CLI and the API all see it.
 *
 * One contract for three readers. GET /api/v1/games/{id}/media returns `PageMedia`; the Page
 * tab renders it; `opengame media list --json` prints it. The server builds it in one reader
 * and nothing else assembles one, so a tile and a CLI line cannot disagree about whether an
 * item is live or where it sits.
 *
 * It lives in the protocol package, beside every other creator API shape, because the CLI is
 * published and cannot import from the website's code; the site's own gallery types module
 * re-exports all of it, so both read the same names from the same file.
 *
 * Browser-safe: no server imports. Errors use the platform's body (`error`, `message`,
 * `retry`) with the media spec's `code` and `fix` beside them, so the CLI's existing error
 * handling reads them unchanged and the uploader gets the one sentence the spec wrote
 * (packages/shared/src/gallery.ts).
 */
import type { GalleryCode, GallerySlot, MediaFacts } from "@opengame/shared/gallery";

export type { GalleryCode, GallerySlot, MediaFacts };

/**
 * Where an item is in its life. `uploading` until the browser or CLI has sent every part;
 * `checking` while the review runs (title and description can still change); `live` once it
 * passed and its encodes are public; `refused` with a reason; `unavailable` when every
 * provider stayed down past `gallery.review.retryHours` and the creator should try again.
 */
export type GalleryState = "uploading" | "checking" | "live" | "refused" | "unavailable";

export interface RefusalEvidence {
  /** A frame the creator may see (never for sexual content, minors, gore or hate). */
  frameUrl?: string;
  /**
   * The poster (a video) or still (an image) the review made before it refused, for the tile:
   * the item's own picture rather than the frame the problem was found on. Signed, owner only,
   * and under the same rule as `frameUrl`.
   */
  stillUrl?: string;
  /** Where in a video the problem is, for flashing and audio. */
  atMs?: number;
  toMs?: number;
  /** The text the review read, and where, as fractions of the frame: for boxing a web address. */
  text?: string;
  box?: { x: number; y: number; w: number; h: number };
}

export interface Refusal {
  code: GalleryCode;
  message: string;
  fix: string;
  /** When the review decided. */
  at: string;
  evidence?: RefusalEvidence;
  /** Set once staff approved it on appeal ("Approved after your reply"). */
  appealed?: boolean;
}

export interface HoverWindow {
  fromMs: number;
  toMs: number;
  /** True when the creator never chose and the review picked the busiest stretch. */
  ourPick: boolean;
}

export interface GalleryItem {
  id: string;
  slot: GallerySlot;
  /** game_media.kind: cover, og_image, screenshot, gameplay_video, trailer or clip. */
  kind: string;
  state: GalleryState;
  /**
   * Where players meet it in the strip, counting the banner as 1. Null for anything that
   * is not live: players never see it, so it takes no number (it still holds its cap place).
   */
  stripNumber: number | null;
  /** For a checking item: the number it takes if it passes now. */
  joinsAt: number | null;
  /** Order among the gallery items, live or not, as the creator arranged them. */
  position: number;
  title: string | null;
  description: string | null;
  /** A gallery video's type: a trailer (true) or gameplay (false). */
  trailer: boolean;
  /**
   * The game's one main trailer (always a trailer too). Players meet it first after the banner,
   * and the cards play it unless the creator chose other footage. Absent from a server that
   * predates it, which reads as false.
   */
  mainTrailer?: boolean;
  /** A still to draw on the tile: the poster for a video, the image itself for an image. */
  stillUrl: string | null;
  /** Videos: the 1080p encode once live, or a local object URL while uploading. */
  videoUrl: string | null;
  /** Videos: the 720p encode once live. */
  videoSmallUrl: string | null;
  /** Videos: the hover loop once live. */
  hoverUrl: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  fps: number | null;
  hasAudio: boolean;
  /** Set when this item is a featured recording ("Recorded on OpenGame"). */
  recordingId: string | null;
  hover: HoverWindow | null;
  /**
   * Videos, once live: the busiest stretches the review measured, busiest first, each as long
   * as the hover window it would make. The first is our pick. The hover dialog offers them as
   * quick picks; absent when the review did not measure them.
   */
  moments?: { fromMs: number; toMs: number }[] | null;
  /** Videos: the poster frame, in ms from the start. */
  posterMs: number | null;
  refusal: Refusal | null;
  /** Upload progress while `uploading`. */
  upload: { sentBytes: number; totalBytes: number; resumed: boolean } | null;
  /**
   * How many review attempts so far. For a refused or unavailable item, the count it ended on;
   * for a checking item, above 0 means an attempt could not finish and the review is being tried
   * again after a wait.
   */
  attempts: number;
  /** The file's SHA-256 as the uploader measured it, lowercase hex: what `opengame media sync`
   * matches opengame.json's files by, so a file already on the page is not sent twice. */
  sha256: string | null;
  /**
   * How long each part of the last review took, in milliseconds, once it has decided: reading
   * the file, the encodes (videos only, null for an image), and the content checks. Null
   * while the review runs and for items made before reviews existed. `--wait` prints these as
   * its stages.
   */
  checks: { file: number | null; encode: number | null; content: number | null } | null;
  /**
   * Copied from what the game page already showed before the Page tab existed: a reviewer's or
   * the wizard's footage or screenshot, on its original file. It was never through the media
   * review, so it has no poster, 720p encode or hover window of its own yet.
   */
  adopted?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type BannerStyle = "directed" | "classic" | "own";

/**
 * OpenGame-placed video (team trailer in `BILLBOARD_TRAILERS`, or a staff/billboard hover clip)
 * that players see unless the creator removes it or adds a video of their own. It does not use
 * one of the creator's video slots.
 */
export interface TeamTrailer {
  /** "page_and_cards" appears in the game page strip and on cards; "cards_only" plays on cards only. */
  scope: "page_and_cards" | "cards_only";
  videoUrl: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  fps: number | null;
  showing: boolean;
  hidden: boolean;
}

/** A picture or video on one of the game's updates: a gallery item, and the update it is on. */
export type UpdateItem = GalleryItem & { updateId: string };

export interface PageMedia {
  game: {
    id: string;
    publicId: string;
    title: string;
    handle: string | null;
    slug: string | null;
    /** The public game page, for "Open game" and toasts. */
    url: string;
    kind: string;
  };
  banner: {
    style: BannerStyle;
    /** The house banner that shows whenever Your own is not live (Directed or Classic). */
    house: { style: "directed" | "classic"; stillUrl: string | null; ready: boolean };
    /**
     * Each house style's own picture when one has been made, for the Banner dialog's three
     * pictures to choose by. Null for a style never made for this game ("Not made yet").
     */
    styleStills?: { directed: string | null; classic: string | null };
    /**
     * The house style being drawn for the live version right now (a publication or a restyle),
     * else null. Its picture is not in `styleStills` until it lands.
     */
    making?: "directed" | "classic" | null;
    /**
     * What choosing the other house style does: `redraws` the live banner in it, applies
     * `at_publish` (nothing is live yet), or `never` (a mod or a decompilation, whose banner the
     * creator cannot have redrawn, so the dialog does not offer it).
     */
    restyle?: "redraws" | "at_publish" | "never";
    /** The creator's own banner, in whatever state it is in. Null when never uploaded. */
    own: GalleryItem | null;
    /** What players see right now. */
    shownUrl: string | null;
  };
  share: {
    /** The uploaded 1200×630 share image, if any. */
    own: GalleryItem | null;
    /** The card links unfurl to right now (the share image when live, otherwise the built card). */
    cardUrl: string;
    /** The card built from the banner, for the Reset preview. */
    builtCardUrl: string;
    /** The words a chat sets beside the card (og:title and og:description), for the previews. */
    unfurl?: { title: string; description: string };
  };
  /** Gallery items (images and videos, uploaded or featured), in the creator's order. */
  items: GalleryItem[];
  /** Pictures and videos on the game's updates, apart from the page's. Absent from an older server. */
  updateItems?: UpdateItem[];
  caps: {
    /* `over`: more are held than the cap allows, which only an adopted game can be (it kept
       everything its page already showed). Nothing more is added until it is not. */
    videos: { held: number; live: number; max: number; over?: boolean };
    images: { held: number; live: number; max: number; over?: boolean };
  };
  daily: {
    videos: { used: number; max: number };
    images: { used: number; max: number };
    /** ISO time the UTC day turns. */
    resetsAt: string;
  };
  cards: {
    /** The gallery video whose window cards play, or null when cards show the banner. */
    mediaId: string | null;
    title: string | null;
    hover: HoverWindow | null;
    /** The hover loop's URL, when one is live. */
    loopUrl: string | null;
    stillUrl: string | null;
  };
  /** The trailer OpenGame cut for this game, if one exists. Absent from an older server. */
  teamTrailer?: TeamTrailer | null;
}

/**
 * GET /api/v1/media/spec: the rules, from limits.json, for anybody. `lines` are the spec's
 * own sentences (gallery.ts specLine), so a reader prints them rather than writing its own.
 * `daily` is there only when the request carried a credential: that account's checks today.
 */
export interface MediaSpecResponse {
  apiVersion?: string | number;
  /** The `gallery` block of limits.json as the browser projection carries it. */
  gallery: Record<string, unknown>;
  lines: Record<GallerySlot, string>;
  daily?: PageMedia["daily"];
}

/** A recording the creator could feature, with why not when they cannot. */
export interface FeaturableRecording {
  id: string;
  title: string;
  caption: string | null;
  durationMs: number;
  width: number;
  height: number;
  hasAudio: boolean;
  posterUrl: string | null;
  videoUrl: string | null;
  createdAt: string;
  /** Null when it can be featured. */
  blocked: null | { code: "recording.too_long" | "recording.too_short" | "recording.too_small" | "recording.already_featured" | "gallery.videos_full" | "media.too_large"; message: string };
  /**
   * The clip can be featured only as a part of it, 5 to 60 seconds sent as `window`: it is longer
   * than the gallery's 60 seconds, or larger than its video ceiling. Absent from an older server.
   */
  needsCut?: boolean;
  /** When featured already, the gallery item it became. */
  featuredAs: string | null;
  /** The clip's frame rate, for the row's facts ("0:17 · 1080p · 60 fps"). */
  fps?: number | null;
  /**
   * Who can see the clip itself: public, unlisted, or private (a saved clip is private). A
   * private clip can be featured too, and featuring it copies it into the gallery without
   * changing this, so it stays off its owner's profile.
   */
  visibility: "public" | "unlisted" | "private";
}

/** POST /api/v1/games/{id}/media/uploads */
export interface ReserveRequest {
  slot: GallerySlot;
  /** Videos only: label it a trailer. */
  trailer?: boolean;
  /**
   * Videos only: make it the game's main trailer, which makes it a trailer, puts it first in the
   * strip and takes the word Main off the previous one. An image's category is its slot:
   * `banner` for the game's banner, `image` for a gameplay image.
   */
  mainTrailer?: boolean;
  /** The mime the file says it is, and the facts measured from its bytes. */
  mime: string;
  sha256: string;
  facts: MediaFacts;
  fileName?: string;
  title?: string;
  description?: string;
  /** One of the game's updates: the picture or video goes on that update, not the page. */
  update?: string;
}

export interface ReserveResponse {
  item: GalleryItem;
  upload: {
    id: string;
    partBytes: number;
    partCount: number;
    /** The first batch of part URLs (up to play.recording.cloud.partsPerRequestMax), signed with
        the reservation, so the first request after it is a part rather than a request for URLs. */
    parts?: { part: number; url: string }[];
  };
  /** True when this exact file (same sha256) was approved for this game on appeal: the review
      skips its content checks and only encodes it. The bytes are still sent, every part, since
      the item has its own source key and upload. */
  known?: boolean;
}

/** POST /api/v1/games/{id}/media/{mediaId}/parts */
export interface PartsRequest { from: number; count: number }
export interface PartsResponse { parts: { part: number; url: string }[]; uploaded: { part: number; etag: string }[] }

/** POST /api/v1/games/{id}/media/{mediaId}/complete */
export interface CompleteRequest { parts: { part: number; etag: string }[] }

/** PATCH /api/v1/games/{id}/media/{mediaId} */
export interface EditRequest {
  title?: string | null;
  description?: string | null;
  /** False also takes Main off a main trailer. */
  trailer?: boolean;
  /** Videos: make this the main trailer (true, which also makes it a trailer), or not (false). */
  mainTrailer?: boolean;
  hover?: { fromMs: number; toMs: number } | null;
  posterMs?: number;
  /** Make this video the one cards play (true), or stop cards playing it (false). */
  cardsPlay?: boolean;
}

/** PUT /api/v1/games/{id}/media/order */
export interface OrderRequest { ids: string[] }

/** POST /api/v1/games/{id}/media/from-recording */
export interface FromRecordingRequest {
  recordingId: string;
  title?: string;
  description?: string;
  /** Feature this part of the clip, in ms of the clip, 5 to 60 seconds long; the review cuts it. */
  window?: { fromMs: number; toMs: number };
}

/** PUT /api/v1/games/{id}/media/banner-style */
export interface BannerStyleRequest { style: BannerStyle }

/** PUT /api/v1/games/{id}/media/team-trailer */
export interface TeamTrailerRequest { hidden: boolean }

/** Every error body from these routes. */
export interface GalleryErrorBody {
  error: string;
  message: string;
  retry?: "now" | "later" | "never";
  code?: GalleryCode | string;
  fix?: string;
}

/** The bell kinds this feature writes, read by lib/social/projections.ts. */
export const GALLERY_NOTIFICATION_KINDS = ["media.live", "media.refused", "media.unavailable", "media.approved"] as const;
export type GalleryNotificationKind = (typeof GALLERY_NOTIFICATION_KINDS)[number];

/** Routes, in one place, so the client and the CLI do not each spell them. */
export const galleryRoutes = {
  spec: () => "/api/v1/media/spec",
  page: (game: string) => `/api/v1/games/${encodeURIComponent(game)}/media`,
  uploads: (game: string) => `/api/v1/games/${encodeURIComponent(game)}/media/uploads`,
  item: (game: string, id: string) => `/api/v1/games/${encodeURIComponent(game)}/media/${encodeURIComponent(id)}`,
  parts: (game: string, id: string) => `/api/v1/games/${encodeURIComponent(game)}/media/${encodeURIComponent(id)}/parts`,
  complete: (game: string, id: string) => `/api/v1/games/${encodeURIComponent(game)}/media/${encodeURIComponent(id)}/complete`,
  retry: (game: string, id: string) => `/api/v1/games/${encodeURIComponent(game)}/media/${encodeURIComponent(id)}/retry`,
  order: (game: string) => `/api/v1/games/${encodeURIComponent(game)}/media/order`,
  fromRecording: (game: string) => `/api/v1/games/${encodeURIComponent(game)}/media/from-recording`,
  recordings: (game: string) => `/api/v1/games/${encodeURIComponent(game)}/media/recordings`,
  bannerStyle: (game: string) => `/api/v1/games/${encodeURIComponent(game)}/media/banner-style`,
  teamTrailer: (game: string) => `/api/v1/games/${encodeURIComponent(game)}/media/team-trailer`,
} as const;
