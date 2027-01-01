import { resolve } from "node:path";
import { z } from "zod";
import { ANALYTICS_WINDOW_KINDS, DEFAULT_GAME_KIND, GALLERY, GAME_KIND_SLUGS, LIMITS, REMOVED_ANALYTICS_FILTERS } from "@opengame/shared";
import { ANALYTICS_FILTERS_REMOVED, BANNER_STYLE_CHOICES, CREATOR_TOKEN_PATTERN, EXIT, SAVE_REASON_CHARS, cliUsageCommand, repairFindingSchema } from "@opengame/protocol";
import { largeAssetLimits } from "@opengame/shared/large-assets";
import { AGENT_MARKERS, Output, CliError, agentMode, hang, preferHuman } from "./output";
import { applyNetworkDefaults } from "./network";
import { AUTO_HELP } from "./auto";
import { folderArgument, loadManifest, projectFor } from "./files";
import { CLI_VERSION } from "./version";
import { finishUpdateNotice, offerUpdateNotice, startUpdateCheck } from "./update-notice";
import { setClientUsage } from "./http";
import { skillsCommand } from "./skills";
import { refreshSkills, setupCommand } from "./setup";
import { RANGE_NOT_SUPPORTED, RETIRED_RANGE_OPTIONS } from "./analytics-contract";
import { contractHelp } from "./contract-help";
import { ENGINE_IDS, sourceSettingsDiagnostics, THREADED_TARGET } from "./engines";
import { safeReadFile } from "./safe-fs";
import { launchNotice, requireLaunched } from "./launch";

/* Each command's own modules are imported where main() runs that command, not here. Every
   `opengame` run is a new process, and an import at the top of this file is evaluated by all
   of them: `opengame --help` built the deploy's archiver, the preflight's HTML and JavaScript
   parsers, the dev server's Worker modules and every command's schemas before printing a
   line, and a test suite that drives the real binary 280 times a row paid for that each
   time (rounds 172A and 173A, 24 Nov 2026). esbuild keeps the one bundle and evaluates a
   module the first time an import of it runs, so the same code runs in the same order for
   the command that needs it. What stays above is what parsing, help and the steps every
   command takes (the launch check, the project folder, the skills refresh) use. */

/** `only` names the kind of project a flag is for. Help lists those flags under their own
 * heading, after the ones everybody uses, so a Phaser creator reading check --help is not
 * handed a Unity asset plan as the first option. */
type Flag = { name: string; type: "boolean" | "string"; description: string; values?: string[]; default?: string; env?: string; only?: string };
const json: Flag = { name: "json", type: "boolean", description: "Print one formatted JSON result or error, including notices and findings." };
const jsonl: Flag = { name: "jsonl", type: "boolean", description: "Stream one JSON event per line. The last line is a result or an error." };
const stdin: Flag = { name: "token-stdin", type: "boolean", description: "Read the token from stdin instead of OPENGAME_TOKEN or the saved login." };
const externalAssets: Flag = { name: "external-assets", type: "string", only: "Unity, Kaigen and large-game exports", description: 'Asset plan JSON naming its kind, or auto. For a large export, --external-assets auto is the same as a plan of {"delivery":"large-game-v1","assets":"auto"}: opengame chooses which files to send separately. For Kaigen: {"delivery":"kaigen-assets-v1","assets":["cooked/","oc_heads/"]}, where a path ending in / takes every eligible file under it. Any account can use either plan; the server checks every plan again.' };
const unityAssets: Flag = { name: "unity-assets", type: "string", only: "Unity, Kaigen and large-game exports", description: 'Unity asset plan JSON: {"assets":["Build/game.data"]}. The same as --external-assets for a Unity plan. Paths are relative to the export root; the server checks the plan again.' };
const acceptStatement: Flag = { name: "accept-statement", type: "string", only: "Unity, Kaigen and large-game exports", description: "No longer needed: no asset plan asks for a statement. Accepted and ignored, so a command written for an older CLI still runs." };
const human: Flag = { name: "human", type: "boolean", description: "Print for a person even when a coding agent's variable such as CLAUDECODE is set. Prompts still need a terminal." };
const noBrowser: Flag = { name: "no-browser", type: "boolean", description: "Print the URL instead of opening a browser." };
/* deploy and check --build install a project's missing packages from its lockfile before the
   build (deploy.ts, installDependencies); this is the way to build on whatever is installed. */
const noInstall = (who: string): Flag => ({ name: "no-install", type: "boolean", description: `Build with what is installed. Without it, when package.json names packages that are not installed and the folder has no node_modules yet, ${who} installs them from the lockfile beside package.json (npm ci, pnpm install --frozen-lockfile, yarn install or bun install). Otherwise it stops and names the install command to run, and where.` });
/* The four kinds come from packages/shared/game-kinds.json, so help lists what init takes
   and a fifth kind reaches both without an edit here. `values` is help only; initProject
   is what refuses a wrong one, through kindFlags. */
const kindFlag = (description: string): Flag => ({ name: "kind", type: "string", values: [...GAME_KIND_SLUGS], default: DEFAULT_GAME_KIND, description });
/* What `opengame publish` answers, and `deploy --publish` with it: the deploy page's Confirm and
   publish form as flags. Each left out is what that form would have sent untouched. */
const publishFlags = (when: string): Flag[] => [
  { name: "jam", type: "string", description: `${when}Enter the game in this open jam or fest once it is live, by the key opengame jams lists. What the event needs is checked first, so nothing is published when an answer is missing or wrong.` },
  ...entryFlags(when),
  { name: "no-jam", type: "boolean", description: `${when}Publish without entering a jam or fest, and without the question or the notice about the open ones.` },
  { name: "track", type: "string", description: `${when}The jam track, when the release enters the jam. opengame jams <slug> lists them.` },
  { name: "models", type: "string", description: `${when}Comma-separated models the game was made with, from the jam's form.` },
  { name: "sponsor", type: "string", description: `${when}Comma-separated sponsor tracks to enter.` },
  { name: "sponsor-email", type: "string", description: `${when}The email of the account you used at each sponsor, as sponsor=email, separated by commas.` },
  { name: "sponsor-post", type: "string", description: `${when}A link to your post on X about the game, for a sponsor track that asks for one, such as Meshy's, as sponsor=link, separated by commas. opengame jams <slug> says which tracks ask.` },
  bannerStyleFlag(`${when}How the banner OpenGame draws for the game is made. Without it, the game's own choice, or your account's default. `),
  { name: "unlisted", type: "boolean", description: `${when}Publish it unlisted: anybody with the link can play it and its plays count as usual, but it is on no gallery, profile or jam list, and not in search. Without it, the game keeps its own choice (opengame listing), which is public unless you changed it. Not with the jam's flags: a jam lists only public games.` },
];
/* What an event can ask of an entry, beside --jam wherever a game is entered. */
function entryFlags(when: string): Flag[] {
  return [
    { name: "theme-ok", type: "boolean", description: `${when}With --jam: the creator says the game fits the event's theme. opengame jams <key> prints the theme.` },
    { name: "category", type: "string", description: `${when}With --jam: which of the event's categories the game is in, when it asks. opengame jams <key> lists them.` },
    { name: "subcategory", type: "string", description: `${when}With --jam: the choice inside that category, when the event asks.` },
  ];
}
/* How the house banner is drawn (22 Nov 2026): the choice the publish step and the Details tab
   offer. `values` is help only; publishAnswers and detailsCommand refuse anything else. */
function bannerStyleFlag(lead: string): Flag {
  return { name: "banner-style", type: "string", values: [...BANNER_STYLE_CHOICES], description: `${lead}directed: art directed in several passes from the game's frames and code, in a few minutes. classic: one picture made from its frames.` };
}
/* How the game is played (17 Nov 2026): the flags for what `players` in opengame.json says
   (packages/protocol playersSchema). Metadata only: the game brings its own netcode. */
const playersFlags = (lead: string): Flag[] => [
  { name: "players", type: "string", values: ["single", "private", "online", "auto"], description: `${lead}single: played alone. private: friends join by a code or a link. online: players are matched with strangers.` },
  { name: "min-players", type: "string", description: `With --players private or online, the fewest players a session needs, 1 to ${LIMITS.platform.manifest.playersMax}. 1 when it can also be played alone. Defaults to 2.` },
  { name: "max-players", type: "string", description: `With --players private or online, the most players in one session, 2 to ${LIMITS.platform.manifest.playersMax}.` },
];
const basedOnFlag = (when: string): Flag => ({ name: "based-on", type: "string",
  description: `The game a decomp or a mod is made from, as in --based-on "Doom"${when}. Required for a decomp or a mod, and not allowed for a game or a world.` });

/** One table drives parsing, `help` and `help --json`, so the schema an agent
 * reads is the parser it is talking to. */
