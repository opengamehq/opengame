import { z } from "./zod";

/** How many deploys a day an account has, and what the next tier asks (since 1 Jan 2027). */
export const deployTierNameSchema = z.enum(["new", "creator", "experienced"]);
export const deployTierSchema = z.object({
  tier: deployTierNameSchema,
  perDay: z.number().int().positive(),
  /** `earned` by what the account has shipped, by its `role`, or set by the `staff`. */
  source: z.enum(["earned", "role", "staff"]),
  /** The next tier and each thing it asks; null at the highest, and when the team set the tier. */
  next: z.object({ tier: deployTierNameSchema, perDay: z.number().int().positive(), needs: z.array(z.object({
    key: z.enum(["live_games", "days_published", "clean_deploys", "audience", "standing"]),
    have: z.number().int().min(0), need: z.number().int().min(0), met: z.boolean(),
    /** For `audience`: the live games that stand in for the players. */
    games: z.number().int().min(0).optional(), gamesNeed: z.number().int().min(0).optional(),
  })) }).nullable(),
});
export type DeployTierWire = z.infer<typeof deployTierSchema>;

type Need = NonNullable<DeployTierWire["next"]>["needs"][number];
export type DeployTierName = DeployTierWire["tier"];
export const DEPLOY_TIER_NAMES: Record<DeployTierName, string> = { new: "New", creator: "Creator", experienced: "Experienced" };
export type DeployTierNeedLine = { key: Need["key"]; label: string; progress: string; met: boolean };

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One thing the next tier asks: what it is, and where the account stands. The site's limits
 *  page and `opengame limits` both print this, so the two never word a bar differently. */
export function deployTierNeed(need: Need): DeployTierNeedLine {
  const row = { key: need.key, met: need.met };
  const counted = need.met ? "Done" : `${need.have} of ${need.need}`;
  switch (need.key) {
    case "live_games": return { ...row, label: need.need === 1 ? "Publish your first game" : `Have ${need.need} live games`, progress: counted };
    case "days_published": return { ...row, label: `${many(need.need, "day")} since your first game went live`, progress: counted };
    case "clean_deploys": return { ...row, label: `${need.need} different builds that passed the checks`, progress: counted };
    case "audience": return { ...row, label: `${many(need.need, "different player")}, or ${many(need.gamesNeed ?? 0, "live game")}`,
      progress: need.met ? "Done" : `${many(need.have, "player")}, ${many(need.games ?? 0, "game")}` };
    case "standing": return { ...row, label: "No copyright strike or publishing pause", progress: "Not yet" };
  }
}
