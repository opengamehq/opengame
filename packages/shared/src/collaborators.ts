import { COLLABORATORS } from "./limits-browser";

/**
 * The three strengths of collaborator on a game, and what each may do. One table, read by the
 * site, the API, the CLI and the console (29 Dec 2026). The database keeps the word
 * (`game_collaborators.role`) and decides one power for itself, a deploy
 * (private.deploys_on_behalf, 20261229220001), which an admin alone has here too.
 *
 * The owner is not in the table: they may do everything, including the things nobody else ever
 * may, which are deleting the game, changing who can find it, entering it in an event and giving
 * it away.
 */
export const COLLABORATOR_ROLES = ["read-only", "editor", "admin"] as const;
export type CollaboratorRole = (typeof COLLABORATOR_ROLES)[number];
/** What a person is on a game: its owner, or a collaborator in one of the three roles. */
export type GameRole = "owner" | CollaboratorRole;

export type GamePower =
  /** Analytics, tracked links, releases, updates and who else is on the game. */
  | "read"
  /** The tagline, the description and the Updates tab. */
  | "words"
  /** The title, the page's pictures and videos, models, banner style, tracked links and related games. */
  | "page"
  /** Shipping a new build. */
  | "deploy"
  /** Inviting, changing and removing collaborators. */
  | "people"
  /** Delete, listing, events: the owner's alone. */
  | "own";

const POWERS: Record<GameRole, readonly GamePower[]> = {
  "read-only": ["read"],
  editor: ["read", "words"],
  admin: ["read", "words", "page", "deploy", "people"],
  owner: ["read", "words", "page", "deploy", "people", "own"],
};

export function may(role: GameRole | null | undefined, power: GamePower): boolean {
  return role != null && POWERS[role].includes(power);
}

export function isCollaboratorRole(value: unknown): value is CollaboratorRole {
  return (COLLABORATOR_ROLES as readonly unknown[]).includes(value);
}

/** The role as a person reads it, and the one line that says what it allows. */
export const COLLABORATOR_ROLE_WORDS: Record<CollaboratorRole, { label: string; can: string }> = {
  "read-only": { label: "Read-only", can: "Credited on the game. Can see its analytics and links." },
  editor: { label: "Editor", can: "Credited on the game. Can see its analytics, and edit its tagline, description and updates." },
  admin: { label: "Admin", can: "Credited on the game. Can ship new versions, edit its whole page, and choose its collaborators." },
};

/** Names as a credit reads them, the owner's first: "@bloo", "@bloo and @fate", and past two
 *  "@bloo, @fate and 3 others" (29 Dec 2026, "show the first two usernames plus X others").
 *  The site and the console both print this one. */
export function creditedLine(names: readonly string[]): string {
  const named = names.slice(0, COLLABORATORS.namesShown), others = names.length - named.length;
  return others > 0 ? `${named.join(", ")} and ${others} ${others === 1 ? "other" : "others"}` : named.join(" and ");
}

/** A role with the article it takes in a sentence: "an admin", "a read-only collaborator". */
export function roleInSentence(role: CollaboratorRole): string {
  return role === "read-only" ? "a read-only collaborator" : `an ${role}`;
}