const commands: Record<string, { args?: string; description: string; flags: Flag[]; examples?: string[] }> = {
  init: { args: "[dir]", description: `Create opengame.json for an existing game. Every field defaults to Auto. ${AUTO_HELP} A person at a terminal is asked the game's name and nothing else, and Enter takes Auto. When opengame.json is already there, fill in the fields it leaves blank and keep the rest.`, flags: [
    { name: "title", type: "string", description: "Game title, or auto (the default). On Auto, review names the game from what it reads in it. A title you give is yours; review offers a tidied copy (title case, spacing) on the deploy's page, and you keep whichever you choose." }, { name: "description", type: "string", description: `One or two sentences about the game, ${LIMITS.text.gameDescription.productMin} to ${LIMITS.text.gameDescription.max} characters, or auto (the default), and review writes it from the game. Words you give are offered back with their casing and grammar tidied, and you can keep yours.` },
    { name: "output", type: "string", description: "Static build folder. Required when several outputs contain index.html." },
    { name: "engine", type: "string", values: [...ENGINE_IDS], description: "Engine export recipe. Otherwise detect source markers and built-export signatures; unknown projects use custom." },
    { name: "genre", type: "string", description: `auto (the default) or a genre slug. On Auto, review picks the genre and its subgenre from the game, and the deploy's page shows them to accept or change. A wrong slug lists them.` },
    ...playersFlags("Without it, auto: review works out how the game is played from the game. "),
    kindFlag("What you are making. Without it, a game. init does not ask."), basedOnFlag(""), json],
    examples: ['opengame init . --title "My game"', 'opengame init . --kind mod --based-on "Doom"', "opengame init . --players private --min-players 2 --max-players 8"] },
  dev: { args: "[dir]", description: "Serve a local export with game-runtime headers. Under a contract that adds the SDK, pages also get the host runtime and SDK, as they do when hosted. If the contract supports opting out, sdk.inject: false leaves out the SDK.", flags: [
    { name: "port", type: "string", description: "Loopback port. Zero (the default) chooses a free port." },
    { name: "contract", type: "string", description: contractHelp() },
    { name: "build", type: "boolean", description: "Run the manifest build before serving an immutable snapshot." }, noInstall("--build"),
    { name: "external-assets", type: "string", only: "Unity, Kaigen and large-game exports", description: "The asset plan or auto selection used by check and deploy. Planned files are served from disk on request; the remaining export must fit the ordinary limits. This command serves locally without hashing or uploading." }, json],
    examples: ["opengame dev . --build", `opengame dev . --contract ${THREADED_TARGET}`, "opengame dev . --external-assets kaigen-assets.json"] },
  vendor: { args: "[dir]", description: "Create a separate export with dependencies downloaded at their exact versions, rewritten and hashed.", flags: [
    { name: "output", type: "string", description: "New staging folder inside the project. Defaults to .opengame/vendor; existing folders are never overwritten." },
    { name: "build", type: "boolean", description: "Run the manifest build before vendoring." }, noInstall("--build"), json], examples: ["opengame vendor . --output vendored"] },
  check: { args: "[dir]", description: "Find local build and asset problems before uploading.", flags: [externalAssets, unityAssets,
    { name: "vendor", type: "boolean", description: "Download dependencies from approved sources at the exact versions your code names into the packaging copy, with hashes and licenses." },
    { name: "build", type: "boolean", description: "Run the build command from opengame.json first, so the check reads fresh output." },
    noInstall("--build"), json],
    examples: ["opengame check .", "opengame check . --build --json"] },
  deploy: { args: "[dir]", description: "Build, check and upload a release, then return with the address of its deployment page, where the checks run and the private preview plays once they pass. Add --wait to stay until they finish. Once the preview is ready, the achievements opengame.json declares are saved by deploy --wait or by the next opengame status in this folder. Removing an achievement from opengame.json does not switch it off. To retire one, run opengame achievements retire <id> and take it out of opengame.json too, since a deploy that still declares it turns it back on. Unlocks are never deleted.", flags: [externalAssets, unityAssets, acceptStatement,
    { name: "title", type: "string", description: "Title when deploy creates a missing manifest. Auto when left out." },
    { name: "description", type: "string", description: "Description when deploy creates a missing manifest. Auto when left out." },
    { name: "genre", type: "string", description: "Genre when deploy creates a missing manifest. Auto when left out." },
    kindFlag("Kind when deploy creates a missing manifest. Without it, a game."), basedOnFlag(" when deploy creates a missing manifest"),
    { name: "output", type: "string", description: "Static build folder when deploy creates a missing manifest." },
    { name: "vendor", type: "boolean", description: "Download dependencies from approved sources at the exact versions your code names into the packaging copy, with hashes and licenses." },
    { name: "dry-run", type: "boolean", description: "Build, check and package without uploading. With --no-build, check and package only. Like a deploy, it writes opengame.json first when the folder has none." },
    { name: "no-build", type: "boolean", description: "Skip the build command in opengame.json and package build.output as it is, when the export is already built and its command cannot run here, such as a Godot or Emscripten toolchain on another machine. A command that changes the export, such as one that adds the SDK, is skipped too." },
    noInstall("deploy"),
    { name: "idempotency-key", type: "string", description: "Retry key. Reuse it to resume one deploy; a new one starts another." },
    { name: "metadata", type: "string", values: ["preserve", "local"], default: "preserve", description: "preserve keeps newer website edits to the title, description and other product fields. local replaces them with opengame.json." },
    { name: "wait", type: "boolean", description: `Stay until the checks finish, up to ${LIMITS.platform.operations.watchTimeoutMs / 1000} seconds, and exit with their outcome. For CI that needs the result as an exit code.` },
    { name: "no-wait", type: "boolean", description: "Return once the upload is in. This is the default; the flag remains so older scripts keep working." },
    { name: "timeout", type: "string", description: `With --wait, stop watching after this many seconds (at most ${LIMITS.platform.operations.watchTimeoutMs / 1000}), exiting 5 with the checks still running. Setting it implies --wait.` },
    { name: "notes", type: "string", description: "What changed in this version, shown on the game's Updates tab once it is live. Markdown works; links aren't allowed, and the notes are checked before anything uploads. A person at a terminal deploying a new version is asked for these; anyone else passes them here or not at all." },
    { name: "notes-file", type: "string", description: "Read --notes from a file, such as CHANGES.md." },
    { name: "update-title", type: "string", description: "A short headline for this version's update, such as \"Rebalanced pacing\", shown above its notes on the Updates tab." },
    { name: "minor", type: "boolean", description: "Release this version as a minor update, numbered after the last published release (1.2, then 1.3): new content, levels, features or balance changes. This is the default: a deploy without --major or --patch is a minor. A game's first published release is 1.0 whatever the kind, and a deploy that is never published gets no number." },
    { name: "patch", type: "boolean", description: "Release this version as a patch (1.2, then 1.2.1): fixes only, with nothing players would notice as new." },
    { name: "major", type: "boolean", description: "Release this version as a major update (1.4, then 2.0): a big new version players should notice, such as a new mode, a rebuilt world or a sequel-sized change. A person at a terminal deploying a new version is asked which kind it is; anyone else passes a flag or gets a minor." },
    { name: "publish", type: "boolean", description: "Wait for the checks and review, then publish the release the moment review passes, first publish included, and print the address to share. Implies --wait. The details are the ones opengame publish would send without flags; the jam's track and models come from the flags below." },
    { name: "preview", type: "boolean", description: "Upload a private preview only you can play, to try the build on another device or check it online. It is checked like any deploy, never goes to review or goes live by itself, and does not count as one of your deploys a day. Send it to review later from its deployment page, or with opengame submit --release <id>. For a jam or fest deadline, it counts from when you send it. Uploading one before a fest opens still makes the game too old to enter it. Not with --publish." },
    ...publishFlags("With --publish: ").filter(flag => flag.name !== "unlisted"),
    { name: "unlisted", type: "boolean", description: "Make the game unlisted before anything can publish it: anybody with the link can play it once it is live and its plays count as usual, but it is on no gallery, profile, feed or jam list, and not in search, and followers are not told. Works with or without --publish, and is kept for the game's next publish (opengame listing). Without it, the game keeps its own choice, which is public unless you changed it. Not with the jam's flags, and refused for a game entered in a jam: a jam lists only public games." },
    stdin, json],
    examples: ["opengame deploy .", "opengame deploy . --notes \"Faster waves and a calmer screen shake\"", "opengame deploy . --notes-file CHANGES.md", "opengame deploy . --patch --notes \"Fixed the save button\"", "opengame deploy . --major --update-title \"Season two\"", "opengame deploy . --dry-run", "opengame deploy . --no-build", "opengame deploy . --wait --json", "opengame deploy . --publish --json", "opengame deploy . --publish --jam <key> --theme-ok --json"] },
  publish: { args: "[dir]", description: "Publish the linked game's release that passed review, as Confirm and publish does on its deploy's page, then follow it until it is live and print the address to share. Each detail left out is what that page would have sent: the game's words and genre, and review's choice for anything the deploy left to Auto. An update of a game that is already live publishes with no command once it passes review, so this is for a first publish, or a release that waits for a detail only you can give. Needs a token with submit; opengame login has it.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "release", type: "string", description: "The release to publish, as releaseId from opengame status --json. Refused when it is not the game's newest review." },
    { name: "wait", type: "boolean", description: `When review is still running, wait for it (up to ${LIMITS.platform.review.decisionDeadlineSeconds * 2 / 60} minutes) and publish the moment it passes.` },
    { name: "title", type: "string", description: "The title, when the deploy guessed it and review offers a better one. To change a game's title, use opengame details." },
    { name: "tagline", type: "string", description: "The tagline, when the game has none yet." },
    { name: "description", type: "string", description: `The description, ${LIMITS.text.gameDescription.productMin} to ${LIMITS.text.gameDescription.max} characters, when the game still has the placeholder. Without it, review's when it wrote one.` },
    { name: "keep-words", type: "boolean", description: "Keep your title, tagline and description as you wrote them, not the tidied copy review offers on a first publish." },
    { name: "genre", type: "string", description: "A genre slug. Without it, the genre the game was deployed with, or review's choice when the deploy left it to Auto." },
    { name: "subgenre", type: "string", description: "A subgenre slug under that genre, or none." },
    { name: "controller", type: "string", values: ["yes", "no"], description: "Whether the game supports a gamepad." },
    ...playersFlags("Without it, what opengame.json said, or review's reading when it left players to Auto. "),
    { name: "related", type: "string", description: `Your other games to show on this game's page under Related games, separated by commas, each by its slug, public id or address, as in --related og-snipes,og-shotguns. Up to ${LIMITS.catalogue.relatedGamesMax}. Without it, the related list in opengame.json when this folder's game is published; without that, the game's links stay as they are.` },
    ...publishFlags(""), stdin, json],
    examples: ["opengame publish", "opengame publish --wait --json", "opengame publish --jam <key> --theme-ok --json", "opengame publish --description \"Race the rain to the river before the rising water closes every road home.\" --genre racing-sports --json",
      "opengame publish --track rpg --models claude,fal --sponsor fal --sponsor-email fal=you@example.com --json"] },
  status: { args: "[dir]", description: "Show the most recent deploy for this folder, with its findings. Finishes saving its declared achievements if the deploy could not. Removing an achievement from opengame.json does not switch it off. To retire one, run opengame achievements retire <id> and take it out of opengame.json too, since a deploy that still declares it turns it back on. Unlocks are never deleted.", flags: [
    { name: "watch", type: "boolean", description: "Follow the deploy until it is ready, refused, or the watch window closes." },
    { name: "timeout", type: "string", description: `Stop watching after this many seconds (at most ${LIMITS.platform.operations.watchTimeoutMs / 1000}), exiting 5 with the checks still running.` }, stdin, json],
    examples: ["opengame status . --watch"] },
  login: { description: "Sign in through your browser.", flags: [
    noBrowser, { name: "device-name", type: "string", description: "Name shown on the approval page and in settings. Defaults to this machine's hostname and today's date." },
    { name: "no-wait", type: "boolean", description: "Print the URL and code, then exit 3 with next: opengame login --continue. The default in agent mode." },
    { name: "wait", type: "boolean", description: "Wait for the browser approval even in agent mode, where login and --continue otherwise return without it." },
    { name: "continue", type: "boolean", description: `Finish a login started with --no-wait. In agent mode it waits up to ${LIMITS.platform.device.continueWaitSeconds} seconds, then exits 3 if access is not allowed yet; run it again.` },
    { name: "force", type: "boolean", description: "Replace a saved login that still works." }, json],
    examples: ["opengame login", "opengame login --no-wait --json", "opengame login --continue --json"] },
  logout: { description: "Revoke this device's token and remove it locally.", flags: [
    { name: "revoke", type: "boolean", description: "Also revoke a token supplied by OPENGAME_TOKEN, everywhere it is used." }, stdin, json] },
  limits: { description: "Show bundle limits and your remaining account allowance.", flags: [stdin, json] },
  whoami: { description: "Show the account and permissions for this token.", flags: [stdin, json] },
  games: { description: "List your games and their latest deploy.", flags: [{ name: "cursor", type: "string", description: "nextCursor from the previous page." }, stdin, json] },
  deployments: { args: "[dir]", description: "List the linked game's deploys, newest first: status, when, size, who started each one, why any stopped, and each one's page or preview.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of the linked folder's." }, stdin, json],
    examples: ["opengame deployments", "opengame deployments --game <id> --json"] },
  releases: { args: "[dir]", description: "List the linked game's releases, newest first, as the Releases tab on its page does: which one is live, which were live before, which are drafts and which were cleaned up, and which can be made live again.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of the linked folder's." }, stdin, json],
    examples: ["opengame releases", "opengame releases --game <id> --json"] },
  rollback: { args: "<release>", description: "Make a release that was live before live again, as Make live again does on the game's page. The game must be live, and the release must still have its files. Players get it from their next load. Run again on the live release to rewrite its address after a failed one. Needs a token with read or deploy, and submit; opengame login has all three.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "yes", type: "boolean", description: "Make it live without the question a person is asked. Required for agents and scripts, since this changes what every player gets." }, stdin, json],
    examples: ["opengame rollback 5f2c9a1e", "opengame rollback 5f2c9a1e --game <id> --yes --json"] },
  listing: { args: "[public|unlisted]", description: "Print who can find the linked game, or change it, as Visibility on its Details tab does. public: on the gallery, your profile and jam lists, and in search. unlisted: anybody with the link can play it, and its plays and visits count as usual, but it is on none of those lists. A game is private until it is published, and opengame unpublish makes a live one private; the choice is kept for when it is live. Refused for a game entered in a jam. Printing needs a token with read or deploy, and changing needs submit; opengame login has them.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." }, stdin, json],
    examples: ["opengame listing", "opengame listing unlisted", "opengame listing public --game <id> --json"] },
  unpublish: { args: "[dir]", description: "Take the linked game off the gallery and stop serving it, as Unpublish does on Your games. Your build, uploads and review record are kept, and opengame restore puts it back. Needs a token with read or deploy, and submit; opengame login has all three.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of the linked folder's." },
    { name: "yes", type: "boolean", description: "Unpublish without the question a person is asked. Required for agents and scripts, since players lose the game." }, stdin, json],
    examples: ["opengame unpublish", "opengame unpublish --game <id> --yes --json"] },
  restore: { args: "[dir]", description: "Put a game you unpublished back on the gallery, serving the version it was on, as Put it back does on Your games. Refused for a game we took down, one with an open report or a hold, and one under a copyright notice. Needs a token with read or deploy, and submit; opengame login has all three.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of the linked folder's." },
    { name: "yes", type: "boolean", description: "Put it back without the question a person is asked. Required for agents and scripts, since players get the game again." }, stdin, json],
    examples: ["opengame restore", "opengame restore --game <id> --yes --json"] },
  delete: { args: "[dir]", description: "Delete the linked game in one step, as its page does: it is unpublished and its jam entry withdrawn, freeing the slot. It can't be undone. You type its title to confirm. Refused under a legal hold or in a jam being scored. Only the opengame login token can do this, not a token made in settings.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of the linked folder's." },
    { name: "title", type: "string", description: "The game's title, typed out, which the server checks against the game. Required with --yes." },
    { name: "yes", type: "boolean", description: "Delete without the prompt a person types the title into. Agents and scripts pass it with --title." }, stdin, json],
    examples: ["opengame delete", "opengame delete --game <id> --title \"Tide runner\" --yes --json"] },
  details: { args: "[dir]", description: "Print the linked game's title, tagline, description, genre, the models it says it was made with and its banner style, as the website shows them, or change any of them, as the Details tab on its page does. A field you leave out stays as it is. On a published game players see the change at once. Printing needs a token with read or deploy, and saving needs submit too; opengame login has all three.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of the linked folder's." },
    { name: "title", type: "string", description: "The new title." }, { name: "tagline", type: "string", description: "The new tagline, the line under the title on a card." },
    { name: "description", type: "string", description: "The new description, the copy on the game's page." },
    { name: "clear-tagline", type: "boolean", description: "Remove the tagline, as emptying its box on the Details tab does." },
    { name: "models", type: "string", description: "The models and tools you made the game with, separated by commas, as in gemini,claude-code. Replaces the list under Made with on the game's page. opengame details prints the keys it takes." },
    { name: "clear-models", type: "boolean", description: "Empty the Made with list. Not for a jam entry, which needs at least one." },
    { name: "genre", type: "string", description: "A genre slug, to move a published game to another genre with no update. opengame details prints them. Refused while the game is in a jam or fest that does not take that genre." },
    { name: "subgenre", type: "string", description: "A subgenre slug under that genre, or none. Left out, the game keeps its subgenre when it fits the new genre." },
    bannerStyleFlag("How the game's banner is drawn. On a published game the banner is redrawn in the new style in a few minutes, and the current one stays until then. "), stdin, json],
    examples: ["opengame details", "opengame details --title \"Tide runner\" --tagline \"Race the rain to the river.\" --json", "opengame details --models gemini,claude-code --json", "opengame details --genre rpg --subgenre jrpg --json", "opengame details --banner-style classic --json"] },
  related: { args: "[add|remove|set|clear] [game...]", description: `The linked game's related games, each shown on the other's page: list them, or add, remove, set or clear them, up to ${LIMITS.catalogue.relatedGamesMax}, by slug, public id or address. --sync applies related from opengame.json. Changing them needs submit.`, flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "sync", type: "boolean", description: "Make the website's related games match the related list in opengame.json. With no list in the file, nothing changes." },
    { name: "yes", type: "boolean", description: "Clear a live game's related games without the question a person is asked. Required for agents and scripts." }, stdin, json],
    examples: ["opengame related", "opengame related add og-snipes --json", "opengame related remove og-snipes", "opengame related set og-snipes og-shotguns --json", "opengame related --sync --json", "opengame related clear --yes --json"] },
  collaborators: { args: "[list|add|role|remove|leave] [@handle] [role]", description: "The people the linked game is made with, each credited on its page: list them, invite somebody by handle, change what they may do, take them off, or leave a game you are on. read-only sees its analytics and links; editor also edits the tagline, the description and updates; admin also ships new versions and edits the rest of its page. Nobody is on it until they accept. Changing them needs submit.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "role", type: "string", description: "With add, what the person may do: read-only, editor or admin. Defaults to read-only." },
    { name: "yes", type: "boolean", description: "With leave, leave without the question a person is asked. Required for agents and scripts, since only somebody still on the game can invite you back." }, stdin, json],
    examples: ["opengame collaborators", "opengame collaborators add @fate --role admin", "opengame collaborators role @fate editor --json", "opengame collaborators remove @fate --game <id> --json", "opengame collaborators leave --game <id> --yes"] },
  invitations: { args: "[accept|decline] [game]", description: "The games you have been invited to work on, and your answer. Until you accept, you are not credited on a game and have no access to it. Answering needs a token with submit that is not pinned to a game; opengame login has it.", flags: [stdin, json],
    examples: ["opengame invitations", "opengame invitations accept <game>", "opengame invitations decline <game> --json"] },
  handle: { args: "<name>", description: "Rename your handle, as Settings does. Your old handle becomes free for anyone to claim, your games keep their /g links, and your profile address changes. Renames are limited per day. Only the opengame login token can do this, not a token made in settings.", flags: [
    { name: "yes", type: "boolean", description: "Rename without the question a person is asked. Required for agents and scripts." }, stdin, json],
    examples: ["opengame handle stormcaller", "opengame handle stormcaller --yes --json"] },
  jam: { args: "<enter|withdraw|reenter|sponsors|track> [genre]", description: "enter --jam <key> puts the linked live game in that jam or fest, or changes its category; withdraw --jam <key> takes it out, and it stays live. Without --jam, withdraw and reenter are for its Game Jam #1 entry; unpublish a live one first. sponsors sets the standing entry's sponsor tracks. track <genre> moves the standing entry to another genre track, and the game to that genre, until the jam closes. Needs a token with submit; opengame login has it.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "jam", type: "string", description: "With enter, withdraw or reenter: the jam or fest, by the key opengame jams lists. enter needs it." },
    ...entryFlags(""),
    { name: "yes", type: "boolean", description: "Withdraw without the question a person is asked, or with sponsors, leave the tracks --sponsor leaves out. Required for agents and scripts." },
    { name: "sponsor", type: "string", description: "With sponsors: every sponsor track the entry should be in, separated by commas, or none. Each needs a model from its sponsor in the game's models (opengame details --models). A track the entry is in and you leave out is left only with --yes." },
    { name: "sponsor-email", type: "string", description: "With sponsors: the email of the account you used at each sponsor, as sponsor=email, separated by commas. Needed for a track the entry is not in yet." },
    { name: "sponsor-post", type: "string", description: "With sponsors: a link to your post on X about the game, for a track that asks for one, such as Meshy's, as sponsor=link, separated by commas." },
    { name: "subgenre", type: "string", description: "With track: a subgenre slug under the new genre, or none. Left out, the game keeps its subgenre when it fits the new genre." }, stdin, json],
    examples: ["opengame jam enter --jam <key> --theme-ok --category <key> --subcategory <key> --json", "opengame jam withdraw --jam <key> --yes --json", "opengame jam withdraw", "opengame jam reenter --game <id> --json", "opengame jam withdraw --yes --json",
      "opengame jam sponsors --sponsor meshy --sponsor-email meshy=you@example.com --sponsor-post meshy=https://x.com/you/status/123 --json",
      "opengame jam track rpg", "opengame jam track rpg --subgenre action-rpg --json"] },
  /* Game page media (2 Dec 2026): the creator's own banner, share image and gallery, through
     the routes the Page tab uses. media.ts, banner.ts and share-image.ts. */
  media: { args: "<spec|check|add|add-recording|list|order|edit|rm|sync> [args]", description: `The linked game's page: its gallery of up to ${GALLERY.video.max} videos and ${GALLERY.image.max} images, each checked automatically before players see it. spec prints the rules. check measures files on this machine, as the server will, without uploading them. add uploads one image or video and, with --wait, follows the check: exit 0 when it is live, 3 when it is refused (with the code, the message and the fix), ${EXIT.stillChecking} when the check has not finished as the wait times out. add-recording features a recording you made of the game, and lists them when you name none. list, order, edit and rm change what is there. sync applies the page block in opengame.json, matching files by SHA-256 so each file is uploaded only once. Needs a token with media or deploy; opengame login has both.`, flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "title", type: "string", description: "With add, add-recording or edit: the item's title. opengame media spec gives the longest it can be." },
    { name: "description", type: "string", description: "With add, add-recording or edit: what players read under it in the lightbox. opengame media spec gives the longest it can be." },
    { name: "trailer", type: "boolean", description: "With add or edit: label a video a trailer. Trailers count as videos." },
    { name: "main-trailer", type: "boolean", description: "With add or edit: make a video the game's one showcase video, first after the banner. The previous one stays a trailer." },
    { name: "wait", type: "boolean", description: `With add, add-recording or sync: wait for the check's result, up to ${LIMITS.platform.operations.watchTimeoutMs / 1000} seconds, printing each stage. Exit 0 live, 3 refused, ${EXIT.stillChecking} still checking.` },
    { name: "timeout", type: "string", description: `With --wait, stop waiting after this many seconds (at most ${LIMITS.platform.operations.watchTimeoutMs / 1000}) and exit ${EXIT.stillChecking}. Setting it implies --wait. The check continues either way.` },
    { name: "hover", type: "string", description: `With edit: the ${GALLERY.hover.secondsMin} to ${GALLERY.hover.secondsMax} seconds of a video that play as the hover preview, with the video's sound, as start-end in seconds (12.5-17) or minutes (0:21-0:26), or auto for our pick.` },
    { name: "poster", type: "string", description: "With edit: the time in seconds of the frame a video shows before it plays." },
    { name: "cards", type: "boolean", description: "With edit: make this video's hover preview the one the game's cards play." },
    { name: "clear-title", type: "boolean", description: "With edit: remove the title." },
    { name: "clear-description", type: "boolean", description: "With edit: remove the description." },
    { name: "clear-trailer", type: "boolean", description: "With edit: stop labelling a video a trailer." },
    { name: "as", type: "string", values: ["banner", "share-image", "image", "video"], description: "With check: which spec the files must meet. Without it, a video must meet the gallery video spec and anything else the gallery image spec." },
    { name: "yes", type: "boolean", description: "With rm: remove without the question a person is asked. Required for agents and scripts, since players lose the item." },
    stdin, json],
    examples: ["opengame media spec", "opengame media check trailer.mp4 shots/*.png", 'opengame media add trailer.mp4 --title "Launch trailer" --trailer --wait', "opengame media add-recording 3f9c2a71 --title \"Boss rush\" --wait",
      "opengame media list --json", "opengame media order 7f3c2a91 1a2b3c4d", "opengame media edit 7f3c2a91 --hover 12.5-17", "opengame media rm 7f3c2a91 --yes", "opengame media sync --wait --json"] },
  banner: { args: "<set <file>|style <directed|classic|own>>", description: "The linked game's banner. set uploads key art you made, checked automatically; your house banner remains until yours passes, and then the banner style is Your own. style chooses which banner the page shows: directed or classic, made by OpenGame, or own once yours is live. Needs a token with media or deploy; opengame login has both.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "wait", type: "boolean", description: `With set: wait for the check's result, up to ${LIMITS.platform.operations.watchTimeoutMs / 1000} seconds. Exit 0 live, 3 refused, ${EXIT.stillChecking} still checking.` },
    { name: "timeout", type: "string", description: `With --wait, stop waiting after this many seconds (at most ${LIMITS.platform.operations.watchTimeoutMs / 1000}) and exit ${EXIT.stillChecking}. Setting it implies --wait.` },
    stdin, json],
    examples: ["opengame banner set key-art.png --wait", "opengame banner style classic", "opengame banner set key-art.png --wait --json"] },
  "share-image": { args: "<set <file>|reset>", description: `The picture links to the linked game unfurl to in X, Discord and iMessage: ${GALLERY.shareImage.width}×${GALLERY.shareImage.height} only, checked automatically. Without one, the card is built from the banner. set uploads one; reset returns to the built card. Needs a token with media or deploy; opengame login has both.`, flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "wait", type: "boolean", description: `With set: wait for the check's result, up to ${LIMITS.platform.operations.watchTimeoutMs / 1000} seconds. Exit 0 live, 3 refused, ${EXIT.stillChecking} still checking.` },
    { name: "timeout", type: "string", description: `With --wait, stop waiting after this many seconds (at most ${LIMITS.platform.operations.watchTimeoutMs / 1000}) and exit ${EXIT.stillChecking}. Setting it implies --wait.` },
    stdin, json],
    examples: ["opengame share-image set card.png --wait", "opengame share-image reset"] },
  updates: { args: "<list|show|edit|post|delete> [args]", description: "The linked game's Updates tab: list, show, edit, post or delete entries, by release (1.2) or id.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game. list also takes it as an argument. Listing needs a token with read, and changing needs submit or media; opengame login has them." },
    { name: "title", type: "string", description: `With edit or post: a short title for the entry, up to ${LIMITS.gameUpdates.titleMax} characters.` },
    { name: "clear-title", type: "boolean", description: "With edit: remove the title." },
    { name: "notes", type: "string", description: `With edit or post: the notes, up to ${LIMITS.gameUpdates.bodyMax} characters of Markdown. Links aren't allowed. With edit they replace the current notes.` },
    { name: "notes-file", type: "string", description: "With edit or post: read --notes from a file, such as CHANGES.md." },
    { name: "notify", type: "boolean", description: "With edit or post: tell your followers and friends, when the update is new and has enough to read. At most once a day for a game." },
    { name: "yes", type: "boolean", description: "With delete: skip the confirmation. Required for agents and scripts." },
    { name: "revision", type: "string", description: "With edit or delete: the revision show printed. edit and delete refuse an entry changed since that read, or since the last list or show on this machine, print the newer text and save nothing; run again to go ahead on it." },
    { name: "force", type: "boolean", description: "With edit or delete: replace the entry as it is now, even if it changed after you read it. edit changes only the title or notes you pass; delete removes a post or clears a version's words." },
    stdin, json],
    examples: ["opengame updates list", "opengame updates list <game> --json", "opengame updates show 1.2", "opengame updates edit 1.2 --notes-file CHANGES.md",
      'opengame updates post --title "Boss rush next week" --notes "Thanks for playing."', "opengame updates delete 3f6c2a1e --yes --json"] },
  achievements: { args: "[retire <id>]", description: "List the linked game's achievements, active and retired, or retire one. Players keep what they unlocked, and the game can no longer award a retired one. Retiring needs a token with deploy and submit; opengame login has them.", flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "yes", type: "boolean", description: "Retire without the question a person is asked. Required for agents and scripts." }, stdin, json],
    examples: ["opengame achievements", "opengame achievements retire first-lap --yes --json"] },
  stats: { args: "[game|dir]", description: "Read analytics for a game you own, or this folder's linked game, for one complete ISO week, Monday to Sunday in UTC, without your own plays. Average playtime is total playtime divided by distinct players in the week.", flags: [
    { name: "game", type: "string", description: "Game ID or public ID from opengame games. Defaults to the linked game." },
    { name: "window", type: "string", values: [...ANALYTICS_WINDOW_KINDS], default: "week", description: `Always week. A week is readable ${LIMITS.analytics.windowSettleHours} hours after it ends on Sunday at midnight UTC. Any other window is refused.` },
    { name: "period", type: "string", description: "Which ISO week, such as 2026-W43. Defaults to the newest complete week." },
    { name: "funnel", type: "string", description: `Ordered custom event names separated by commas, from 2 to ${LIMITS.analytics.funnelStepsMax} steps.` },
    { name: "csv", type: "string", description: "Write the week's figures to this file as the CSV the Stats tab downloads, instead of printing them. An existing file is never written over." },
    stdin, json], examples: ["opengame stats", "opengame stats --csv week.csv", "opengame stats <game-id> --json", "opengame stats --game <id> --window week --period 2026-W42 --json", "opengame stats --period 2026-W40 --json"] },
  saves: { args: "[players|show|open|restore|restore-all|export] [args]", description: `What the linked game has stored for its players. With no action, print whether cloud saves are on, the totals, the stats and the versions you can go back to before. players lists who has saves, show <player> lists one player's, open <player> <slot> shows one, restore <player> <slot> brings back an earlier one, restore-all returns everybody to before a version, and export writes them all to a file. A player is a handle or the player ID your game shows. open, restore and restore-all need --reason, which OpenGame keeps with your name and the date. Reading needs a token with read; the rest but players and show also need submit. opengame login has both.`, flags: [
    { name: "game", type: "string", description: "A game ID or public ID from opengame games, instead of this folder's linked game." },
    { name: "cursor", type: "string", description: "With players: the nextCursor of the page before." },
    { name: "rev", type: "string", description: "With open or restore: the save's number, as show prints it. open reads the newest without it, and restore needs it." },
    { name: "reason", type: "string", description: `With open, restore or restore-all: why, in ${SAVE_REASON_CHARS.min} to ${SAVE_REASON_CHARS.max} characters, such as "They wrote in about a lost world".` },
    { name: "out", type: "string", description: "With open or export: the file to write. An existing file is never written over. open prints a JSON save without it." },
    { name: "before", type: "string", description: "With restore-all: the version, such as 1.4. Each player gets the last save they had before it." },
    { name: "players", type: "string", description: "With restore-all: the number of players you agreed to. OpenGame refuses if it has changed much since." },
    { name: "job", type: "string", description: "With restore-all: print how far a restore you started has got." },
    { name: "yes", type: "boolean", description: "With restore or restore-all: skip the question a person is asked. restore-all requires it from agents and scripts." },
    stdin, json], examples: ["opengame saves", "opengame saves players --json", "opengame saves show @river", 'opengame saves open @river main --reason "They wrote in about a lost world" --out river.json',
      'opengame saves restore @river main --rev 12 --reason "The boss fight ate their save"', 'opengame saves restore-all --before 1.4 --reason "1.4 wrote broken saves"', "opengame saves export --out saves.jsonl"] },
  link: { args: "[dir]", description: "Connect this folder to an existing game.", flags: [
    { name: "game", type: "string", description: "Game id or public id from opengame games." },
    { name: "replace", type: "boolean", description: "Replace an existing link." }, stdin, json] },
  open: { args: "[dir]", description: "Open the linked game's private page in your browser.", flags: [
    { name: "game", type: "string", description: "Game id or public id." }, noBrowser, stdin, json] },
  pull: { args: "[dir]", description: "Bring website metadata into this folder.", flags: [stdin, json] },
  token: { args: "create|list|revoke", description: "Create, list or revoke tokens in your browser.", flags: [
    { name: "name", type: "string", description: "Token name, for create." }, { name: "scopes", type: "string", values: ["read", "deploy", "submit"], default: "deploy", description: "Comma-separated scopes, for create. A token never has more than the session that makes it." },
    { name: "game", type: "string", description: "Pin the token to one game, for create." }, { name: "id", type: "string", description: "The 16-character public token id, for revoke. Never the token itself." },
    noBrowser, json], examples: ['opengame token create --name "Build runner" --scopes read,deploy', "opengame token list"] },
  upgrade: { description: "Install the current CLI, or print the line that does.", flags: [
    { name: "dry-run", type: "boolean", description: "Print the install command without running it." },
    { name: "allow-downgrade", type: "boolean", description: "Install the server's version even when it is older than this one." }, json] },
  version: { description: "Print the CLI version.", flags: [json] },
  submit: { args: "[dir]", description: "Send one release to review that was not sent by itself. A deploy goes to review by itself once it is ready, and the jam is entered on its deploy's page, so this is only for a build that was not sent: a QA game (--qa), a build deployed before reviews started by themselves, or one whose deploy token could not replace a jam entry. A release already in review keeps its submission, and jam answers given here are not used. A person who names no jam answer is given the deploy's page, and nothing is sent.", flags: [
    { name: "release", type: "string", description: "The release id to submit: releaseId from opengame status --json once the deploy is ready, or from opengame deployments --json. Agents must name it." },
    /* The window in /rules' own words ("Between entries opening and entries closing, deploy
       your game"), which is the rule the server holds this flag to: when the deploy BEGAN,
       not when the submit is run (cli.test.ts keeps the two sentences together). */
    { name: "jam", type: "string", description: "The jam slug to enter, from opengame jams. A jam takes a release whose deploy began between entries opening and entries closing. A release already in review is entered on the deploy's page, not here. A build deployed before entries opened cannot enter, so deploy again once they do." },
    { name: "no-jam", type: "boolean", description: "Submit without a jam. Refused while submissions go to a jam, which opengame jams shows; a mod or a decomp publishes outside the jam from its deploy's page." },
    { name: "qa", type: "boolean", description: "Send to review for the QA destination: no jam, and published unlisted once a reviewer approves it. The account needs a QA grant from an OpenGame owner. Takes no jam flags." },
    { name: "track", type: "string", description: "The jam track. opengame jams <slug> lists them." },
    { name: "models", type: "string", description: "Comma-separated models the game was made with, from the jam's form." },
    { name: "sponsor", type: "string", description: "Comma-separated sponsor tracks to enter." },
    { name: "evidence-<sponsor>", type: "string", description: "What that sponsor's model did in the game, one flag per sponsor, for example --evidence-fal." },
    { name: "sponsor-post", type: "string", description: "A link to your post on X about the game, for a sponsor track that asks for one, such as Meshy's, as sponsor=link, separated by commas." },
    { name: "yes", type: "boolean", description: "Skip the confirmation a person is asked for." },
    { name: "idempotency-key", type: "string", description: "Retry key. Reuse it to check on one submission; a new one starts another." },
    { name: "no-wait", type: "boolean", description: "Return once sent, without waiting for you to confirm the details in the browser." },
    noBrowser, stdin, json],
    examples: ["opengame submit", "opengame submit --release <id> --no-jam --json", "opengame submit --release <id> --qa --json",
      "opengame submit --release <id> --jam <slug> --track rpg --models claude,fal --sponsor fal --evidence-fal \"All prop textures\""] },
  jams: { args: "[key]", description: "List jams and fests, open ones first. With a key, show one: its theme, genres, categories and how to enter.", flags: [stdin, json],
    examples: ["opengame jams", "opengame jams <key> --json"] },
  /* The Game UI Database (15 Dec 2026): a public host of its own, gui.opengame.io, which asks
     for no key and no sign-in. gui.ts reads it, and only `library`, a person's own saves, goes
     to opengame.io, signed in. */
  gui: {
    args: "<search|sets|set|types|videos|get|library> [args]", description: "Search and download the OpenGame Game UI Database: game interface screens in complete sets (title screens, HUDs, menus, inventories, maps, settings), each 1920×1080, every set with a six-second gameplay clip, free to use except reselling the files themselves. search finds screens, sets finds sets, set lists one set, videos lists clips, types lists filter values, get saves screens (.webp) and clips (.mp4) without writing over a file, and library lists what you saved on opengame.io/gui after opengame login, the one action that signs in.", flags: [
    { name: "type", type: "string", description: "With search, sets or videos: the kind of screen, such as inventory, hud or title. Several values separated by commas match any of them, here and in the filters below. The types action lists every value each filter takes." },
    { name: "category", type: "string", description: "With search, sets or videos: a whole category of screen types, one of start, play, setup, gear, growth, world, outcome or system." },
    { name: "style", type: "string", description: "With search, sets or videos: the art style, such as pixel-art or retro-3d." },
    { name: "genre", type: "string", description: "With search, sets or videos: the genre, such as rpg or platformer." },
    { name: "platform", type: "string", description: "With search, sets or videos: the platform of the game a set is inspired by, such as Nintendo or PC." },
    { name: "era", type: "string", description: "With search, sets or videos: the decade of the game a set is inspired by, such as 1990s." },
    { name: "view", type: "string", description: "With search, sets or videos: the camera, such as \"Top down\" or \"First person\"." },
    { name: "limit", type: "string", description: "With search, sets or videos: how many to list, up to 100. Defaults to 24." },
    { name: "offset", type: "string", description: "With search, sets or videos: skip this many, to see the next page. Each list ends with the command for its next page." },
    { name: "has-video", type: "boolean", description: "With search or sets: only sets that have a gameplay clip. Either list marks such a set with the word video." },
    { name: "out", type: "string", description: "With get: the folder to save into, made when it is missing. Defaults to a folder named after the set, inside the folder you are in." },
    { name: "size", type: "string", values: ["1920", "960", "480"], default: "1920", description: "With get: the width of the pictures in pixels. 1920 is the whole 1920×1080 screen. It sizes the clip too: 1080p with sound, the 720p file for 960, and a small silent preview for 480." },
    { name: "video", type: "boolean", description: "With get: also save the set's gameplay clip, six seconds of AI generated footage in the set's style, as <set>-gameplay.mp4. A set with no clip still saves its pictures and says so." },
    { name: "video-only", type: "boolean", description: "With get: save the set's gameplay clip and none of its pictures." },
    json],
    examples: ["opengame gui search inventory --style pixel-art --limit 5", "opengame gui sets zelda", "opengame gui set mossmarket-seasons", "opengame gui types",
      "opengame gui get mossmarket-seasons", "opengame gui get mossmarket-seasons title-screen --out ui-reference --size 960", "opengame gui search pause menu --type pause --json",
      "opengame gui videos racing --limit 5", "opengame gui search --category gear --limit 100 --offset 100", "opengame gui sets --has-video --style pixel-art", "opengame gui get harbor-dash --video", "opengame gui get harbor-dash --video-only --size 960", "opengame gui library"] },
  characters: {
    args: "<search|show|get|animations|types|library> [args]", description: "Search and download the OpenGame Game Character Database: OpenGame's own original 3D characters, rigged GLB models free to use in your own games, not to redistribute. show prints one, get saves its model and pictures without writing over a file, animations lists the moves that play on any of them, and types lists filter values. library lists what you saved on opengame.io/gcd after opengame login, the one action that signs in.", flags: [
      { name: "style", type: "string", description: "With search: an art style, such as anime or photoreal. opengame characters types lists them. Separate several with commas." },
      { name: "genre", type: "string", description: "With search: a genre, such as fantasy-rpg." },
      { name: "role", type: "string", description: "With search: a role, such as hero or villain-boss." },
      { name: "body", type: "string", description: "With search: a body type, such as heavy or mech." },
      { name: "istra", type: "boolean", description: "With search: only the Istra cast, OpenGame's flagship hero in every version." },
      { name: "sort", type: "string", values: ["best", "az", "detail", "shuffle"], description: "With search: the order. Defaults to best." },
      { name: "group", type: "string", description: "With animations: a group, such as locomotion or dance." },
      { name: "limit", type: "string", description: "With search and animations: how many to list. Defaults to 24 characters or 50 animations." },
      { name: "offset", type: "string", description: "With search and animations: skip this many, for the next page." },
      { name: "out", type: "string", description: "With get: the folder to save into. Defaults to one named after the character." },
      { name: "model-only", type: "boolean", description: "With get: save the model without its pictures." },
      { name: "animated", type: "boolean", description: "With get: save the model with every animation inside it, in one GLB, instead of the model alone." },
      { name: "fbx", type: "boolean", description: "With get: save the model as FBX, in a zip with its pictures, and each --animation as FBX, for Unity and Unreal." },
      { name: "small", type: "boolean", description: "With get: save the small copy for a web page. Its loader needs Draco and WebP, which Unity, Unreal and Godot do not read." },
      { name: "animation", type: "string", description: "With get: save these animations too, by name, separated by commas." },
      json],
    examples: ["opengame characters search knight --style anime --limit 12", "opengame characters show istra-flint-of-observatory", "opengame characters get istra-flint-of-observatory --out ./characters", "opengame characters get istra-flint-of-observatory --animated --model-only", "opengame characters get istra-flint-of-observatory --fbx --animation standard_run,breathing_idle",
      "opengame characters get istra-flint-of-observatory --model-only --animation standard_run,combo_punch", "opengame characters animations run", "opengame characters types", "opengame characters library"] },
  setup: { description: "Install the OpenGame skills for your coding agents and keep them updated with the CLI. Other commands also do it on first run and after an update.", flags: [
    { name: "agent", type: "string", values: ["claude", "codex", "cursor", "opencode"], description: "Comma-separated agents to install for. Detected when omitted." },
    { name: "no-skills", type: "boolean", description: "Stop installing and updating the skills, removing nothing. opengame setup turns it back on." }, json],
    examples: ["opengame setup", "opengame setup --agent codex,cursor", "opengame setup --no-skills"] },
  skills: { args: "add|list [dir]", description: "Install the OpenGame skills into one project, to commit them with it.", flags: [
    { name: "agent", type: "string", values: ["claude", "codex", "cursor", "opencode"], description: "Comma-separated agents to install for. Detected from the project when omitted." },
    { name: "dir", type: "string", description: "The project folder, when it is not given as an argument." },
    { name: "skill", type: "string", description: "Install named skills from the catalog, separated by commas." },
    { name: "all", type: "boolean", description: "Install every skill instead of the starting set, except opengame-all-in-one, which repeats them as one skill." },
    { name: "replace", type: "boolean", description: "Overwrite skills you have edited. Your edits are lost." },
    { name: "keep-edited", type: "boolean", description: "Leave skills you have edited as they are and install the rest." }, json],
    examples: ["opengame skills add .", "opengame skills add . --agent codex,cursor", "opengame skills add . --keep-edited", "opengame skills list --json"] },
};
const GLOBAL = ["jsonl", "token-stdin", "json", "human", "no-browser", "help", "version"];
const EVIDENCE = /^evidence-[a-z0-9][a-z0-9_-]{0,38}$/;

