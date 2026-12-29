import { z } from "./zod";
import { COLLABORATOR_ROLES, type CollaboratorRole } from "@opengame/shared/collaborators";

/**
 * COLLABORATORS (29 Dec 2026): the people a game is made with, beside its one owner, over the
 * creator API and in `opengame collaborators` and `opengame invitations`. The roles and what each
 * allows are one table in @opengame/shared/collaborators; the server decides, and nothing here
 * takes a role from a caller as true. People are named by handle, and no account id is in any of
 * these answers.
 */
export function gameCollaboratorsApiPath(gameId: string, handle?: string): string {
  const all = `/api/v1/games/${encodeURIComponent(gameId)}/collaborators`;
  return handle === undefined ? all : `${all}/${encodeURIComponent(collaboratorHandle(handle))}`;
}
export function accountInvitationsApiPath(gameId?: string): string {
  return gameId === undefined ? "/api/v1/account/invitations" : `/api/v1/account/invitations/${encodeURIComponent(gameId)}`;
}

/** A handle as a person types it, `@fate` or `fate`, as it is compared: no @, lower case. */
export function collaboratorHandle(typed: string): string {
  return typed.trim().replace(/^@/, "").toLowerCase();
}

const role = z.enum(COLLABORATOR_ROLES);
/** What a person is on a game. A word this copy does not know drops the field, never the game. */
export const gameRoleSchema = z.enum(["owner", ...COLLABORATOR_ROLES]);
/** Long enough for any handle with its @, so a refusal names the handle rather than the schema. */
const handle = z.string().min(1).max(64);

/** The body of `POST /api/v1/games/<id>/collaborators`. Read-only unless it says otherwise. */
export const collaboratorInviteRequestSchema = z.strictObject({ handle, role: role.default("read-only" satisfies CollaboratorRole) });
/** The body of `PATCH /api/v1/games/<id>/collaborators/<handle>`. */
export const collaboratorRoleRequestSchema = z.strictObject({ role });
/** The body of `POST /api/v1/account/invitations/<gameId>`. */
export const invitationAnswerRequestSchema = z.strictObject({ accept: z.boolean() });

/** A person credited on a game, as anybody may read them. */
export const gameCreditSchema = z.object({ handle: z.string().min(1), displayName: z.string().nullable() });

export const gameCollaboratorSchema = gameCreditSchema.extend({
  role,
  /** `invited` until they accept. An invitation gives no access and no credit. */
  state: z.enum(["invited", "active"]),
  /** An OpenGame admin, whom only they or OpenGame can change or remove. */
  locked: z.boolean(),
  /** When they accepted, or were invited. */
  since: z.string(),
});
export type GameCollaborator = z.infer<typeof gameCollaboratorSchema>;

export const gameCollaboratorsSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  owner: gameCreditSchema,
  /** In the order they were added, invitations included. */
  collaborators: z.array(gameCollaboratorSchema),
  /** The caller's own role on this game. */
  you: gameRoleSchema,
  /** The most collaborators a game can have beside its owner, invitations counted. */
  max: z.number().int().positive(),
  url: z.string(),
});
export type GameCollaborators = z.infer<typeof gameCollaboratorsSchema>;

/** What `DELETE /api/v1/games/<id>/collaborators/<handle>` answers. */
export const collaboratorRemovedSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  removed: z.string().min(1),
  /** True when the caller took themselves off. */
  left: z.boolean(),
});
export type CollaboratorRemoved = z.infer<typeof collaboratorRemovedSchema>;

export const gameInvitationSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  title: z.string(),
  role,
  /** The handle of whoever sent it; null when that account is gone. */
  by: z.string().nullable(),
});
export type GameInvitation = z.infer<typeof gameInvitationSchema>;
export const accountInvitationsSchema = z.object({ invitations: z.array(gameInvitationSchema) });

/** What answering an invitation came to. */
export const invitationAnsweredSchema = z.object({
  gameId: z.uuid(),
  publicId: z.string().min(1),
  title: z.string(),
  role,
  accepted: z.boolean(),
  url: z.string(),
});
export type InvitationAnswered = z.infer<typeof invitationAnsweredSchema>;
