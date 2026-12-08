import { EXIT } from "@opengame/protocol";
import { galleryRoutes, type BannerStyle } from "@opengame/protocol/gallery";
import { CliError, terminalText, type Output } from "./output";
import { addFile, mediaRefusal, mediaTarget, pageFor, pageTab } from "./media";

/**
 * `opengame banner`: the creator's own banner (`set`), and which banner the page shows
 * (`style`). The upload is media.ts's, so a banner is measured, sent and checked exactly as
 * a gallery image is; only the slot and the words differ.
 */

type Flags = Record<string, string | boolean>;

const STYLE_NAMES: Record<BannerStyle, string> = { directed: "Directed", classic: "Classic", own: "Your own" };
const STYLES = Object.keys(STYLE_NAMES) as BannerStyle[];

async function setStyle(target: Awaited<ReturnType<typeof mediaTarget>>, style: BannerStyle, output: Output, command: string, url: string) {
  try { return await target.api.json(galleryRoutes.bannerStyle(target.game), { token: target.token, method: "PUT", body: { style } }); }
  catch (error) { throw mediaRefusal(error, output, command, url); }
}

async function setCommand(root: string, file: string | undefined, flags: Flags, output: Output) {
  if (!file) throw new CliError("arguments", "Name the banner image, as in opengame banner set key-art.png --wait.", EXIT.input, { next: "opengame banner set <file> --wait" });
  const target = await mediaTarget(root, flags, "opengame banner set");
  try {
    const { item, page, settings, waited } = await addFile(target, file, "banner", flags, output, "banner set");
    const title = terminalText(page.game.title);
    if (item.state !== "live") {
      output.emit({ type: "result", command: "banner set", data: { mediaId: item.id, state: item.state, item, url: settings, next: "opengame media list",
        message: `Your banner is in and being checked, which takes about 15 seconds. Your house banner stays up until it passes.\nSee it with opengame media list, or add --wait to stay until it is decided.\n${settings}` } });
      return;
    }
    /* Passing makes it the banner on the server's side; saying so again is harmless, and it
       is what makes the sentence below true against a server that left that to the client. */
    if (waited && page.banner.style !== "own") await setStyle(target, "own", output, "banner set", settings);
    const links = page.share.own?.state === "live" ? "" : "\nLinks shared from now on show a card built from it.";
    output.emit({ type: "result", command: "banner set", data: { mediaId: item.id, state: item.state, item, bannerStyle: "own", url: page.game.url,
      message: `Your own banner is live on ${title}, and its banner style is now Your own.${links}` } });
  } finally { await target.api.close(); }
}

async function styleCommand(root: string, value: string | undefined, flags: Flags, output: Output) {
  const style = STYLES.find(name => name === value);
  if (!style) throw new CliError("invalid_flag", `Choose the banner style: opengame banner style ${STYLES.join(", ")}.`, EXIT.input, { next: "opengame banner style classic" });
  const target = await mediaTarget(root, flags, "opengame banner style");
  try {
    const page = await pageFor(target, output, "banner style");
    const settings = pageTab(target.api, page.game.publicId);
    if (style === "own" && page.banner.own?.state !== "live") {
      throw new CliError("invalid_flag", page.banner.own ? `Your own banner is ${page.banner.own.state === "checking" ? "still being checked" : "not live"}, so the page cannot show it yet. ${page.banner.own.state === "checking" ? "It becomes the banner once it passes." : "Upload another with opengame banner set <file> --wait."}`
        : "There is no banner of your own yet. Upload one with opengame banner set <file> --wait.", EXIT.input, { next: "opengame banner set <file> --wait" });
    }
    const raw = await setStyle(target, style, output, "banner style", settings);
    /* `restyling`: the house banner is being drawn again in this style, as the Details tab says. */
    const drawing = raw.restyling === true ? ` It is being drawn in the ${STYLE_NAMES[style].toLowerCase()} style, in a few minutes, and the current banner stays until then.` : "";
    output.emit({ type: "result", command: "banner style", data: { bannerStyle: style, url: settings,
      message: `${terminalText(page.game.title)}'s banner style is now ${STYLE_NAMES[style]}.${drawing}` } });
  } finally { await target.api.close(); }
}

/** `opengame banner <set|style> [arg]`. */
export async function bannerCommand(sub: string | undefined, args: string[], root: string, flags: Flags, output: Output) {
  if (sub === "set") return setCommand(root, args[0], flags, output);
  if (sub === "style") return styleCommand(root, args[0], flags, output);
  throw new CliError("arguments", `${sub ? `opengame banner has no ${terminalText(sub)}. ` : ""}Use opengame banner set <file>, or opengame banner style ${STYLES.join("|")}.`, EXIT.input, { next: "opengame banner --help" });
}