// name, code and description, the shape scripts/docs-gen.mjs (pf/docs) reads.
const EXIT_CODES = [
  { name: "ok", code: EXIT.ok, description: "Done. With done:false in the result, the deploy is still running on our side: open data.url to watch it, or follow it with opengame status --watch." },
  { name: "check", code: EXIT.check, description: "The game needs a change. Read the finding events, or the error's finding and message when there are none, fix it, then run the finding's verify command." },
  { name: "input", code: EXIT.input, description: "The command needs input: a flag, a choice or a different command. The message names it. With retry never, running the same command again cannot help." },
  { name: "auth", code: EXIT.auth, description: "Sign in, or use a token with the right scope. Run the error's next command when it has one. With retry never, signing in again will not help: the account itself has no access. From opengame media, banner or share-image with --wait, 3 with a code starting review. means the review turned down the file instead: show message and do what fix says." },
  { name: "rateLimited", code: EXIT.rateLimited, description: "An allowance is used. Wait retryAfterSeconds when the error has it, then run the same command." },
  { name: "server", code: EXIT.server, description: "Our side or the network, and the game is fine. Run the error's next command when it has one. With retry after-fix or never, waiting will not help; read the message. Otherwise wait (retryAfterSeconds when given) and run the same command." },
  { name: "upgrade", code: EXIT.upgrade, description: "This CLI is too old. Run opengame upgrade." },
  { name: "notLaunched", code: EXIT.notLaunched, description: "OpenGame refused this caller as not open to creators, so nothing ran. Every signed-in account may use it: sign in (next is opengame login) and run the command again. Nothing about the game is wrong." },
  { name: "stillChecking", code: EXIT.stillChecking, description: "From opengame media, banner or share-image with --wait: the wait timed out before the check finished. The check continues; run opengame media list later to see the result." },
];
/* The commands that answer before launch (launch.ts says why each one). help and version
   are answered before this is reached. A docs commit on 3 Nov 2026 (a9fa6ab49) took this
   and the check below out with no word in its message, and every local command then ran
   for strangers with no "not launched" sentence; launch.test.ts is what caught it.
   `gui` is here because the question is not its to ask: it reads gui.opengame.io, which is
   open to anybody, and sends opengame.io nothing, so it runs the same before launch and
   after, signed in or not, and works when opengame.io itself cannot be reached. Its one
   signed-in action, `gui library`, asks opengame.io, whose answer carries the launch refusal
   itself (`requireLaunched` behind every /api/v1 credential), so it needs no question here. */
