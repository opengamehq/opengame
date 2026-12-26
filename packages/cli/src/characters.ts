import { join, resolve } from "node:path";
import { z } from "zod";
import { readableBytes } from "./bytes";
import { again, clean, count, NAME, openHost, pageOf, saveAll, type Database, type Flags, type Host, type Wanted } from "./open-database";
import { CliError, type Output } from "./output";

/**
 * `opengame characters`: the OpenGame Game Character Database from a terminal. OpenGame's own
 * original 3D characters, each a rigged GLB with pictures from four sides in two poses, and the
 * animations that play on any of them.
 *
 * The Game UI Database's command (gui.ts) for the other open database, and the same rules, which
 * open-database.ts holds: another host, no account, and what the host says is data. `library`, a
 * person's own saves, is the one action that signs in: its token goes to opengame.io through
 * `Api`, never to the database's host.
 */
const CHARACTERS: Database = { name: "Game Character Database", home: "https://characters.opengame.io", variable: "OPENGAME_CHARACTERS_URL", command: "opengame characters", code: "characters" };
const ACTIONS = ["search", "show", "get", "animations", "types", "library"] as const;
const SEARCH = ["style", "genre", "role", "body", "sort", "limit", "offset"] as const;
const MOVES = ["group", "limit", "offset"] as const;
/** An animation's name, as the host's own file paths spell one. */
const MOVE = /^[a-z0-9][a-z0-9_]*$/;
const POSES = ["t-pose", "a-pose"] as const;
const SIDES = ["front", "left", "back", "right"] as const;
const TYPES = "opengame characters types";
const FIND = "opengame characters search <words>";

const words = z.array(z.string()).optional();
const summary = z.looseObject({ id: z.string().regex(NAME), name: z.string().optional(), art_styles: words, genres: words, roles: words, body_types: words, model: z.unknown(), page: z.string().optional() });
const searchSchema = z.looseObject({ total: z.number(), searched_for: z.string().optional(), offset: z.number().optional(), results: z.array(summary),
  not_understood: z.array(z.looseObject({ field: z.string(), value: z.string(), did_you_mean: z.string().optional() })).optional() });
const animated = z.looseObject({ glb: z.string(), about_bytes: z.number().optional(), animations: z.number().optional() });
const characterSchema = summary.extend({
  model: z.looseObject({ glb: z.string(), bytes: z.number().optional(), triangles: z.number().optional(), bones: z.number().optional() }),
  model_with_animations: animated.optional(),
  fbx: z.looseObject({ zip: z.string(), bytes: z.number().optional() }).optional(),
  small: z.looseObject({ glb: z.string(), bytes: z.number().optional(), with_animations: animated.optional() }).optional(),
  pictures: z.record(z.string(), z.record(z.string(), z.looseObject({ image: z.string() }))), note: z.string().optional(), license: z.string().optional(),
});
const animation = z.looseObject({ id: z.string().regex(MOVE), name: z.string().optional(), group: z.string().optional(), loops: z.boolean().optional(), seconds: z.number().optional(), glb: z.string(), fbx: z.string().optional() });
const animationsSchema = z.looseObject({ total: z.number(), offset: z.number().optional(), groups: words, results: z.array(animation) });
const facet = z.array(z.looseObject({ key: z.string(), label: z.string().optional(), characters: z.number().optional() }));
const typesSchema = z.looseObject({ characters: z.number(), animations: z.number(), style: facet, genre: facet, role: facet, body: facet, sorts: words });
const librarySchema = z.looseObject({ saves: z.array(z.looseObject({ character: z.string().regex(NAME), name: z.string().nullish() })) });

function query(args: string[], flags: Flags, filters: readonly string[]): string {
  const params = new URLSearchParams();
  if (args.length) params.set("q", args.join(" "));
  for (const name of filters) if (typeof flags[name] === "string") params.set(name, flags[name]);
  if (flags.istra === true) params.set("istra", "1");
  const text = params.toString();
  return text ? `?${text}` : "";
}

