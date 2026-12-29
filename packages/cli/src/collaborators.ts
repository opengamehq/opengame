import { COLLABORATOR_ROLE_WORDS, isCollaboratorRole, roleInSentence, type CollaboratorRole } from "@opengame/shared/collaborators";
import { accountInvitationsApiPath, accountInvitationsSchema, collaboratorHandle, collaboratorRemovedSchema, EXIT, gameCollaboratorsApiPath, gameCollaboratorsSchema,
  gameIdentifierSchema, invitationAnsweredSchema, type GameCollaborators, type GameInvitation } from "@opengame/protocol";
import { activeToken } from "./credentials";
import { gameIdentifier, linkedGameId } from "./games";
import { Api, ApiError } from "./http";
import { CliError, Output, agentMode, terminalText } from "./output";
import { confirm } from "./prompt";
import { roleLabel } from "./roles";

/**
 * COLLABORATORS (29 Dec 2026): `opengame collaborators`, the people a game is made with, and
 * `opengame invitations`, the ones waiting on this account's answer. A game keeps one owner;
 * everybody else on it has a role, and the server decides what that allows on every request.
 *
 * Nothing here decides who may change the list. A refusal is the server's, in the sentence the
 * website gives for it, under a code of its own (`collaborator_*` in packages/protocol errors.ts).
 */

type Flags = Record<string, string | boolean>;

const ACTIONS = ["list", "add", "role", "remove", "leave"];
const roles = "read-only, editor or admin";

async function signedIn(api: Api, flags: Flags): Promise<string> {
  const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
  if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
  api.tokenSource = active.source;
  return active.token;
}

/** One request, with a server from before these routes named as that rather than as no API at all. */
async function call(api: Api, path: string, options: { token: string; method?: string; body?: unknown }, page: string): Promise<Record<string, unknown>> {
  try { return await api.json(path, options as Parameters<Api["json"]>[1]); }
  catch (error) {
    if (error instanceof ApiError && (error.code === "api_unavailable" || error.status === 405)) {
      throw new CliError("edit_unavailable", `This OpenGame server has no collaborators in the CLI yet. Use the website: ${api.origin}${page}`, 5, { retry: "after-fix" });
    }
    if (error instanceof ApiError && error.reason === "game_not_found") throw new CliError("game_not_found", "This game is not available to your account or token. Run opengame games to see available games.", 3, { next: "opengame games" });
    throw error;
  }
}

const unreadable = (what: string) => new CliError("invalid_response", what, 5, { next: "opengame collaborators" });
function people(raw: unknown): GameCollaborators {
  const parsed = gameCollaboratorsSchema.safeParse(raw);
  if (!parsed.success) throw unreadable("The game's collaborators could not be read. Run opengame collaborators to see where they stand.");
  return parsed.data;
}

/** A handle as typed, with or without its @. Refused here only when there is none to send. */
function handleOf(typed: string | undefined, action: string): string {
  const handle = collaboratorHandle(typed ?? "");
  if (!handle || /[\s/]/.test(handle)) {
    throw new CliError("arguments", `Name the person by handle, as in opengame collaborators ${action} @fate${action === "role" ? " editor" : ""}.`, EXIT.input, { next: "opengame collaborators --help" });
  }
  return handle;
}
function roleOf(typed: string | undefined, how: string): CollaboratorRole {
  const role = typed?.trim().toLowerCase();
  if (!isCollaboratorRole(role)) throw new CliError("invalid_flag", `Choose a role of ${roles}, as in ${how}.`, EXIT.input, { next: "opengame collaborators --help" });
  return role;
}

const line = (one: GameCollaborators["collaborators"][number]) =>
  `  @${terminalText(one.handle)}  ${roleLabel(one.role)}${one.state === "invited" ? ", invited" : ""}${one.locked ? ", OpenGame admin" : ""}`;