const BEFORE_LAUNCH = new Set(["login", "logout", "whoami", "setup", "gui", "characters"]);
/* Commands that work on the creator's own machine and send nothing to OpenGame, so they run
   before launch and say the opening day beside their result (launchNotice). `deploy` and
   every command that asks the server keep the refusal above. */
const LOCAL_BEFORE_LAUNCH = new Set(["init", "check"]);
/* The commands that already build or package a project, and so may bring its skills from
   `opengame skills add` up to date before they run. A command that only reads (status, open,
   releases) leaves the project's files as they are, so a committed skills folder does not
   change under a read (code review, 16 Nov 2026). */
const REFRESHES_PROJECT_SKILLS = new Set(["check", "dev", "deploy"]);
/** Commands that work on a game's folder, which they find from the one they are given (projectFor). */
const PROJECT_COMMANDS = new Set(["check", "dev", "deploy", "vendor", "status", "open", "pull", "submit", "deployments", "releases", "rollback", "unpublish", "restore", "details", "jam", "delete", "achievements", "publish",
  "media", "banner", "share-image", "updates", "related", "collaborators", "listing", "saves"]);
/** Commands whose first argument is what to do and the rest are its arguments (files, ids), so they run in the folder they are started in. */
const SUBCOMMANDED = new Set(["media", "banner", "share-image", "updates", "related", "collaborators", "invitations", "listing", "saves", "gui", "characters"]);
const ENV = [
  { name: "OPENGAME_UPLOAD_RESUME_ROUNDS", description: "How many more times deploy tries a dropped upload, after waits of 5, 15, 30 and 60 s, before it exits with the command that resumes it. Defaults to 4; 0 exits at the first drop." },
  { name: "OPENGAME_API_URL", description: "The OpenGame origin to talk to. Defaults to https://opengame.io. Set it when you were given a different origin." },
  { name: "OPENGAME_GUI_URL", description: "The Game UI Database origin opengame gui reads. Defaults to https://gui.opengame.io. Set it when you were given a different origin." },
  { name: "OPENGAME_CHARACTERS_URL", description: "The Game Character Database origin opengame characters reads. Defaults to https://characters.opengame.io. Set it when you were given a different origin." },
  { name: "OPENGAME_TOKEN", description: "A token from settings, for CI and agents. Never pass a token as a flag." },
  { name: "OPENGAME_CREDENTIAL_STORE", description: "Set to file to store the login in ~/.config/opengame/auth.json instead of the macOS Keychain." },
  { name: "XDG_CONFIG_HOME", description: "Where the login file and a pending login live, as $XDG_CONFIG_HOME/opengame. Defaults to ~/.config." },
  { name: "HTTPS_PROXY", description: "Proxy for API requests, HTTP_PROXY for an http:// API origin. Lower-case spellings and NO_PROXY work; dependency vendoring uses direct DNS-checked HTTPS." },
  { name: "NO_COLOR", description: "Plain output with no color or motion. TERM=dumb does the same." },
  { name: "OPENGAME_REDUCED_MOTION", description: "Set to 1 to keep color but stop motion: the character holds still and changes land at once. The spinner still turns." },
  { name: "COLORTERM", description: "truecolor or 24bit draws the character in full color; anything else uses the 256-color palette." },
  { name: "COLORFGBG", description: "Read to tell a light terminal from a dark one, so the character's outline suits it. Most terminals are taken as dark." },
  { name: "OPENGAME_DEBUG", description: "Set to 1 to print the stack of an unexpected error to stderr." },
  { name: "OPENGAME_UPDATE_NOTICE", description: "0 stops deploy, publish, status, submit and --version asking npm, once a day, whether a newer CLI is out, and saying so: a line on stderr, or a cli_update_available notice in JSON. NO_UPDATE_NOTIFIER does the same." },
  { name: "OPENGAME_SKILLS_AUTO", description: "0 stops this run updating the skills in your agents' folders, as CI does." },
  { name: "CLAUDE_CONFIG_DIR", description: "Claude Code's folder, for opengame setup. Defaults to ~/.claude." },
  { name: "CODEX_HOME", description: "Codex's folder, read to detect it. Defaults to ~/.codex." },
  { name: "NODE_ENV", description: "production makes package installs leave out devDependencies, where build tools such as Vite usually are. Then deploy and --build do not install a project's packages themselves, and the error says why. npm's omit=dev, set as npm_config_omit, counts the same." },
];
/* OPENGAME_TEST_SKIP_LAUNCH_CHECK (launch.ts), and OPENGAME_TEST_STDIN_WAIT_MS (credentials.ts)
   and OPENGAME_TEST_RETRY_PAUSE_MS (http.ts), which can only shorten --token-stdin's wait and
   the pause between upload tries, are read and deliberately not listed here. They
   are for this package's own test suite, and this list is what `help`, `help --json` and the
   generated CLI reference in the docs print, so a row here told every stranger how to turn
   the launch sentence off. agent-shells.test.ts names all three as the unlisted variables. */