const looks = (one: z.infer<typeof summary>) => [one.art_styles?.[0], one.roles?.[0], one.genres?.[0]].map(clean).filter(Boolean).join(", ");

function nameOf(raw: string | undefined, action: "show" | "get"): string {
  const name = raw?.toLowerCase() ?? "";
  if (!NAME.test(name)) throw new CliError("arguments", `Name the character by its slug, as in ${CHARACTERS.command} ${action} istra-flint-of-observatory. Find one with ${FIND}.`, undefined, { next: `${CHARACTERS.command} search` });
  return name;
}
const readOne = (host: Host, name: string) => host.json(`/v1/characters/${name}`, characterSchema, () => new CliError("characters_not_found", `The Game Character Database has no character named ${name}. Find one with ${FIND}.`, undefined, { next: `${CHARACTERS.command} search` }));

/** The path of an address the host gave, when it is the very file asked for: an answer cannot send a download somewhere else, or save one character's file as another's. */
function pathOf(host: Host, address: string, shape: string): string {
  let path = "";
  try { path = new URL(address).pathname; } catch { /* refused below */ }
  if (!new RegExp(`^${shape}$`).test(path)) throw host.unreadable();
  return path;
}

/** `get`: the model, its eight pictures and any animations asked for, in one folder. `?via=cli` is how the host knows a file left through this CLI. */
async function get(host: Host, args: string[], flags: Flags, output: Output) {
  if (args.length > 1) throw new CliError("arguments", `${CHARACTERS.command} get takes one character.`, undefined, { next: `${CHARACTERS.command} --help` });
  const name = nameOf(args[0], "get");
  const moves = typeof flags.animation === "string" ? [...new Set(flags.animation.split(",").map((one) => one.trim().toLowerCase()).filter(Boolean))] : [];
  const odd = moves.find((one) => !MOVE.test(one));
  const noMove = (move: string) => new CliError("characters_not_found", `There is no animation named ${clean(move)}. Find one with ${CHARACTERS.command} animations <words>.`, undefined, { next: `${CHARACTERS.command} animations` });
  if (odd !== undefined) throw noMove(odd);
  const [character, ...animations] = await Promise.all([readOne(host, name), ...moves.map((move) => host.json(`/v1/animations/${move}`, animation, () => noMove(move)))] as const);
  const directory = resolve(typeof flags.out === "string" ? flags.out : name);
  const want = (file: string, path: string, what: "model" | "picture" | "archive" | "fbx", said: string) => ({ row: { name: file, file: join(directory, file), address: `${host.origin}${path}`, bytes: 0 }, what, fetch: () => host.file(`${path}?via=cli`, said, what) });
  /* The plain file unless somebody asks for another: it opens everywhere, and the small one only where a
     loader reads Draco and WebP, which is not Unity, Unreal or Godot. */
  const [fbx, small] = [flags.fbx === true, flags.small === true];
  if (fbx && (small || flags.animated === true)) throw new CliError("arguments", `--fbx is a file of its own, with no animations inside. Take it without ${small ? "--small" : "--animated"}, and add moves with --animation.`, undefined, { next: `${CHARACTERS.command} get ${name} --fbx` });
  const none = (what: string, instead: string) => new CliError("characters_not_found", `The Game Character Database has no ${what} of ${name} yet. ${instead}`, undefined, { next: `${CHARACTERS.command} show ${name}` });
  if (fbx && !character.fbx) throw none("FBX", "Save the GLB without --fbx, and Blender turns it into one.");
  if (small && !character.small) throw none("separate small copy", "Save the model without --small.");
  const model = small ? { glb: character.small!.glb, animated: character.small!.with_animations } : { glb: character.model.glb, animated: character.model_with_animations };
  const inside = flags.animated === true ? model.animated : undefined;
  if (flags.animated === true && !inside) throw new CliError("characters_not_found", `The Game Character Database has no copy of ${name} with the animations inside. Save the model and the moves you want with --animation instead.`, undefined, { next: `${CHARACTERS.command} animations` });
  const suffix = small ? "-small" : "";
  const body = fbx ? want(`${name}-fbx.zip`, pathOf(host, character.fbx!.zip, `/f/${name}\\.[0-9a-f]+\\.zip`), "archive", `the FBX of ${name}`)
    : inside ? want(`${name}-animated${suffix}.glb`, pathOf(host, inside.glb, `/[mp]/${name}/animated\\.[0-9a-f]+\\.[0-9a-f]+\\.glb`), "model", `the model of ${name} with its animations`)
    : want(`${name}${suffix}.glb`, pathOf(host, model.glb, `/[mp]/${name}\\.[0-9a-f]+\\.glb`), "model", `the model of ${name}`);
  const pictures = flags["model-only"] === true ? [] : POSES.flatMap((pose) => SIDES.map((side) => want(`${pose}-${side}.webp`, pathOf(host, character.pictures[pose]?.[side]?.image ?? "", `/i/${name}/${pose[0]}-${side}\\.[0-9a-f]+\\.2048\\.webp`), "picture", `the ${side} view of ${name}`)));
  const clips = animations.map((one) => {
    if (!fbx) return want(`animation-${one.id}.glb`, pathOf(host, one.glb, `/a/${one.id}\\.[0-9a-f]+\\.glb`), "model", `the animation ${one.id}`);
    if (!one.fbx) throw new CliError("characters_not_found", `The Game Character Database has no FBX of the animation ${one.id} yet.`, undefined, { next: `${CHARACTERS.command} animations` });
    return want(`animation-${one.id}.fbx`, pathOf(host, one.fbx, `/a/${one.id}\\.[0-9a-f]+\\.fbx`), "fbx", `the animation ${one.id} as FBX`);
  });
  const files: (Wanted & { row: { address: string } })[] = [body, ...pictures, ...clips];
  const title = clean(character.name) || name;
  const parts = [inside ? `the model with ${inside.animations === undefined ? "every animation" : count(inside.animations, "animation")} inside` : fbx ? "the FBX" : small ? "the small model" : "the model", pictures.length ? count(pictures.length, "picture") : "", clips.length ? count(clips.length, "animation") : ""].filter(Boolean);
  const said = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]!;
  const bytes = await saveAll(CHARACTERS, directory, files, `${said} of ${title}`, output);
  const rows = files.map((each) => each.row);
  const width = Math.max(...rows.map((row) => row.name.length));
  const notes = [clean(character.note), clean(character.license)].filter(Boolean);
  output.emit({ type: "result", command: "characters", data: { id: name, name: title, directory, files: rows, bytes, note: clean(character.note) || null, license: clean(character.license) || null,
    message: [`Saved ${said} of ${title} to ${directory}, ${readableBytes(bytes)} in all:`, ...rows.map((row) => `  ${row.name.padEnd(width)}  ${readableBytes(row.bytes)}`), ...(notes.length ? ["", ...notes] : [])].join("\n") } });
}

