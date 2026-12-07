import { EXIT } from "@opengame/protocol";
import { galleryRoutes } from "@opengame/protocol/gallery";
import { CliError, terminalText, type Output } from "./output";
import { addFile, mediaRefusal, mediaTarget, pageFor, pageTab } from "./media";

/**
 * `opengame share-image`: the exact 1200×630 picture links to the game unfurl to (`set`), or
 * back to the card built from the banner (`reset`). The upload is media.ts's.
 */

type Flags = Record<string, string | boolean>;

async function setCommand(root: string, file: string | undefined, flags: Flags, output: Output) {
  if (!file) throw new CliError("arguments", "Name the share image, as in opengame share-image set card.png --wait.", EXIT.input, { next: "opengame share-image set <file> --wait" });
  const target = await mediaTarget(root, flags, "opengame share-image set");
  try {
    const { item, page, settings } = await addFile(target, file, "share_image", flags, output, "share-image set");
    const title = terminalText(page.game.title);
    const live = item.state === "live";
    output.emit({ type: "result", command: "share-image set", data: { mediaId: item.id, state: item.state, item, url: live ? page.game.url : settings,
      next: live ? null : "opengame media list",
      message: live ? `Your share image is live on ${title}. Links shared from now on show it.`
        : `Your share image is in and being checked, which takes about 15 seconds. Until it passes, links show the card built from your banner.\nSee it with opengame media list, or add --wait to stay until it is decided.\n${settings}` } });
  } finally { await target.api.close(); }
}

/** Back to the built card. Not asked first: Reset on the Page tab is not, and the built card is what a game has without one. */
async function resetCommand(root: string, flags: Flags, output: Output) {
  const target = await mediaTarget(root, flags, "opengame share-image reset");
  try {
    const page = await pageFor(target, output, "share-image reset");
    const settings = pageTab(target.api, page.game.publicId);
    const title = terminalText(page.game.title);
    const own = page.share.own;
    if (own) {
      try { await target.api.json(galleryRoutes.item(target.game, own.id), { token: target.token, method: "DELETE" }); }
      catch (error) { throw mediaRefusal(error, output, "share-image reset", settings); }
    }
    output.emit({ type: "result", command: "share-image reset", data: { removed: Boolean(own), ...(own ? { mediaId: own.id } : {}), url: settings,
      message: own ? `Removed your share image. Links to ${title} now show the card built from its banner.`
        : `${title} has no share image of its own, so links already show the card built from its banner.` } });
  } finally { await target.api.close(); }
}

/** `opengame share-image <set|reset> [file]`. */
export async function shareImageCommand(sub: string | undefined, args: string[], root: string, flags: Flags, output: Output) {
  if (sub === "set") return setCommand(root, args[0], flags, output);
  if (sub === "reset") {
    if (args.length) throw new CliError("arguments", "opengame share-image reset takes no file.", EXIT.input, { next: "opengame share-image reset" });
    return resetCommand(root, flags, output);
  }
  throw new CliError("arguments", `${sub ? `opengame share-image has no ${terminalText(sub)}. ` : ""}Use opengame share-image set <file>, or opengame share-image reset.`, EXIT.input, { next: "opengame share-image --help" });
}
