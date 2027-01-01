import { allowanceMeterSchema, DEPLOY_TIER_NAMES, deployTierNeed, deployTierSchema, utcInstant, type AllowanceMeter, type DeployTierWire } from "@opengame/protocol";
import { Api } from "./http";
import { activeToken } from "./credentials";
import { readBootstrap } from "./bootstrap";
import { CliError, type Output } from "./output";
import { readableBytes } from "./bytes";

export type AccountAllowance = Record<string, AllowanceMeter & { remaining: number | null }>;
export function accountAllowance(value: unknown): AccountAllowance {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([name, item]) => {
    const parsed = allowanceMeterSchema.safeParse(item);
    if (!parsed.success) return [];
    const row = parsed.data;
    return [[name, { ...row, remaining: row.max === null ? null : Math.max(0, row.max - row.used) }]];
  }));
}

// deploysPerDay is today's daily meter (20261105180200); scanBytesPerDay is the one it
// replaced, kept so a CLI still reads a server from before it.
const labels: Record<string, string> = { deploysPerHour: "Deploys this hour", deploysPerDay: "Deploys in the last 24 hours", previewsPerDay: "Private previews in the last 24 hours", scanBytesPerDay: "Uploads scanned in the last 24 hours",
  heldBytes: "Storage", submissionsPerDay: "Submissions today (UTC)", playtestsPerDay: "Playtests in the last 24 hours", activeEntries: "Active jam entries",
  /* Game page media's daily checks across all the account's games (limits.json gallery.daily),
     from a server since 2 Dec 2026; an older one sends neither and nothing is printed. */
  mediaVideoChecksPerDay: "Video checks for game pages today (UTC)", mediaImageChecksPerDay: "Image checks for game pages today (UTC)" };

/* The two byte meters printed as 5368709120 of 5368709120 on the first walk a person
   took through this command (14 Oct 2026), and the reset as a raw ISO stamp. The JSON
   result keeps the exact numbers; only the sentence a person reads is rounded. */
const byteMeters = new Set(["heldBytes", "scanBytesPerDay"]);

export function allowanceLines(allowance: AccountAllowance): string[] {
  return Object.entries(allowance).map(([name, row]) => {
    const label = name === "activeEntries" && row.jamName ? `Active entries in ${row.jamName}` : labels[name] ?? name;
    const amount = byteMeters.has(name) ? readableBytes : (n: number) => String(n);
    if (row.max === null) return `${label}: ${amount(row.used)} used`;
    return `${label}: ${amount(row.remaining ?? 0)} of ${amount(row.max)} left${row.resetsAt ? `, more from ${utcInstant(row.resetsAt)}` : ""}`;
  });
}

/** Which deploy tier the account is in, and what the next one still asks. Nothing from a server
 *  before 1 Jan 2027, or for an account with no daily limit. */
export function tierLines(tier: DeployTierWire | null | undefined): string[] {
  if (!tier) return [];
  const own = `Deploy tier: ${DEPLOY_TIER_NAMES[tier.tier]}, ${tier.perDay} deploys in any 24 hours`;
  if (!tier.next) return [own];
  const left = tier.next.needs.filter(need => !need.met).map(deployTierNeed);
  return [own, `${DEPLOY_TIER_NAMES[tier.next.tier]} gets ${tier.next.perDay}. Still to do: ${left.map(need => `${need.label} (${need.progress})`).join("; ")}`];
}

/** The bundle half of "bundle limits and your allowance", which the human output left out. */
export function bundleLine(bundle: unknown): string | null {
  const { archiveBytesMax, fileCountMax, uncompressedBytesMax } = (bundle ?? {}) as Record<string, unknown>;
  if (typeof archiveBytesMax !== "number" || typeof fileCountMax !== "number") return null;
  const unpacked = typeof uncompressedBytesMax === "number" ? `, ${readableBytes(uncompressedBytesMax)} unpacked` : "";
  return `Each build: up to ${readableBytes(archiveBytesMax)} uploaded${unpacked}, ${fileCountMax} files`;
}

export async function showAllowance(api: Api, token: string, output: Output) {
  // Older servers and temporary usage outages must not hide an operation's result.
  const data = await readBootstrap(api, token, "limits").catch(() => null);
  const allowance = accountAllowance(data?.usage);
  if (!Object.keys(allowance).length) return;
  output.emit({ type: "notice", code: "account_allowance", allowance,
    message: `Account usage: ${allowanceLines(allowance).join("; ")}.` });
}

export async function limitsCommand(flags: Record<string, string | boolean>, output: Output) {
  const api = new Api();
  try {
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Run opengame login to read your current allowance.", 3, { next: "opengame login" });
    api.tokenSource = active.source;
    const data = await readBootstrap(api, active.token, "limits");
    const allowance = accountAllowance(data.usage);
    // Parsed here too: a server without the bootstrap route answers through the older one, unchecked.
    const tier = deployTierSchema.safeParse(data.deployTier).data ?? null;
    output.emit({ type: "result", command: "limits", data: { bundle: data.bundle, allowance, deployTier: tier,
      message: [bundleLine(data.bundle), ...tierLines(tier), ...(Object.keys(allowance).length ? allowanceLines(allowance) : ["Your account allowance was not in the server's answer, so only the build limits are shown."])]
        .filter(Boolean).join("\n") } });
  } finally { await api.close(); }
}