async function search(host: Host, args: string[], flags: Flags, output: Output) {
  const found = await host.json(`/v1/characters${query(args, flags, SEARCH)}`, searchSchema);
  const rows = found.results.map((one) => `${clean(one.name) || one.id} (${one.id})${looks(one) ? `  ${looks(one)}` : ""}`);
  const command = `${again(`${CHARACTERS.command} search`, args, flags, SEARCH)}${flags.istra === true ? " --istra" : ""}`;
  const at = pageOf(found.results.length, found.total, found.offset, ["character", "characters"], command);
  const last = found.results.length ? `${at.which} that matched.${at.next} Save one with ${CHARACTERS.command} get <slug>, the name in brackets.`
    : found.total ? `No characters past ${found.offset ?? 0}: ${count(found.total, "character")} matched. Ask from an earlier --offset.`
    : `No characters matched. Run ${TYPES} to see every value the filters take.`;
  const unread = found.not_understood?.length ? [`Not understood, and left out of the search: ${found.not_understood.map((one) => `${clean(one.field)} ${clean(one.value)}${one.did_you_mean ? ` (did you mean ${clean(one.did_you_mean)}?)` : ""}`).join(", ")}. ${TYPES} lists every value.`] : [];
  output.emit({ type: "result", command: "characters", data: { ...found, message: [...(found.searched_for ? [`Showing results for ${clean(found.searched_for)}.`] : []), ...rows, ...unread, last].join("\n") } });
}

