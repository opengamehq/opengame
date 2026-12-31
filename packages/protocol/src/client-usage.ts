import { PACKAGE_VERSION_PATTERN } from "@opengame/shared/browser";

/**
 * Which developer tool made an API request, and which of its commands, for the server's
 * daily count of requests per token, tool, version and command.
 *
 * The question it answers, asked on 17 Nov 2026: do we know how people use the CLI and
 * which of its features? Until then the server saw `x-opengame-cli-version` on every CLI
 * request, read it for compatibility, and kept nothing. So the CLI and the analytics MCP
 * now name themselves and the command, and the server counts requests per token, client,
 * version and command per day.
 *
 * Only names from these lists are kept. The command header carries a command's name and,
 * for the commands that take one, its subcommand: never an argument, a path, a game
 * id or a flag's value. Anything the server does not recognise is stored as `other`, so a
 * header cannot write free text into the table, and a newer CLI's new command is counted
 * rather than refused until this list learns its name.
 *
 * A command that runs on the machine alone (init, check, dev, vendor, setup, skills,
 * token, and deploy --dry-run) sends no command name. The CLI added no request for any of
 * them: init and check have asked the server since launch whether OpenGame is open, and
 * that request counts as `other`.
 *
 * This file is read by the CLI, the MCP server and opengame.io, so the vocabulary cannot
 * drift between the side that sends a name and the side that keeps it.
 */

/** The request headers. `x-opengame-cli-version` predates these and is still the CLI's. */
export const CLIENT_USAGE_HEADERS = {
  client: "x-opengame-client",
  command: "x-opengame-cli-command",
  /** Sent by the MCP server, whose own version is not the CLI code it bundles. */
  version: "x-opengame-client-version",
} as const;

/** `cli` and `mcp` name themselves. `cli-legacy` is a CLI from before 0.13.0, which sends
 * its version and nothing else; `api` is a token used with neither header, a script on the
 * raw API. The last two are the server's words, and a header that says either is `api`. */
export const CLIENT_USAGE_CLIENTS = ["cli", "mcp", "cli-legacy", "api"] as const;
export type ClientUsageClient = typeof CLIENT_USAGE_CLIENTS[number];

/** Every CLI command that talks to the API on a person's behalf, with `name:sub` for the
 * subcommands that change what it does. `other` is what anything else is kept as. */
export const CLI_USAGE_COMMANDS = [
  "deploy", "status", "publish", "submit", "login", "logout", "whoami", "limits", "games",
  "deployments", "releases", "rollback", "unpublish", "restore", "delete", "details", "handle", "listing",
  "jam:enter", "jam:withdraw", "jam:reenter", "achievements", "achievements:retire", "stats", "link", "open",
  "pull", "upgrade", "jams",
  /* Game page media (2 Dec 2026). `media check` reads files on the machine and asks nothing,
     so it has no name of its own; the rest each name the route family they reach. */
  "media", "media:spec", "media:add", "media:add-recording", "media:list", "media:order", "media:edit", "media:rm", "media:sync",
  "banner", "banner:set", "banner:style", "share-image", "share-image:set", "share-image:reset",
  /* A game's Updates tab (11 Dec 2026). */
  "updates", "updates:list", "updates:show", "updates:edit", "updates:post", "updates:delete",
  /* Related games (8 Dec 2026). */
  "related", "related:add", "related:remove", "related:set", "related:clear",
  /* Players' cloud saves (29 Dec 2026). */
  "saves", "saves:players", "saves:show", "saves:open", "saves:restore", "saves:restore-all", "saves:export",
  /* A game's collaborators and the invitations sent to this account (29 Dec 2026). */
  "collaborators", "collaborators:list", "collaborators:add", "collaborators:role", "collaborators:remove", "collaborators:leave",
  "invitations", "invitations:accept", "invitations:decline",
] as const;

/** The commands that run on the machine alone. They send no command name (see above).
 * `gui` is the one that does ask a server, and it is here because that server is not this
 * one: it reads the Game UI Database at gui.opengame.io, which takes no token, and that host
 * counts its own uses. Its one read of opengame.io, `gui library` (an account's saves), goes
 * uncounted by command here, as a local command's would. */
export const CLI_LOCAL_COMMANDS = ["init", "check", "dev", "vendor", "setup", "skills", "token", "version", "help", "gui", "characters"] as const;

/** The MCP server's tools, sent as `mcp:<tool>`. */
export const MCP_USAGE_TOOLS = ["opengame_stats", "opengame_saves", "opengame_saves_players", "opengame_saves_player", "opengame_saves_open"] as const;

const KNOWN_COMMANDS = new Set<string>([...CLI_USAGE_COMMANDS, ...MCP_USAGE_TOOLS.map(tool => `mcp:${tool}`)]);
const SUBCOMMANDS: Record<string, readonly string[]> = { jam: ["enter", "withdraw", "reenter"], achievements: ["retire"],
  media: ["spec", "add", "add-recording", "list", "order", "edit", "rm", "sync"], banner: ["set", "style"], "share-image": ["set", "reset"],
  updates: ["list", "show", "edit", "post", "delete"],
  related: ["add", "remove", "set", "clear"],
  saves: ["players", "show", "open", "restore", "restore-all", "export"],
  collaborators: ["list", "add", "role", "remove", "leave"], invitations: ["accept", "decline"] };

/** The name the CLI sends for a command line, or null for a command that sends none. Only a
 * subcommand from SUBCOMMANDS is appended; `achievements retire first-lap` is
 * `achievements:retire`, and the achievement's id goes nowhere. */
export function cliUsageCommand(command: string, sub: string | undefined, dryRun = false): string | null {
  if (dryRun || (CLI_LOCAL_COMMANDS as readonly string[]).includes(command)) return null;
  const named = sub !== undefined && SUBCOMMANDS[command]?.includes(sub) ? `${command}:${sub}` : command;
  return KNOWN_COMMANDS.has(named) ? named : null;
}

/** Bounded so a header cannot put an arbitrary string into a primary key. */
const VERSION = PACKAGE_VERSION_PATTERN;

export type ClientUsage = { client: ClientUsageClient; version: string; command: string };

/**
 * What a token-authenticated request says about the tool that made it, cleaned to the
 * vocabulary above. Never throws and never refuses: this is a count, and a request is
 * served whatever its headers say.
 */
export function readClientUsage(headers: { get(name: string): string | null }): ClientUsage {
  const named = headers.get(CLIENT_USAGE_HEADERS.client)?.trim().toLowerCase();
  const cliVersion = headers.get("x-opengame-cli-version")?.trim() ?? "";
  const ownVersion = headers.get(CLIENT_USAGE_HEADERS.version)?.trim() ?? "";
  const sentCommand = headers.get(CLIENT_USAGE_HEADERS.command)?.trim().toLowerCase() ?? "";
  const client: ClientUsageClient = named === "cli" || named === "mcp" ? named : !named && VERSION.test(cliVersion) ? "cli-legacy" : "api";
  const raw = client === "mcp" ? ownVersion || cliVersion : cliVersion;
  const version = VERSION.test(raw) ? raw : "unknown";
  // An MCP request names a tool and a CLI request a command; neither may borrow the other's.
  const command = KNOWN_COMMANDS.has(sentCommand) && (client === "mcp") === sentCommand.startsWith("mcp:") ? sentCommand : "other";
  return { client, version, command };
}