function listed(game: GameCollaborators): string {
  const yours = game.you === "owner" ? "" : `\n\nYou are ${roleInSentence(game.you)} on it.`;
  return [`  @${terminalText(game.owner.handle)}  Owner`, ...game.collaborators.map(line)].join("\n") + yours;
}

/** `opengame collaborators [list|add|role|remove|leave] [@handle] [role]`. */
export async function collaboratorsCommand(action: string | undefined, names: string[], root: string, flags: Flags, output: Output) {
  const act = action ?? "list";
  if (!ACTIONS.includes(act)) {
    throw new CliError("arguments", `opengame collaborators has no ${terminalText(act)}. Use opengame collaborators add, role, remove or leave, or nothing to list them.`, EXIT.input, { next: "opengame collaborators --help" });
  }
  if (flags.role !== undefined && act !== "add") throw new CliError("conflicting_flags", act === "role" ? "Give the role after the handle, as in opengame collaborators role @fate editor." : "--role goes with opengame collaborators add.", EXIT.input);
  const most = { list: 0, add: 1, role: 2, remove: 1, leave: 0 }[act]!;
  if (names.length > most) throw new CliError("arguments", most ? `opengame collaborators ${act} takes one person at a time.` : `opengame collaborators ${act} takes no names.`, EXIT.input, { next: "opengame collaborators --help" });
  const handle = most ? handleOf(names[0], act) : "";
  const role = act === "add" ? flags.role === undefined ? "read-only" : roleOf(String(flags.role), "--role editor") : act === "role" ? roleOf(names[1], `opengame collaborators role @${handle} editor`) : undefined;
  const person = !output.json && !agentMode() && Boolean(process.stdin.isTTY);
  /* Only somebody still on the game can bring them back, so leaving is asked about; before
     anything is sent, so an agent without --yes has changed nothing. */
  if (act === "leave" && !flags.yes && !person) {
    // The game they named goes with it: without it the command would leave the folder's own.
    const named = typeof flags.game === "string" ? ` --game ${terminalText(flags.game)}` : "";
    throw new CliError("confirmation_required", "Leaving takes you off the game's credit and ends your access to it, and only somebody still on it can invite you back. Add --yes to leave.", EXIT.input, { next: `opengame collaborators leave${named} --yes` });
  }
  const api = new Api();
  try {
    const token = await signedIn(api, flags);
    const requested = typeof flags.game === "string" ? flags.game : undefined;
    const id = requested ?? await linkedGameId(api, token, root);
    if (!id) throw new CliError("not_linked", "Run this in a linked folder, or name the game with opengame collaborators --game <id>.", EXIT.input);
    const path = gameCollaboratorsApiPath(gameIdentifier(id)), page = `/settings/games/${encodeURIComponent(id)}`;
    const emit = (data: Record<string, unknown>) => output.emit({ type: "result", command: "collaborators", data });

    if (act === "list") {
      const game = people(await call(api, path, { token }, page));
      emit({ ...game, message: `${listed(game)}\n\n${game.collaborators.length} of ${game.max} collaborators.${["owner", "admin"].includes(game.you) ? " Invite somebody with opengame collaborators add @handle." : ""}\n${game.url}` });
      return;
    }
    if (act === "add") {
      const game = people(await call(api, path, { token, method: "POST", body: { handle, role } }, page));
      emit({ ...game, invited: handle, message: `Invited @${terminalText(handle)} as ${roleInSentence(role!)}. ${COLLABORATOR_ROLE_WORDS[role!].can} They are on the game once they accept.\n${game.url}` });
      return;
    }
    if (act === "role") {
      const game = people(await call(api, gameCollaboratorsApiPath(gameIdentifier(id), handle), { token, method: "PATCH", body: { role } }, page));
      const waiting = game.collaborators.find(one => one.handle.toLowerCase() === handle.toLowerCase())?.state === "invited";
      emit({ ...game, changed: handle, message: waiting
        ? `@${terminalText(handle)} is now invited as ${roleInSentence(role!)}. They are on the game once they accept.\n${game.url}`
        : `@${terminalText(handle)} is now ${roleInSentence(role!)}. ${COLLABORATOR_ROLE_WORDS[role!].can}\n${game.url}` });
      return;
    }
    const mine = act === "leave" ? await ownHandle(api, token) : handle;
    if (act === "leave" && !flags.yes && !await confirm("Leave this game? You come off its credit and lose access to it, and only somebody still on it can invite you back.")) {
      throw new CliError("cancelled", "Cancelled. Nothing changed.", EXIT.input);
    }
    const removed = collaboratorRemovedSchema.safeParse(await call(api, gameCollaboratorsApiPath(gameIdentifier(id), mine), { token, method: "DELETE" }, page));
    if (!removed.success) throw unreadable("The change was sent, but the answer could not be read. Run opengame collaborators to see who is on the game.");
    emit({ ...removed.data, message: removed.data.left ? "You left the game. It is off your profile, and its credit no longer names you."
      : `@${terminalText(removed.data.removed)} is off the game. Its credit no longer names them, and they have no access to it.` });
  } finally { await api.close(); }
}