async function show(host: Host, args: string[], output: Output) {
  if (args.length > 1) throw new CliError("arguments", `${CHARACTERS.command} show takes one character.`, undefined, { next: `${CHARACTERS.command} --help` });
  const name = nameOf(args[0], "show");
  const one = await readOne(host, name);
  const { model } = one;
  const facts = [model.triangles === undefined ? "" : `${model.triangles.toLocaleString("en-US")} triangles`, model.bones === undefined ? "" : count(model.bones, "bone"), model.bytes === undefined ? "" : readableBytes(model.bytes)].filter(Boolean).join(", ");
  const pictures = POSES.flatMap((pose) => SIDES.map((side) => `  ${`${pose} ${side}`.padEnd(12)}  ${clean(one.pictures[pose]?.[side]?.image)}`));
  output.emit({ type: "result", command: "characters", data: { ...one, next: `${CHARACTERS.command} get ${name}`, message: [
    `${clean(one.name) || name} (${name})${looks(one) ? `. ${looks(one)}` : ""}.`, `Model${facts ? ` (${facts})` : ""}  ${clean(model.glb)}`, ...pictures, ...(one.page ? [`Page  ${clean(one.page)}`] : []),
    ...(one.model_with_animations ? [`With ${one.model_with_animations.animations ?? "all"} animations inside${one.model_with_animations.about_bytes === undefined ? "" : ` (about ${readableBytes(one.model_with_animations.about_bytes)})`}  ${clean(one.model_with_animations.glb)}`] : []),
    ...(one.fbx ? [`FBX for Unity and Unreal${one.fbx.bytes === undefined ? "" : ` (${readableBytes(one.fbx.bytes)})`}  ${clean(one.fbx.zip)}`] : []),
    ...(one.small ? [`Small, for a web page with Draco and WebP support${one.small.bytes === undefined ? "" : ` (${readableBytes(one.small.bytes)})`}  ${clean(one.small.glb)}`] : []),
    `Save it all with ${CHARACTERS.command} get ${name}, or the model alone with --model-only. ${one.model_with_animations ? "Use --animated for the model with every animation inside. " : ""}${one.fbx ? "Use --fbx for Unity and Unreal. " : ""}Add --animation <name> for a move, from ${CHARACTERS.command} animations.`].join("\n") } });
}

async function animations(host: Host, args: string[], flags: Flags, output: Output) {
  const found = await host.json(`/v1/animations${query(args, flags, MOVES)}`, animationsSchema);
  const rows = found.results.map((one) => `${clean(one.name) || one.id} (${one.id})  ${[clean(one.group), typeof one.seconds === "number" ? `${one.seconds} seconds` : "", one.loops ? "loops" : ""].filter(Boolean).join(", ")}`.trimEnd());
  const at = pageOf(found.results.length, found.total, found.offset, ["animation", "animations"], again(`${CHARACTERS.command} animations`, args, flags, MOVES));
  const last = found.results.length ? `${at.which} that matched.${at.next} Save one beside a character with ${CHARACTERS.command} get <slug> --animation <name>, the name in brackets.`
    : `No animations matched. The groups are: ${(found.groups ?? []).map(clean).join(", ")}.`;
  output.emit({ type: "result", command: "characters", data: { ...found, message: [...rows, last].join("\n") } });
}