/** The command nearest a mistyped one, when it is close enough to be the likely meaning:
 * `tokens` is `token`, `stauts` is `status`. Edit distance, at most two, and only one.
 * A swapped pair of letters counts as one edit, which is how people mistype. Plain
 * Levenshtein charges two for it, so `stauts` was one away from `stats` and two from
 * `status`, and the CLI suggested the wrong command beside a comment promising the right one. */
function nearestCommand(typed: string): string | null {
  const distance = (a: string, b: string) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i === 0 ? j : j === 0 ? i : 0));
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
      }
    }
    return d[a.length]![b.length]!;
  };
  // That still leaves `stauts` one edit from both, a swap from `status` and a dropped letter
  // from `stats`. A swap keeps the length, so on a tie the nearer length wins; a tie on both
  // is no suggestion, as before.
  const ranked = Object.keys(commands).map(name => ({ name, cost: distance(typed.toLowerCase(), name), stretch: Math.abs(name.length - typed.length) }))
    .sort((a, b) => a.cost - b.cost || a.stretch - b.stretch);
  const [best, next] = ranked;
  return best && best.cost <= 2 && best.cost < typed.length && !(next && next.cost === best.cost && next.stretch === best.stretch) ? best.name : null;
}
function unknownCommand(typed: string): CliError {
  /* A folder written against the command, `opengame deploy.` for `opengame deploy .`: the
     nearest-command guess named deploy, which is what was typed, and left the person to spot
     the missing space themselves (jam feedback, 25 Nov 2026). */
  const glued = /^([a-z]+)((?:\.{1,2}|~)(?:[/\\].*)?|[/\\].*)$/.exec(typed);
  if (glued && Object.hasOwn(commands, glued[1]!) && commands[glued[1]!]?.args?.includes("dir")) {
    // `deploy/dist` meant the dist folder here, not /dist at the root of the disk.
    const folder = /^[/\\]/.test(glued[2]!) ? `.${glued[2]}` : glued[2];
    const meant = `opengame ${glued[1]} ${folder}`;
    return new CliError("unknown_command", `Unknown command ${typed}. Put a space between the command and the folder: ${meant}`, undefined, { next: meant });
  }
  const near = nearestCommand(typed);
  return new CliError("unknown_command", `Unknown command ${typed}.${near ? ` Did you mean opengame ${near}?` : ""} Run opengame help to see every command.`,
    undefined, { next: near ? `opengame ${near} --help` : "opengame help" });
}