/** The signed-in account's own handle, which is what it leaves a game by. */
async function ownHandle(api: Api, token: string): Promise<string> {
  const { handle } = await api.json("/api/v1/auth/me", { token });
  if (typeof handle !== "string" || !handle) throw new CliError("invalid_response", "Your handle could not be read. Try again.", 5);
  return handle;
}

const invited = (one: GameInvitation) =>
  `  ${one.publicId}  ${terminalText(one.title).replace(/\s+/g, " ")}  ${roleLabel(one.role)}${one.by ? `, from @${terminalText(one.by)}` : ""}`;

/** `opengame invitations [accept|decline] [game]`. */
export async function invitationsCommand(action: string | undefined, names: string[], flags: Flags, output: Output) {
  if (action !== undefined && action !== "accept" && action !== "decline") {
    throw new CliError("arguments", `opengame invitations has no ${terminalText(action)}. Use opengame invitations accept <game> or opengame invitations decline <game>.`, EXIT.input, { next: "opengame invitations" });
  }
  if (action !== undefined && (names.length !== 1 || !gameIdentifierSchema.safeParse(names[0]).success)) {
    throw new CliError("arguments", `Name one game by the id opengame invitations prints, as in opengame invitations ${action} 2evji5t7xw.`, EXIT.input, { next: "opengame invitations" });
  }
  const api = new Api();
  try {
    const token = await signedIn(api, flags);
    if (action === undefined) {
      const parsed = accountInvitationsSchema.safeParse(await call(api, accountInvitationsApiPath(), { token }, "/settings/games"));
      if (!parsed.success) throw new CliError("invalid_response", "Your invitations could not be read. Try again.", 5);
      const waiting = parsed.data.invitations;
      output.emit({ type: "result", command: "invitations", data: { invitations: waiting,
        message: waiting.length ? `${waiting.map(invited).join("\n")}\n\nAnswer with opengame invitations accept <game> or opengame invitations decline <game>.` : "No invitations are waiting for you." } });
      return;
    }
    const parsed = invitationAnsweredSchema.safeParse(await call(api, accountInvitationsApiPath(gameIdentifier(names[0]!)), { token, method: "POST", body: { accept: action === "accept" } }, "/settings/games"));
    if (!parsed.success) throw new CliError("invalid_response", "The answer was sent, but the reply could not be read. Run opengame games to see whether you are on the game.", 5, { next: "opengame games" });
    const done = parsed.data, title = terminalText(done.title);
    output.emit({ type: "result", command: "invitations", data: { ...done, message: done.accepted
      ? `You are on ${title} as ${roleInSentence(done.role)}. ${COLLABORATOR_ROLE_WORDS[done.role].can}\n${done.role === "admin" ? `Ship a new version from its folder: opengame link --game ${done.publicId}, then opengame deploy.\n` : ""}${done.url}`
      : `Declined. You are not on ${title}.` } });
  } finally { await api.close(); }
}
