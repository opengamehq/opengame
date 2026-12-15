/* Its own subpath (@opengame/shared/poll-backoff), not the package root: the root is what the
   Workers import, and a file there joins every Worker's deployment inputs. */

/**
 * How long a status poller waits before its next read: the CLI's deploy watch and review
 * follow, the deployment page and the game workspace.
 *
 * Each of them used a fixed interval, two seconds for a deploy and fifteen for a review, so a
 * watcher asked as often in its fifth minute as in its first, and every watcher that an outage
 * or a deploy of the site interrupted came back on the same beat. The Jam 1 deadline plans for
 * ten deploys a minute and bursts of fifty, each with a terminal or a tab or both following it.
 *
 * So a quiet poller's nominal wait doubles after each read that changed nothing, up to `capMs`,
 * and every wait is spread from its nominal length to half as long again: the longest is
 * `capMs` and a half, 22.5 s at deployProgress.pollMaxMs. Never shorter, so no
 * poller asks sooner than it did with its fixed interval (an older server's watch is paced at
 * pollIntervalMs at least, and a test holds the CLI to that), and two pollers that start
 * together drift apart within a few reads. A read that changes something starts again at
 * step 0: the caller owns the step.
 */
export function pollDelayMs(baseMs: number, step: number, capMs: number, random: () => number = Math.random): number {
  const nominal = Math.min(capMs, baseMs * 2 ** Math.min(Math.max(0, Math.floor(step)), 30));
  return Math.round(nominal * (1 + 0.5 * random()));
}

/**
 * The wait a server asked for with Retry-After, in milliseconds, never shorter than the poller's
 * own `fallbackMs` and never past `deadline`. A server that says how long to stay away knows its
 * own load better than any client's schedule, so it wins whenever it asks for longer.
 */
export function retryWaitMs(retryAfterSeconds: number | null | undefined, fallbackMs: number, now: number, deadline: number): number {
  const asked = typeof retryAfterSeconds === "number" && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : 0;
  return Math.max(0, Math.min(Math.max(asked, fallbackMs), deadline - now));
}