/** A command's own flags, plus the output flags every command takes. --token-stdin is
 * listed only where a command reads a token, which each such command names itself: it was
 * appended everywhere, so init, check and dev, which never talk to the server, offered a
 * way to pipe in a credential they would ignore. The parser still accepts it on any
 * command, so a script that passes it globally keeps working. */
function commandFlags(flags: Flag[]): Flag[] {
  return [...flags, ...[jsonl, human].filter(flag => !flags.some(existing => existing.name === flag.name))];
}

function commandUsage(name: string) {
  const spec = commands[name]!;
  return `opengame ${name}${spec.args ? ` ${spec.args}` : ""} [options]`;
}

/** The longest value list a flag column carries before it moves after the description. */
const VALUES_IN_PLACE = 32;

function help(target?: string) {
  if (target !== undefined) {
    if (!Object.hasOwn(commands, target)) throw unknownCommand(target);
    const spec = commands[target]!;
    const usage = commandUsage(target);
    // One column for every description, like the command and environment tables: each
    // line started wherever its flag happened to end.
    const allFlags = commandFlags(spec.flags);
    // A short list of values reads best in place (--kind <game|world|decomp|mod>). The
    // engine list is more than fifty ids, and in place it set this column at 388 characters, so in
    // any real terminal every description in init --help started off the screen. A long
    // list moves after its description and the flag keeps a placeholder of its own name.
    const row = (flag: Flag) => {
      const values = flag.values ? `<${flag.values.join("|")}>` : "<value>";
      const inPlace = values.length <= VALUES_IN_PLACE;
      return { text: `--${flag.name}${flag.type === "string" ? ` ${inPlace ? values : `<${flag.name}>`}` : ""}`,
        description: inPlace || !flag.values ? flag.description : `${flag.description} Choose from ${flag.values.join(", ")}.` };
    };
    const named = allFlags.filter(flag => !flag.only).map(row).concat({ text: "--help, -h", description: "Show this help." });
    const scoped = [...new Set(allFlags.flatMap(flag => flag.only ? [flag.only] : []))]
      .map(only => ({ only, rows: allFlags.filter(flag => flag.only === only).map(row) }));
    const width = Math.max(...named.map(flag => flag.text.length), ...scoped.flatMap(group => group.rows.map(flag => flag.text.length)));
    // Flags are named as typed (--json), so a reader can copy them.
    return { version: CLI_VERSION, command: target, usage, description: spec.description,
      flags: allFlags.map(flag => ({ ...flag, name: `--${flag.name}` })), examples: spec.examples ?? [],
      message: [usage, "", spec.description, "", "Options", ...named.map(flag => `  ${flag.text.padEnd(width)}  ${flag.description}`),
        ...scoped.flatMap(group => ["", `For ${group.only} only`, ...group.rows.map(flag => `  ${flag.text.padEnd(width)}  ${flag.description}`)]),
        ...(spec.examples?.length ? ["", "Examples", ...spec.examples.map(line => `  ${line}`)] : []),
        "", "Use --json for structured output."].join("\n") };
  }
  const primary = ["deploy", "publish", "status", "open", "login"];
  /* One line each (launch judges, J-opus-G12: deploy's entry ran about ninety words). The
     whole description is the command's own --help, and the JSON help carries every word. */
  const SUMMARY: Record<string, string> = {
    deploy: "Build, check and upload a private preview, then review",
    publish: "Publish a release that passed review",
    status: "Show this folder's latest deploy and its findings",
    open: "Open the game's private page in your browser",
    login: "Sign in through your browser",
  };
  const EXIT_SHORT: Record<string, string> = {
    ok: "Done", check: "A check refused the game", input: "Fix the command or opengame.json", auth: "Sign in, or use another token",
    rateLimited: "An allowance is used; wait, then run it again", server: "Our side or the network; the game is fine",
    upgrade: "Run opengame upgrade", notLaunched: "OpenGame is not open to creators yet", stillChecking: "A page media file is still being checked",
  };
  const listed = Object.fromEntries(Object.entries(commands).map(([name, spec]) => [name, { ...spec, usage: commandUsage(name), flags: commandFlags(spec.flags).map(flag => ({ ...flag, name: `--${flag.name}` })) }]));
  return { version: CLI_VERSION, commands: listed, globalFlags: GLOBAL.map(name => `--${name}`), exitCodes: EXIT_CODES, env: ENV,
    events: ["progress", "notice", "finding", "result", "error"], findingSchema: z.toJSONSchema(repairFindingSchema),
    agentMode: `When stdout is not a terminal, or CI or ${AGENT_MARKERS.slice(0, -1).join(", ")} or ${AGENT_MARKERS.at(-1)} is set to anything but 0, false or no, output defaults to one formatted JSON result or error. In a terminal, --human ignores those variables and prints text. Use --jsonl to stream events. With either JSON mode there are no command prompts or browser opens, and login prints the approval URL and code instead of waiting.`,
    limits: LIMITS.bundle,
    message: [`OpenGame CLI ${CLI_VERSION}`, "", "Usage: opengame <command> [options]", "", "Commands",
      ...primary.map(name => `  ${name.padEnd(10)} ${SUMMARY[name]}`),
      "", "More commands: opengame help <command>", `  ${Object.keys(commands).filter(name => !primary.includes(name)).join(", ")}`,
      "", "Get started", "  opengame init .       Write opengame.json for your game", "  opengame check .      Find problems before you upload",
      "  opengame dev .        Play it locally with the platform's headers", "  opengame deploy .     Upload a private preview",
      "", "Exit codes", ...EXIT_CODES.map(row => `  ${row.code}  ${EXIT_SHORT[row.name] ?? row.name}`),
      "", "Environment", `  ${ENV.map(row => row.name).join(", ")}`,
      "", "Run opengame <command> --help for its options and details. Use --json for every exit code and variable in full."].join("\n") };
}

