import { COLLABORATOR_ROLE_WORDS, type GameRole } from "@opengame/shared/collaborators";

/** A role as the website writes it, apart from collaborators.ts so that listing games does not load it. */
export function roleLabel(role: GameRole): string {
  return role === "owner" ? "Owner" : COLLABORATOR_ROLE_WORDS[role].label;
}