async function types(host: Host, args: string[], output: Output) {
  if (args.length) throw new CliError("arguments", `${TYPES} takes no arguments.`, undefined, { next: TYPES });
  const found = await host.json("/v1/types", typesSchema);
  const lists = (["style", "genre", "role", "body"] as const).flatMap((flag) => {
    const width = Math.max(...found[flag].map((one) => clean(one.key).length), 0), wide = Math.max(...found[flag].map((one) => clean(one.label).length), 0);
    return ["", `--${flag}`, ...found[flag].map((one) => `  ${clean(one.key).padEnd(width)}  ${clean(one.label).padEnd(wide)}  ${one.characters === undefined ? "" : count(one.characters, "character")}`.trimEnd())];
  });
  output.emit({ type: "result", command: "characters", data: { ...found, message: [`${count(found.characters, "character")}, ${count(found.animations, "animation")}. Each list is what one flag of ${CHARACTERS.command} search takes. Several values separated by commas match any of them.`, ...lists, "", "--sort", `  ${(found.sorts ?? []).map(clean).join(", ")}`].join("\n") } });
}

/** The characters this account saved on opengame.io/gcd. gui.ts's `library` says why the token goes to opengame.io alone. */
async function library(args: string[], flags: Flags, output: Output) {
  if (args.length) throw new CliError("arguments", `${CHARACTERS.command} library takes no arguments.`, undefined, { next: `${CHARACTERS.command} library` });
  const [{ activeToken }, { Api, ApiError }] = await Promise.all([import("./credentials"), import("./http")]);
  const api = new Api();
  try {
    const active = await activeToken(api.origin, Boolean(flags["token-stdin"]));
    if (!active) throw new CliError("not_signed_in", "Your library is the characters you saved on opengame.io/gcd, kept with your OpenGame account. Run opengame login, then run this again.", 3, { next: "opengame login" });
    api.tokenSource = active.source;
    const answer = await api.json("/api/v1/characters/library", { token: active.token }).catch((error: unknown) => {
      /* A server from before this route answers the API's catch-all 404. */
      if (error instanceof ApiError && error.code === "api_unavailable") throw new CliError("library_unavailable", `This OpenGame server cannot read your saved characters from the CLI yet. They are on the website: ${api.origin}/gcd?library=1`, 5, { retry: "after-fix" });
      throw error;
    });
    const parsed = librarySchema.safeParse(answer);
    if (!parsed.success) throw new CliError("invalid_response", "OpenGame sent a library this CLI could not read. Update the CLI with opengame upgrade, or try again later.", 5, { next: "opengame upgrade" });
    const { saves } = parsed.data;
    const last = saves.length ? `${count(saves.length, "character")} saved. Save one's files with ${CHARACTERS.command} get <slug>, the name in brackets.` : "Your library is empty. Press the bookmark on a character at opengame.io/gcd and it is kept here.";
    output.emit({ type: "result", command: "characters", data: { saves, characters: saves.length, message: [...saves.map((save) => `${clean(save.name) || save.character} (${save.character})`), last].join("\n") } });
  } finally { await api.close(); }
}

export async function charactersCommand(action: string | undefined, args: string[], flags: Flags, output: Output) {
  if (!(ACTIONS as readonly string[]).includes(action ?? "")) {
    throw new CliError("arguments", `${action ? `${CHARACTERS.command} has no ${clean(action)}. ` : ""}Choose one of ${ACTIONS.join(", ")}, as in ${CHARACTERS.command} search knight.`, undefined, { next: `${CHARACTERS.command} --help` });
  }
  if (action === "library") return library(args, flags, output);
  const host = openHost(CHARACTERS);
  try {
    if (action === "search") await search(host, args, flags, output);
    else if (action === "show") await show(host, args, output);
    else if (action === "animations") await animations(host, args, flags, output);
    else if (action === "types") await types(host, args, output);
    else await get(host, args, flags, output);
  } finally { await host.close(); }
}
