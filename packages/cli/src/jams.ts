import { eventListSchema, jamFormSchema, jamStateLabel, jamSummarySchema, whenPacific, type JamSummary } from "@opengame/protocol";
import { activeToken } from "./credentials";
import { eventLines, eventListLines, readEvent } from "./events";
import { Api, ApiError } from "./http";
import { CliError, Output, terminalText } from "./output";

type Flags = Record<string, string | boolean>;

/**
 * `opengame jams` lists the jams, their tracks and the rules link. `opengame jams <slug>`
 * prints that jam's form: every flag `opengame publish` takes for it and the values each
 * accepts, which is what an agent needs to enter a game without a person at the keyboard.
 * A deploy goes to review by itself, and the jam is entered when the release that passed is
 * published (16 Nov 2026), so the form ends on publish, not on submit, which this printed
 * until the creator walkthrough of 18 Nov 2026 found it.
 *
 * Since 0.13.40, jams and fests together: a server that sends `events` is listed from them, open
 * first, then the ones about to start by name and date alone, then the closed ones, and
 * `opengame jams <key>` shows one event in full. A server from before answers as it always did,
 * and so does a name no event answers to.
 */
export async function jamsCommand(slug: string | undefined, flags: Flags, output: Output) {
  const api = new Api();
  try {
    // The same resolution deploy uses, so a refused token is named by where it came from.
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
    const token = active.token;
    api.tokenSource = active.source;
    if (slug === undefined) {
      const raw = await api.json("/api/v1/jams", { token });
      const jams = jamSummarySchema.array().parse(raw.jams);
      const listed = "events" in raw ? eventListSchema.safeParse(raw) : null;
      if (listed?.success) {
        const { events, teasers } = listed.data;
        output.emit({ type: "result", command: "jams", data: { jams, events, teasers, message: eventListLines(events, teasers).join("\n") } });
        return;
      }
      /* The deadline is the one number somebody plans around, and it was only in the JSON.
         Sponsor keys are --sponsor values, not --track values, so they are listed apart. */
      const lines = jams.length ? jams.flatMap(jam => [
        `${jam.name} (${jam.slug})  ${window(jam)}`,
        `  Genre tracks    ${jam.tracks.filter(t => t.kind === "theme").map(t => t.key).join(", ") || "none"}`,
        ...(jam.tracks.some(t => t.kind === "sponsor") ? [`  Sponsor tracks  ${jam.tracks.filter(t => t.kind === "sponsor").map(t => t.key).join(", ")}`] : []),
        `  Rules           ${jam.rulesUrl}`,
      ]) : ["There are no jams right now. A deploy goes to review by itself, and opengame publish puts it live once it passes."];
      output.emit({ type: "result", command: "jams", data: { jams, message: lines.map(terminalText).join("\n") } });
      return;
    }
    if (!/^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/i.test(slug)) throw new CliError("invalid_jam", "Use a jam's or fest's short name from opengame jams.", undefined, { next: "opengame jams" });
    try {
      const event = await readEvent(api, token, slug.toLowerCase());
      /* A jam that keeps its own form still answers it as `data.form`, which scripts written before
         0.13.40 read. A fest has none. */
      const form = event.kind === "jam" ? await jamForm(api, token, slug.toLowerCase()) : null;
      output.emit({ type: "result", command: "jams", data: { event, ...(form ? { form } : {}), message: eventLines(event).join("\n") } });
      return;
    } catch (error) {
      if (!(error instanceof CliError) || (error.code !== "event_not_found" && error.code !== "events_unavailable")) throw error;
      // Too long for a jam's form, so there is no older answer to fall back to.
      if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/i.test(slug)) throw error;
    }
    let raw;
    try { raw = await api.json(`/api/v1/jams/${slug.toLowerCase()}/form`, { token }); }
    catch (error) {
      if (error instanceof ApiError && error.status === 404) throw new CliError("jam_not_found", "There is no jam with that name. Run opengame jams to see the open ones.", undefined, { next: "opengame jams" });
      throw error;
    }
    const form = jamFormSchema.parse(raw.form);
    const lines = [
      `${form.jam.name}  ${window(form.jam)}. Rules: ${form.jam.rulesUrl}`,
      "",
      `${form.track.flag} (one, required)`, ...form.track.options.map(o => `  ${o.value.padEnd(24)} ${o.label}`),
      "", `${form.models.flag} (comma separated, at least ${form.models.min})`, ...form.models.options.map(o => `  ${o.value.padEnd(24)} ${o.label}${o.provider && o.provider !== o.label ? `, ${o.provider}` : ""}`),
      "", `${form.sponsors.flag} (comma separated, optional; each needs a model from its sponsor, and --sponsor-email with your account there)`,
      /* A track that asks for a post on X (Meshy's, 26 Nov 2026) says so on its own row, with
         the flag, since publish is refused without it and nothing else here would say why. */
      ...form.sponsors.options.flatMap(o => [`  ${o.value.padEnd(24)} ${o.label}. --sponsor-email ${o.value}=you@example.com`,
        ...(o.xPostRequired ? [`  ${"".padEnd(24)} Needs a post on X about the game: --sponsor-post ${o.value}=https://x.com/you/status/123`] : [])]),
      "", "Deploy the game, and once it passes review enter it with:",
      "opengame publish --track <key> --models <keys>",
    ];
    output.emit({ type: "result", command: "jams", data: { form, message: lines.map(terminalText).join("\n") } });
  } finally { await api.close(); }
}

async function jamForm(api: Api, token: string, slug: string) {
  let raw: Record<string, unknown>;
  try { raw = await api.json(`/api/v1/jams/${slug}/form`, { token }); }
  catch (error) {
    // It has none, or this account never enters one. Anything else ends the command, as it always did.
    if (error instanceof ApiError && (error.status === 404 || error.code === "team_not_in_jam")) return null;
    throw error;
  }
  return jamFormSchema.parse(raw.form);
}

/** Open until when, or what the jam is doing instead, in the jam pages' own words. */
function window(jam: Pick<JamSummary, "acceptingEntries" | "state" | "startsAt" | "endsAt">): string {
  if (jam.acceptingEntries) return jam.endsAt ? `Open until ${whenPacific(jam.endsAt)}` : "Open for entries";
  /* Before kickoff the row's state is already `open`, so its label would read "past its
     deadline" for a jam that has not started. apps/web's entries page answers the same case
     with the date, and so does this. */
  const beforeKickoff = jam.state === "open" && jam.startsAt !== null && Date.parse(jam.startsAt) > Date.now();
  if ((jam.state === "upcoming" || beforeKickoff) && jam.startsAt) return `Opens ${whenPacific(jam.startsAt)}`;
  const label = jamStateLabel(jam.state);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