// undici marks its proxy agent experimental on every run. A person cannot act on
// that, and an agent reading stderr should not have to filter it out.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  if (rest.some(value => value === "UNDICI-EHPA" || (typeof value === "object" && value !== null && (value as { code?: string }).code === "UNDICI-EHPA"))) return;
  (emitWarning as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

/* --human is for the person whose own shell carries an agent's variable, typically a
   terminal opened from inside Claude Code, Codex or Cursor, where CLAUDECODE and the rest
   are inherited. Their stdout is a real terminal, but so is Cursor's agent's, so a TTY on
   its own cannot tell the two apart and the markers stay authoritative by default: an
   agent handed a prompt waits for ever, and a person handed JSON can still read it. The
   flag is the person's way out. It only clears the markers; a pipe or CI still gets no
   prompts, because nobody is there to answer one. */
applyNetworkDefaults();
if (process.argv.includes("--human")) preferHuman();
const output = new Output(process.argv.includes("--jsonl") ? "jsonl" : process.argv.includes("--json") || (agentMode() && !process.argv.includes("--human")) ? "json" : false);

function parse(argv: string[]) {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  let command: string | undefined;
  let unknown: string | null = null;
  let retired = false, filtered = false;
  const booleans = new Set(Object.values(commands).flatMap(spec => spec.flags.filter(flag => flag.type === "boolean").map(flag => flag.name)).concat(GLOBAL));
  const strings = new Set(Object.values(commands).flatMap(spec => spec.flags.filter(flag => flag.type === "string").map(flag => flag.name)));
  for (let index = 0; index < argv.length; index++) {
    let arg = argv[index]!;
    if (arg === "-h") arg = "--help";
    if (arg === "-v") arg = "--version";
    if (/^-[^-]/.test(arg)) { unknown ??= arg; continue; }
    if (!arg.startsWith("--")) { if (command === undefined) command = arg; else positional.push(arg); continue; }
    const split = arg.indexOf("=");
    const key = arg.slice(2, split < 0 ? undefined : split);
    if (key === "token") throw new CliError("token_flag", "Use OPENGAME_TOKEN or stdin for credentials. Tokens are not accepted as command flags.");
    if (Object.hasOwn(flags, key)) throw new CliError("duplicate_flag", `Provide --${key} only once.`);
    // --build is a boolean on dev and check, so it is noted before either branch reads it.
    if ((REMOVED_ANALYTICS_FILTERS as readonly string[]).includes(key)) filtered = true;
    if (booleans.has(key)) {
      if (split >= 0) throw new CliError("invalid_flag", `Use --${key} without a value, or omit it.`);
      flags[key] = true; continue;
    }
    // A sponsor's evidence flag is named after the sponsor (--evidence-fal), so it is a
    // pattern rather than a row. Only submit accepts it; the check below says so.
    if (!strings.has(key) && !EVIDENCE.test(key)) {
      if ((RETIRED_RANGE_OPTIONS as readonly string[]).includes(key)) retired = true;
      unknown ??= `--${key}`; continue;
    }
    const value = split < 0 ? argv[++index] : arg.slice(split + 1);
    if (!value || value.startsWith("--") || (split < 0 && value === "-h")) throw new CliError("missing_flag_value", `Provide a value for --${key}.`);
    flags[key] = value;
  }
  // stats took from, to and timezone flags until fixed windows replaced them. Scripts
  // written then are told what to type now, with the usage exit, rather than sent to
  // the help to find out. Their values were read as arguments, so this goes first.
  if (retired && command === "stats") throw new CliError("range_not_supported", RANGE_NOT_SUPPORTED, 2, { next: "opengame stats --help" });
  // The same for the filters stats took until 23 Oct 2026, with the API's own sentence.
  if (filtered && command === "stats") throw new CliError("filters_removed", ANALYTICS_FILTERS_REMOVED, 2, { next: "opengame stats --help" });
  /* Reported once the whole line is read, so it can point at the command's own help: the
     flags a command takes are what someone who typed a wrong one needs, not the command list. */
  if (unknown !== null) {
    const known = command !== undefined && Object.hasOwn(commands, command);
    throw new CliError("unknown_flag", `Unknown flag ${unknown}. Run ${known ? `opengame ${command} --help` : "opengame help"} to see the flags it takes.`,
      undefined, { next: known ? `opengame ${command} --help` : "opengame help" });
  }
  return { command: command ?? (flags.version ? "version" : "help"), flags, positional };
}

let updateCheck: Promise<string | null> | null = null;
const UPDATE_CHECKED: ReadonlySet<string> = new Set(["deploy", "publish", "status", "submit", "version"]);

async function main() {
  const { command, flags, positional } = parse(process.argv.slice(2));
  if (flags.json && flags.jsonl) throw new CliError("conflicting_flags", "Use --json for a final object or --jsonl for an event stream, not both.");
  if (flags.human && (flags.json || flags.jsonl)) throw new CliError("conflicting_flags", "Use --human for text or --json and --jsonl for structured output, not both.");
  if (command === "help" || flags.help) {
    // `help token create` asks about `token`; the rest is its arguments.
    const target = command === "help" ? positional[0] : command;
    const data = help(target);
    if (target === undefined && output.style === "rich") {
      // A person gets the character and the name beside it instead of the title line, and
      // the section names stand out from the rows under them. The JSON and plain text are
      // the same as ever.
      output.greet(["\x1b[1mOpenGame\x1b[0m", `\x1b[2mCLI ${CLI_VERSION}\x1b[0m`]);
      const columns = process.stdout.columns ?? 80;
      const message = data.message.split("\n").slice(2)
        .map(line => /^[A-Z][a-z]+( [a-z]+)*$/.test(line) ? `\x1b[1m${line}\x1b[0m` : hang(line, columns)).join("\n");
      output.emit({ type: "result", command: "help", data: { ...data, message } });
      return;
    }
    output.emit({ type: "result", command: "help", data });
    return;
  }
  /* Every command a person runs has a character in the corner while it works. Login opens
     its own, once the code is on screen. */
  if (output.style === "rich") output.begin(command !== "login");
  /* "A newer CLI is out" (update-notice.ts): asked now, beside the command, given to the JSON
     result when it has arrived by then, and printed once everything else has been. The commands
     that ship or say where a release stands, where an old CLI costs most, and --version. */
  if (UPDATE_CHECKED.has(command) || flags.version) { updateCheck = startUpdateCheck(); offerUpdateNotice(updateCheck, output); }
  if (command === "version" || flags.version) {
    // Waited on here rather than after, which costs the same, so --json carries the answer.
    await updateCheck;
    output.emit({ type: "result", command: "version", data: { version: CLI_VERSION, message: `opengame ${CLI_VERSION}` } }); return;
  }
  if (!Object.hasOwn(commands, command)) throw unknownCommand(command);
  const supported = commands[command]!.flags.map(flag => flag.name);
  for (const key of Object.keys(flags)) {
    if (!GLOBAL.includes(key) && !supported.includes(key) && !(command === "submit" && EVIDENCE.test(key))) throw new CliError("unsupported_flag", `The ${command} command does not use --${key}. Run opengame ${command} --help.`, undefined, { next: `opengame ${command} --help` });
  }
  /* `media check` reads files on this machine and asks the server nothing, so it does not
     wait on the launch question either: it answers as fast as the files can be read. */
  const localOnly = command === "media" && positional[0] === "check";
  if (LOCAL_BEFORE_LAUNCH.has(command)) {
    const opens = await launchNotice(Boolean(flags["token-stdin"]));
    if (opens) output.emit({ type: "notice", code: "not_launched", message: `${opens} You can set up and check your game on this machine now; deploying it opens then.` });
  } else if (!BEFORE_LAUNCH.has(command) && !localOnly) await requireLaunched(Boolean(flags["token-stdin"]));
  /* The command's name, from a fixed list, on every request it makes from here; none for a
     command that runs on this machine alone (packages/protocol/src/client-usage.ts). Set after
     the launch check above, which every command makes first, so that request is not counted
     as one of the command's own. */
  setClientUsage(cliUsageCommand(command, positional[0], Boolean(flags["dry-run"])));
  const takesFolder = Boolean(commands[command]!.args?.includes("dir"));
  // token takes create|list|revoke and jams a slug: one argument each, like a folder.
  // skills takes its action first, then the folder.
  if (!SUBCOMMANDED.has(command) && positional.length > (command === "skills" || command === "achievements" || command === "jam" ? 2 : commands[command]!.args ? 1 : 0)) {
    throw new CliError("arguments", `${takesFolder ? "Supply one project folder." : `The ${command} command does not accept ${positional.length > 1 ? "these arguments" : "a project folder"}.`} Run opengame ${command} --help to see what it takes.`,
      undefined, { next: `opengame ${command} --help` });
  }
  // Pointed at the build folder, these use the project that names it (projectFor). The
  // state commands are here too, so `status` from dist finds the deploy `deploy dist` made.
  // link is not: it would rewrite the parent's link while naming dist.
  const buildNote = command === "deploy" ? (flags["no-build"] ? undefined : "deploy runs its build command there first; pass --no-build to upload the folder as it is.")
    : ["check", "dev", "vendor"].includes(command) && flags.build ? "--build runs its build command there first." : undefined;
  // rollback's argument is the release, so its folder is the one it runs in.
  const root = PROJECT_COMMANDS.has(command)
    ? await projectFor(resolve(command === "rollback" || command === "jam" || command === "achievements" || SUBCOMMANDED.has(command) ? "." : positional[0] ?? "."), output, buildNote) : resolve(positional[0] ?? ".");
  if (command === "token") { (await import("./tokens")).tokensCommand(positional[0], flags, output); return; }
  if (command === "skills") { await skillsCommand(positional[0], positional[1], flags, output); return; }
  if (command === "setup") { await setupCommand(flags, output); return; }
  /* The skills in the agents' folders, before the command itself (setup.ts): the first run
     installs them, a run after an update refreshes them, and a command on a project brings
     that project's older copies up to date. Never fails the command. */
  if (command !== "upgrade") await refreshSkills(output, REFRESHES_PROJECT_SKILLS.has(command) ? root : null);
  if (command === "upgrade") { await (await import("./upgrade")).upgradeCommand(flags, output); return; }
  if (command === "login" || command === "logout" || command === "whoami") { await (await import("./auth")).authCommand(command, flags, output); return; }
  if (command === "limits") { await (await import("./allowance")).limitsCommand(flags, output); return; }
  if (command === "stats") { await (await import("./stats")).statsCommand(positional[0], flags, output); return; }
  if (command === "games" || command === "link" || command === "open" || command === "deployments") { await (await import("./games")).gamesCommand(command, root, flags, output); return; }
  if (command === "pull") { await (await import("./pull")).pullCommand(root, flags, output); return; }
  if (command === "submit") { await (await import("./submit")).submitCommand(root, flags, output); return; }
  if (command === "publish") { await (await import("./publish")).publishCommand(root, flags, output); return; }
  if (command === "jams") { await (await import("./jams")).jamsCommand(positional[0], flags, output); return; }
  if (command === "gui") { await (await import("./gui")).guiCommand(positional[0], positional.slice(1), flags, output); return; }
  if (command === "characters") { await (await import("./characters")).charactersCommand(positional[0], positional.slice(1), flags, output); return; }
  if (command === "achievements") { await (await import("./achievements")).achievementsCommand(positional[0], positional[1], root, flags, output); return; }
  if (command === "delete") { await (await import("./take-down")).deleteCommand(root, flags, output); return; }
  if (command === "jam") { await (await import("./jam-entry")).jamEntryCommand(positional[0], root, flags, output, positional[1]); return; }
  if (command === "details") { await (await import("./edits")).detailsCommand(root, flags, output); return; }
  if (command === "media") { await (await import("./media")).mediaCommand(positional[0], positional.slice(1), root, flags, output); return; }
  if (command === "updates") { await (await import("./updates")).updatesCommand(positional[0], positional.slice(1), root, flags, output); return; }
  if (command === "banner") { await (await import("./banner")).bannerCommand(positional[0], positional.slice(1), root, flags, output); return; }
  if (command === "share-image") { await (await import("./share-image")).shareImageCommand(positional[0], positional.slice(1), root, flags, output); return; }
  if (command === "related") { await (await import("./related")).relatedCommand(positional[0], positional.slice(1), root, flags, output); return; }
  if (command === "saves") { await (await import("./saves")).savesCommand(positional[0], positional.slice(1), root, flags, output); return; }
  if (command === "collaborators") { await (await import("./collaborators")).collaboratorsCommand(positional[0], positional.slice(1), root, flags, output); return; }
  if (command === "invitations") { await (await import("./collaborators")).invitationsCommand(positional[0], positional.slice(1), flags, output); return; }
  if (command === "handle") { await (await import("./edits")).handleCommand(positional[0], flags, output); return; }
  if (command === "listing") { await (await import("./listing")).listingCommand(positional[0], positional.slice(1), root, flags, output); return; }
  if (command === "unpublish" || command === "restore") { await (await import("./take-down")).takeDownCommand(command, root, flags, output); return; }
  if (command === "releases" || command === "rollback") { await (await import("./releases")).releasesCommand(command, root, command === "rollback" ? positional[0] : undefined, flags, output); return; }
  if (command === "dev") { await (await import("./dev")).devCommand(root, flags, output); return; }
  if (command === "vendor") { await (await import("./vendor")).vendorCommand(root, flags, output); return; }
  if (command === "init") { const { initProject } = await import("./init"); output.emit({ type: "result", command, data: await initProject(root, flags, { interactive: !output.json && !agentMode() && Boolean(process.stdin.isTTY), output }) }); return; }
  if (command === "deploy" && flags["dry-run"]) {
    const [{ ensureDeployManifest }, { assetPlanFlag, localAssetAllowance, prepareDeploy }, { planDelivery }] = await Promise.all([import("./init"), import("./deploy"), import("./unity-assets")]);
    const initialized = await ensureDeployManifest(root, flags, output);
    if (initialized) output.emit({ type: "notice", code: "initialized", message: initialized.message });
    const assetPlan = assetPlanFlag(flags);
    const { archive } = await prepareDeploy(root, output, !flags["no-build"], { vendor: Boolean(flags.vendor), unityAssets: assetPlan?.plan, unityOnly: assetPlan?.unityOnly, noBuild: Boolean(flags["no-build"]), install: !flags["no-install"], rerun: "opengame deploy --dry-run",
      ...(assetPlan ? { allowance: await localAssetAllowance() } : {}) });
    output.emit({ type: "result", command, data: { ok: true, ...(archive.unityAssets ? { delivery: planDelivery(archive.unityAssets), assets: archive.unityAssets.assets, inputDigest: archive.unityAssets.inputDigest } : {}), files: archive.fileCount, bytes: archive.byteSize, sha256: archive.sha256, packaging: archive.packaging,
      message: `Checked and packaged ${archive.fileCount} files. Nothing was uploaded. Server packaging checks still run before a preview.` } });
    await archive.dispose();
    return;
  }
  if (command === "check") {
    const [{ assetPlanFlag, localAssetAllowance, prepareDeploy, build, builtExportFolder, frameworkBeforeBuild }, { assetPlanSummary, planDelivery }, { inspectArchive }] =
      await Promise.all([import("./deploy"), import("./unity-assets"), import("./archive")]);
    const assetPlan = assetPlanFlag(flags);
    const manifest = await loadManifest(root, output, assetPlan ? safeReadFile : undefined);
    const sourceSettings = await sourceSettingsDiagnostics(root, manifest);
    for (const diagnostic of sourceSettings.diagnostics) output.emit({ type: "notice", code: diagnostic.code,
      message: `${diagnostic.severity === "warning" ? "Warning: " : ""}${diagnostic.message} ${diagnostic.fix}`, paths: [diagnostic.path] });
    if (assetPlan) {
      const allowance = await localAssetAllowance();
      const { archive } = await prepareDeploy(root, output, Boolean(flags.build), { vendor: Boolean(flags.vendor), unityAssets: assetPlan.plan, unityOnly: assetPlan.unityOnly, install: !flags["no-install"], rerun: "opengame check --build", allowance });
      const delivery = planDelivery(archive.unityAssets);
      output.emit({ type: "result", command, data: { ok: true, delivery, files: archive.fileCount, bytes: archive.byteSize,
        assets: archive.unityAssets!.assets, inputDigest: archive.unityAssets!.inputDigest, packaging: archive.packaging, sourceSettings,
        limits: { boot: LIMITS.bundle, assets: largeAssetLimits(delivery, allowance) },
        message: assetPlanSummary(archive.fileCount, archive.unityAssets!.assets.length) } });
      await archive.dispose();
      return;
    }
    const framework = await frameworkBeforeBuild(root, manifest, Boolean(flags.build));
    if (flags.build && manifest.build?.command) await build(manifest.build.command, root, output, undefined, { install: !flags["no-install"], rerun: "opengame check --build" });
    const inspection = await inspectArchive(await builtExportFolder(root, manifest, framework, Boolean(flags.build)), manifest, output, { vendor: Boolean(flags.vendor) });
    // check reads no byte after this; the copy it checked goes now.
    await inspection.snapshot.dispose();
    output.emit({ type: "result", command, data: { ok: true, files: inspection.result.fileCount, bytes: inspection.result.totalBytes,
      excluded: inspection.excluded, findings: inspection.findings, packaging: inspection.packaging, limits: LIMITS.bundle, sourceSettings,
      // check is the step before dev, and it said nothing about one: next was null and
      // the local preview was a command a newcomer found only by reading every --help.
      next: `opengame dev ${folderArgument(root)}`,
      message: `No blockers in ${inspection.result.fileCount} files${manifest.build?.command && !flags.build ? " from your last build" : ""}. Server packaging checks still run before a preview.\nNext: opengame dev ${folderArgument(root)} to play it locally, then opengame deploy ${folderArgument(root)} for a private preview.` } });
    return;
  }
  if (command === "deploy" || command === "status") { await (await import("./deploy")).deployCommand(command, root, flags, output); return; }
  throw unknownCommand(command);
}

main().catch((error: unknown) => {
  const known = error instanceof CliError;
  if (!known && process.env.OPENGAME_DEBUG === "1") {
    output.stop(false);
    // A stack can carry a token in a URL or a message; never print one.
    const pattern = new RegExp(CREATOR_TOKEN_PATTERN.source.replace("(?![\\s\\S])", ""), "g");
    process.stderr.write(String((error as Error)?.stack ?? error).replace(pattern, "[token]") + "\n");
  }
  const errno = !known && typeof (error as NodeJS.ErrnoException)?.code === "string" && /^E[A-Z]+$/.test((error as NodeJS.ErrnoException).code!) ? (error as NodeJS.ErrnoException).code : null;
  const safe = known ? error : errno
    ? new CliError("local_error", `The command could not read or write its local files (${errno}). Check the folder, its permissions and free disk space, then retry.`, 5)
    : new CliError("internal_error", "The CLI hit an unexpected error. Nothing was published. Run the command again with OPENGAME_DEBUG=1 to see the cause.", 5);
  output.emit({ type: "error", code: safe.code, message: safe.message, exitCode: safe.exitCode,
    ...(safe.retry ? { retry: safe.retry } : {}), ...(safe.retryAfterSeconds !== undefined ? { retryAfterSeconds: safe.retryAfterSeconds } : {}),
    ...(safe.next ? { next: safe.next } : {}), ...(safe.finding ? { finding: safe.finding } : {}), ...safe.details });
  process.exitCode = safe.exitCode;
}).finally(async () => { await output.settled(); output.finish(); await finishUpdateNotice(updateCheck, output); });
