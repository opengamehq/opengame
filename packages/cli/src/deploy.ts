import { spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rm, unlink } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { LargeAssetAllowance } from "@opengame/shared/large-assets";
import { LIMITS, compiledCredentialPatterns, tidiedOrNull, tidyDescription, tidyTitle } from "@opengame/shared";
import { pollDelayMs, retryWaitMs } from "@opengame/shared/poll-backoff";
import { ERRORS, DEAD_UPLOAD_CODES, LISTING, OPERATION_STATUS, RELEASE_STATUS, SUBMISSION_OPEN, findingLabel, submissionStatus, operationNext, operationOutcome, creatorGamePath, deploymentPath, withoutCover,
  incrementalArchiveBytes, type CreatorGame, type GameManifest, type OperationSummary, type RepairFinding, type Submission, PLACEHOLDER_DESCRIPTION } from "@opengame/protocol";
import { terminalDeploymentChecklist } from "./deployment-progress";
import { operation, terminal, remember, readSavedOperation } from "./operation";
import { readGame, refuseRemoved } from "./games";
import { emitReview, followReview, readSubmission, reviewLine, sendAgain } from "./submit";
import { publishAgain, publishAnswers, publishGame, publishUnlisted, unlistedAlone } from "./publish";
import { EVENT_FLAGS, afterPublish, checkEntry, eventFlag, folderGenre, folderKind, sameCommand, withEntry, enterNow, entryCommand, type ReadyEntry } from "./events";
import { authCommand } from "./auth";
import { readBootstrap } from "./bootstrap";
import { Api, ApiError, UploadInterrupted, uploadRetryPauseMs } from "./http";
import { activeToken } from "./credentials";
import { collectFiles, loadManifest, outputFolder, replaceFile, windowsFolder } from "./files";
import { archiveDigest, createArchive, readArchiveRange, type PackedArchive } from "./archive";
import { lockfileInstall, missingDependencies, readBuildPackage, siteFramework, type SiteFramework } from "./build-output";
import { ensureProjectIgnored, ensureDeployManifest, kindPhrase, provisionalFields } from "./init";
import { readProject, resumesSavedDeploy, savedSubmit, updateProject, validKey, withProject, type DeployRefusal, type Project } from "./project";
import { agentMode, CliError, Output, terminalText } from "./output";
import { ask, askLines } from "./prompt";
import { boundedNotes, boundedTitle, notesFlag, titleFlag } from "./update-words";
import { EXIT } from "@opengame/protocol";
import { CLI_VERSION, olderThan } from "./version";
import type { PackagingReceipt } from "./packaging-receipt";
import { showAllowance } from "./allowance";
import { syncAchievements } from "./achievements";
import { linkFromManifest, manifestRelated } from "./related";
import { filesFromArchive, uploadMissingFiles, waitOutLimit } from "./incremental";
import { uploadArchiveParts, type ArchiveSource } from "./archive-parts";
import { descriptorReaderAvailable, safeReadFile } from "./safe-fs";
import { assertUnitySourceRoot, createUnityArchive, LARGE_ASSET_DELIVERY, planDelivery, readSmallUnityAssets, readUnityAsset, readUnityAssetPart, readUnityAssetPlan, unityFileUnion, unityInputDigest } from "./unity-assets";
import { Meter, TRANSPORT_HEADERS } from "./transport";

/** The asset plan a command was given. --external-assets takes any plan kind named in
 * the plan file; --unity-assets is the original spelling and takes Unity's only. */
export function assetPlanFlag(flags: Flags): { plan: string; unityOnly: boolean } | undefined {
  const general = flags["external-assets"], unity = flags["unity-assets"];
  if (general !== undefined && unity !== undefined) throw new CliError("conflicting_flags", "Use --external-assets or --unity-assets, not both.", 2);
  if (typeof general === "string") return { plan: general, unityOnly: false };
  if (typeof unity === "string") return { plan: unity, unityOnly: true };
  return undefined;
}

type Flags = Record<string, string | boolean>;
type Operation = OperationSummary;

/** The account's large-asset allowance for a command that runs locally (check, deploy
 * --dry-run, dev): asked of the server's bootstrap when a credential is saved, "standard"
 * without one or on any failure, which costs an admin the larger count locally and nothing
 * else. deploy reads it from its own bootstrap (serverLimits), and the server checks again. */
export async function localAssetAllowance(): Promise<LargeAssetAllowance> {
  try {
    const api = new Api();
    const active = await activeToken(api.origin, false);
    if (!active) return "standard";
    const data = await readBootstrap(api, active.token, "limits") as { capabilities?: { externalAssetAllowance?: unknown } };
    return data.capabilities?.externalAssetAllowance === "admin" ? "admin" : "standard";
  } catch { return "standard"; }
}

async function serverLimits(api: Api, token: string) {
  const data = await readBootstrap(api, token, "limits");
  const minimum = typeof data.minimumCliVersion === "string" && /^\d+\.\d+\.\d+$/.test(data.minimumCliVersion) ? data.minimumCliVersion : null;
  if (String(data.packagingContract) !== LIMITS.platform.packagingContract || !minimum || olderThan(CLI_VERSION, minimum)) {
    throw new CliError("upgrade_required", `This is CLI ${CLI_VERSION} and the server needs ${minimum ?? "a newer version"}. Run opengame upgrade, then opengame deploy.`, 6, { next: "opengame upgrade" });
  }
  const limits = data.bundle as { archiveBytesMax: number; fileCountMax: number };
  if (!limits || !Number.isSafeInteger(limits.archiveBytesMax) || limits.archiveBytesMax < 1 || !Number.isSafeInteger(limits.fileCountMax) || limits.fileCountMax < 1) {
    throw new CliError("invalid_response", "The server limits could not be read. Run opengame deploy again.", 5);
  }
  const capabilities = data.capabilities as { incrementalUpload?: unknown; archiveParts?: unknown; fileParts?: unknown; filePacks?: unknown; soloPacks?: unknown; externalAssets?: unknown; externalAssetAllowance?: unknown } | undefined;
  /* The asset plan kinds this account may send file by file (bootstrap, 11 Nov 2026). A
     server that names none, or predates the field, gets the archive as before. */
  const externalAssets = Array.isArray(capabilities?.externalAssets) ? capabilities.externalAssets.filter((kind): kind is string => typeof kind === "string") : [];
  /* The file counts this account's plans are held to (bootstrap, 4 Dec 2026): "admin" for an
     account the server resolved as an admin, which takes large-game-v1's admin count. Anything
     else, or a server that predates the field, is "standard"; the server checks again either way. */
  const externalAssetAllowance: LargeAssetAllowance = capabilities?.externalAssetAllowance === "admin" ? "admin" : "standard";
  return { ...limits, incrementalUpload: capabilities?.incrementalUpload === true, archiveParts: capabilities?.archiveParts === true,
    fileParts: capabilities?.fileParts === true, filePacks: capabilities?.filePacks === true, soloPacks: capabilities?.soloPacks === true, externalAssets, externalAssetAllowance };
}

const TAIL_BYTES = 4096;
/** How long a build that is being stopped gets to exit before it is killed outright. */
const BUILD_STOP_GRACE_MS = 5_000;

/**
 * Signals a build, and in --json mode on macOS and Linux everything it started.
 *
 * A build command runs under a shell, so the child is sh (or cmd.exe) and the tool doing
 * the work is its child: `npm install && vite` leaves vite as the shell's child. Killing
 * the shell alone, which is what spawn's own `timeout` does, left that tool running with
 * the output pipe open, and in --json mode the CLI waited on the pipe for ever after the
 * time limit, measured on 6 Oct 2026. With the output piped the build gets a process
 * group of its own, and the group is signalled whether or not the shell is still there:
 * the shell dies on the first SIGTERM, and what it started is what the SIGKILL is for.
 */
function stopBuild(child: ChildProcess, grouped: boolean, signal: NodeJS.Signals = "SIGTERM") {
  if (child.pid === undefined) return;
  if (grouped) { try { process.kill(-child.pid, signal); } catch { /* the group has already gone */ } return; }
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => child.kill());
    return;
  }
  child.kill(signal);
}

/** True while any process in the build's own group is alive. */
function groupAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try { process.kill(-pid, 0); return true; } catch { return false; }
}

/** In JSON mode the build's own output is the evidence. Without it an agent saw
 * "the build failed" and had to guess the command and rerun it to find out why. */
const SECRET_FIELD = /((?:--?(?:password|passwd|secret|token|api[-_]?key|access[-_]?key)|[A-Z_]*(?:PASSWORD|SECRET|TOKEN|API_KEY|ACCESS_KEY)[A-Z_]*)["']?\s*(?:=|:|\s)\s*)(?:"([^"\n]*)"|'([^'\n]*)'|([^\s]+))/gi;
function buildCommandLabel(command: string, secrets: string[] = []) {
  let label = terminalText(command).replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[hidden]@");
  label = label.replace(SECRET_FIELD, "$1[hidden]").replace(/(Authorization\s*:\s*(?:Bearer|Basic)\s+)[^\s"']+/gi, "$1[hidden]");
  // Scan every occurrence. The shared scanner intentionally uses non-global
  // patterns for repeated boolean checks, while a transcript needs replacement.
  for (const { re } of compiledCredentialPatterns("content")) label = label.replace(new RegExp(re.source, re.flags + "g"), "[hidden]");
  for (const value of secrets) if (value) label = label.split(value).join("[hidden]");
  return label;
}

/** What a command run for the project ended with, and the last of what it printed. */
type Ran = { code: number | null; error?: boolean; timedOut: boolean; tail: string };

/**
 * Runs one of the project's own commands (its build, or the install before it) the way the
 * build has always run: under a shell, without the API token, with the terminal handed over
 * to a person and the output captured in --json, in a process group of its own when piped,
 * and stopped with everything it started at the time limit. `noun` names it in the notice.
 */
/**
 * A build command as cmd.exe can run it. Node's shell on Windows is cmd.exe, and opengame.json
 * is often written on a Mac: init writes Go's `GOOS=js GOARCH=wasm go build ...` and Godot's
 * `godot --headless --export-release 'Web' 'build/web/index.html'`, and a person writes
 * `NODE_ENV=production vite build`. cmd.exe runs `GOOS=js` as a program and hands `'Web'` to
 * Godot quotes and all, so each failed on every Windows machine (audit, 25 Nov 2026). Leading
 * NAME=value assignments become environment variables, as a POSIX shell makes them; the
 * program's own path takes backslashes, since cmd.exe reads `hz/hzbuild` or
 * `./node_modules/.bin/vite` as a program and a /switch; and a single-quoted word outside
 * double quotes becomes a double-quoted one when that means the same thing to cmd.exe and to
 * the program: no %, ! or " inside it, and no trailing backslash, which a program's own
 * parser would read as escaping the closing quote. A line for cmd.exe's own `for` or for
 * PowerShell keeps its quotes, since there single quotes mean something. Anything else is
 * left exactly as written; only the first program's path is turned round.
 */
export function forWindowsShell(command: string): { command: string; env: Record<string, string> } {
  const env: Record<string, string> = {};
  let rest = command.trimStart();
  for (;;) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(?:'([^']*)'|"([^"]*)"|([^\s'"]*))\s+(?=\S)/.exec(rest);
    if (!match) break;
    env[match[1]!] = match[2] ?? match[3] ?? match[4] ?? "";
    rest = rest.slice(match[0].length);
  }
  const program = /^[^\s'"&|<>()^]+/.exec(rest)?.[0];
  if (program && program.includes("/") && !program.includes("://")) rest = program.replace(/\//g, "\\") + rest.slice(program.length);
  if (/^(?:for|powershell(?:\.exe)?|pwsh(?:\.exe)?)(?=\s|$)/i.test(rest)) return { command: rest, env };
  let out = "", inDouble = false;
  for (let index = 0; index < rest.length; index += 1) {
    const char = rest[index]!;
    if (char === '"') inDouble = !inDouble;
    if (char === "'" && !inDouble) {
      const end = rest.indexOf("'", index + 1);
      const inner = end === -1 ? "" : rest.slice(index + 1, end);
      if (end !== -1 && !/[%!"]/.test(inner) && !inner.endsWith("\\")) { out += `"${inner}"`; index = end; continue; }
    }
    out += char;
  }
  return { command: out, env };
}

/**
 * The command and environment a project's build runs with. A build is the project's own code
 * and has no reason to inherit the API token. Windows names variables without case, and Node
 * there keeps the first of each spelling it finds, so the token is removed in every spelling
 * and a variable the command sets replaces the one already there whatever its case.
 */
export function projectCommand(command: string, platform: NodeJS.Platform = process.platform, base: NodeJS.ProcessEnv = process.env) {
  const windows = platform === "win32" ? forWindowsShell(command) : undefined;
  const env: NodeJS.ProcessEnv = { ...base };
  const same = (a: string, b: string) => platform === "win32" ? a.toUpperCase() === b.toUpperCase() : a === b;
  for (const [name, value] of Object.entries(windows?.env ?? {})) {
    for (const key of Object.keys(env)) if (same(key, name)) delete env[key];
    env[name] = value;
  }
  for (const key of Object.keys(env)) if (same(key, "OPENGAME_TOKEN")) delete env[key];
  return { command: windows?.command ?? command, env };
}

async function runProjectCommand(original: string, root: string, output: Output, timeoutMs: number, noun: string, graceMs = BUILD_STOP_GRACE_MS): Promise<Ran> {
  const { command, env } = projectCommand(original);
  const capture = output.json;
  let tail = "";
  let leftRunning = false;
  if (!capture) output.yieldTerminal();
  const outcome = await new Promise<{ code: number | null; error?: boolean; timedOut?: boolean }>((resolve) => {
    /* A group of its own only when the output is piped, which is the only case that could
       hang, and only on macOS and Linux. A grouped build is out of the terminal's
       foreground group, so anything in it that reads the terminal (an ssh passphrase, a
       git credential prompt during npm install) would be stopped by SIGTTIN; a person's
       terminal keeps the build in the foreground, where Ctrl-C reaches it directly. On
       Windows detached opens a new console window, and taskkill /T needs no group. */
    const grouped = capture && process.platform !== "win32";
    const child = spawn(command, { cwd: root, shell: true, env, detached: grouped, windowsHide: true,
      stdio: ["ignore", capture ? "pipe" : "inherit", capture ? "pipe" : "inherit"] });
    const keep = (chunk: Buffer) => { tail = (tail + chunk.toString("utf8")).slice(-TAIL_BYTES * 2); };
    child.stdout?.on("data", keep); child.stderr?.on("data", keep);
    let timedOut = false, settled = false;
    const timers: NodeJS.Timeout[] = [];
    /* SIGTERM now and SIGKILL after the grace, to the group. The SIGKILL timer is not
       cleared when the build settles, because the processes it is for are the ones that
       outlived the shell, and it is unref'd so it never keeps the CLI open by itself. */
    const stop = () => {
      stopBuild(child, grouped);
      setTimeout(() => stopBuild(child, grouped, "SIGKILL"), graceMs).unref();
    };
    // The terminal's Ctrl-C does not reach a group of its own, so it is passed on, and
    // then the signal's own default runs with the listener gone. Only when grouped, which
    // is never on Windows, where SIGHUP cannot be raised.
    const handlers = grouped ? (["SIGINT", "SIGTERM", "SIGHUP"] as const).map(signal => [signal, () => {
      stopBuild(child, grouped, signal); cleanup(); process.kill(process.pid, signal);
    }] as const) : [];
    for (const [signal, handler] of handlers) process.once(signal, handler);
    const cleanup = () => { for (const [signal, handler] of handlers) process.off(signal, handler); for (const timer of timers) clearTimeout(timer); };
    const finish = (value: { code: number | null; error?: boolean }) => {
      if (settled) return; settled = true; cleanup();
      resolve({ ...value, timedOut });
    };
    timers.push(setTimeout(() => {
      // Over time only while the shell itself is still running; a shell that exited is
      // judged by its exit code, whatever it left behind.
      if (child.exitCode === null && child.signalCode === null) timedOut = true;
      stop();
    }, timeoutMs));
    child.on("error", () => finish({ code: null, error: true }));
    /* 'close' waits for the pipes as well as the process, so the build's last lines are
       in the tail. A pipe still open a moment after the shell exited is held by something
       the build started in the background, which would go on writing into the folder
       being packaged, so its group is stopped and the notice says so. (Asked of the pipe
       rather than of the group alone: an orphan that has exited but not been reaped still
       answers a signal, and holds nothing.) The pipes then get the grace and a little more
       to drain, and are let go, so nothing that ignores SIGTERM can hold the CLI open. */
    child.on("exit", () => {
      if (settled) return;
      timers.push(setTimeout(() => { if (!settled && grouped && groupAlive(child.pid)) { leftRunning = !timedOut; stop(); } }, 100));
      timers.push(setTimeout(() => { child.stdout?.destroy(); child.stderr?.destroy(); finish({ code: child.exitCode }); }, graceMs + 600));
    });
    child.on("close", code => finish({ code }));
  });
  if (leftRunning) output.emit({ type: "notice", code: "build_left_running",
    message: `The ${noun} finished but left a process running, so it was stopped before packaging. Start background tools outside the ${noun}.` });
  return { ...outcome, timedOut: Boolean(outcome.timedOut), tail };
}

/**
 * The program a shell could not find, from what it printed: bash and macOS sh ("sh: vite:
 * command not found"), dash ("sh: 1: vite: not found"), zsh ("command not found: vite") and
 * cmd.exe ("'vite' is not recognized as an internal or external command"). Undefined when
 * the command did not end that way.
 */
export function commandNotFound(code: number | null, tail: string): { tool?: string } | undefined {
  const text = tail.replace(/\r/g, "");
  const tool = /(?:^|\n)[^\n]*?:\s*(?:line \d+:\s*)?([^\s:'"]+): command not found/.exec(text)?.[1]
    ?? /(?:^|\n)[^\n]*?:\s*\d+:\s*([^\s:'"]+): not found/.exec(text)?.[1]
    ?? /command not found: ([^\s'"]+)/.exec(text)?.[1]
    ?? /'([^'\n]+)' is not recognized as an internal or external command/.exec(text)?.[1];
  if (tool) return { tool };
  // 127 from a POSIX shell, 9009 from cmd.exe, which no POSIX exit status can be.
  return code === 127 || code === 9009 ? {} : undefined;
}

export type BuildOptions = {
  /** false is --no-install: the build runs on whatever is installed. */
  install?: boolean;
  /** The command a person runs again once they have fixed what stopped this one. */
  rerun?: string;
  /** How long a build being stopped gets before SIGKILL, BUILD_STOP_GRACE_MS unless given. Only
   * this package's tests pass it: repair-build.test.ts sat out the 5 s grace three times, 15 s
   * of a CLI row spent idle, to prove the same ordering a shorter grace proves (round 66A). */
  stopGraceMs?: number;
};

/** Why an install would leave devDependencies out, when this process's environment says it
 * will: NODE_ENV=production, or npm's omit or production setting passed as npm_config_*. */
function devOmitted(): string | undefined {
  if (process.env.NODE_ENV === "production") return "NODE_ENV is production";
  if ((process.env.npm_config_omit ?? "").split(/[\s,]+/).includes("dev")) return "npm's omit setting includes dev";
  if (process.env.npm_config_production === "true") return "npm's production setting is on";
  return undefined;
}

/** A folder for a shell command, quoted only when it has to be. */
const shellPath = (path: string) => /^[\w./-]+$/.test(path) ? path : `'${path.replace(/'/g, "'\\''")}'`;

/**
 * The install to run in another folder, as one command. `cd x && install` everywhere but
 * Windows, where Windows PowerShell 5.1, the one Windows opens, refuses `&&` and cmd.exe takes
 * a single-quoted folder literally; there each package manager's own folder flag says it, with
 * the folder in double quotes when it needs any.
 */
export function installIn(manager: string, install: string, folder: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32") return `cd ${shellPath(folder)} && ${install}`;
  const at = windowsFolder(folder);
  if (manager === "npm") return `${install} --prefix ${at}`;
  if (manager === "pnpm") return `pnpm --dir ${at} install`;
  if (manager === "yarn") return `yarn --cwd ${at} install`;
  if (manager === "bun") return `bun install --cwd ${at}`;
  return `cd ${at} && ${install}`;
}

/**
 * Installs the project's dependencies from its lockfile when package.json names packages that
 * are not installed, before the build that needs them. See missingDependencies in
 * build-output.ts for what counts as installed and why the SDK's repository-only path is
 * refused instead.
 *
 * Only a fresh checkout is installed unasked: the lockfile beside package.json, and no
 * node_modules in the game's folder at all. Everything else is the creator's to run, and the
 * error says what and where. A tree with some packages missing is not handed to npm ci, which
 * deletes node_modules first and so takes linked and patched packages with it, and leaves
 * nothing at all offline (review, 11 Nov 2026). A lockfile in a parent folder is a workspace's,
 * and installing it touches every other package there. No lockfile means any install writes a
 * new one into the creator's folder.
 */
async function installDependencies(root: string, output: Output, timeoutMs: number, options: BuildOptions) {
  if (options.install === false) return;
  const needed = await missingDependencies(root);
  if (!needed) return;
  const rerun = options.rerun ?? "opengame deploy";
  const listed = needed.missing.slice(0, 5).join(", ") + (needed.missing.length > 5 ? ` and ${needed.missing.length - 5} more` : "");
  const skip = `To build with what is installed, add --no-install.`;
  const omitted = needed.dev.length ? devOmitted() : undefined;
  const omission = omitted ? ` ${omitted}, so an install leaves out devDependencies such as ${needed.dev.slice(0, 3).join(", ")}, which the build needs. Unset it for the install.` : "";
  const refuse = (message: string, next: string) => new CliError("dependencies_missing", `${message}${omission} ${skip}`, undefined, { next });
  if (!needed.install) throw refuse(`Dependencies are not installed. Run npm install, then run ${rerun} again.`, "npm install");
  const plan = needed.install;
  if (plan.folder !== resolve(root)) {
    const where = relative(resolve(root), plan.folder) || ".";
    throw refuse(`${listed} ${needed.missing.length === 1 ? "is" : "are"} not installed. This project's lockfile is in ${plan.folder}, a workspace this command does not install for you. Run ${plan.install} there, then run ${rerun} again.`, installIn(plan.manager, plan.install, where));
  }
  if (!needed.fresh) throw refuse(`${listed} ${needed.missing.length === 1 ? "is" : "are"} in package.json but not installed. Run ${plan.install}, then run ${rerun} again.`, plan.install);
  if (omitted) throw refuse(`Dependencies are not installed.`, plan.install);
  const { command } = needed.install;
  output.emit({ type: "progress", stage: "install", message: `Installing dependencies (${command})` });
  const ran = await runProjectCommand(command, root, output, timeoutMs, "install", options.stopGraceMs);
  if (ran.code === 0) {
    /* An install that succeeded and still left packages out was told to by a setting this
       process cannot see (an .npmrc omit=dev, say). Building now would only fail on the
       first missing tool, and the advice for that would be another install. */
    const still = await missingDependencies(root);
    if (still) throw new CliError("dependencies_missing", `${command} finished, but ${still.missing.slice(0, 5).join(", ")}${still.missing.length > 5 ? ` and ${still.missing.length - 5} more` : ""} ${still.missing.length === 1 ? "is" : "are"} still not installed. If they are devDependencies, check that npm's omit setting (in .npmrc) does not include dev. ${skip}`, undefined, { next: plan.install });
    return;
  }
  const minutes = Math.max(1, Math.round(timeoutMs / 60_000));
  const text = buildCommandLabel(ran.tail, environmentSecrets()).replace(/\r/g, "").split("\n").map(line => line.trimEnd()).filter(Boolean).slice(-30).join("\n").slice(-TAIL_BYTES);
  const absent = commandNotFound(ran.code, ran.tail);
  const fix = absent
    ? `Install ${needed.install.manager}, which this project's lockfile asks for${needed.install.manager === "npm" ? "" : ` (corepack enable ${needed.install.manager} is one way)`}, or install the dependencies yourself, then run ${rerun} again.`
    : ran.timedOut ? `Run ${command} yourself, then run ${rerun} --no-install.`
    : `Fix the error ${command} printed, or install the dependencies yourself, then run ${rerun} again.`;
  const finding: RepairFinding = { release: null, check: "build", checkVersion: CLI_VERSION, state: "failed", certainty: "certain", fault: "game",
    evidence: { observed: ran.timedOut ? `${command} ran for ${minutes} minutes without finishing.`
      : text ? `${command} exited${ran.code === null ? "" : ` with code ${ran.code}`}. Its last output:\n${text}`
      : ran.error ? `${command} could not be started.`
      : `${command} exited${ran.code === null ? "" : ` with code ${ran.code}`}${output.json ? " without printing anything" : ". Its output is above"}.`,
      file: "package.json" },
    fix, verify: `${command}, then ${rerun}`, retry: "after-fix" };
  output.emit({ type: "finding", finding });
  throw new CliError("install_failed", absent
    ? `${listed} ${needed.missing.length === 1 ? "is" : "are"} not installed, and ${needed.install.manager} is not installed to install ${needed.missing.length === 1 ? "it" : "them"}. ${fix}`
    : `Installing dependencies with ${command} failed. Its output is ${output.json ? "in the finding above" : "above"}.`,
  undefined, { finding, ...(absent ? {} : { next: command }) });
}

/** Values a transcript must never carry, even printed without their field name. */
const environmentSecrets = () => Object.entries(process.env).filter(([name]) => /PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|ACCESS_KEY/i.test(name)).map(([, value]) => value ?? "");

export async function build(command: string, root: string, output: Output, timeoutMs = LIMITS.platform.deploy.buildTimeoutMs, options: BuildOptions = {}) {
  await installDependencies(root, output, timeoutMs, options);
  // A build can print an opaque environment value without its field name. Keep
  // known secret values out of diagnostic transcripts as well as command labels.
  const secrets = [...environmentSecrets(),
    ...[...command.matchAll(SECRET_FIELD)].map(match => match[2] ?? match[3] ?? match[4] ?? ""),
    ...[...command.matchAll(/Authorization\s*:\s*(?:Bearer|Basic)\s+([^\s"']+)/gi)].map(match => match[1]!)];
  const diagnostic = (value: string) => buildCommandLabel(value, secrets);
  output.emit({ type: "progress", stage: "build", message: `Running build command: ${diagnostic(command)}` });
  const capture = output.json;
  const outcome = await runProjectCommand(command, root, output, timeoutMs, "build command", options.stopGraceMs);
  if (outcome.code === 0) return;
  const timedOut = outcome.timedOut;
  const minutes = Math.max(1, Math.round(timeoutMs / 60_000));
  const label = diagnostic(command);
  const text = diagnostic(outcome.tail).replace(/\r/g, "").split("\n").map(line => line.trimEnd()).filter(Boolean).slice(-30).join("\n").slice(-TAIL_BYTES);
  /* Exit 127 is the shell saying it could not find the program. In a project with packages
     that is nearly always a dependency nobody installed (vite, on 11 Nov 2026), and the
     shell's own line names neither cause nor fix, so the error does. */
  const absent = timedOut ? undefined : commandNotFound(outcome.code, outcome.tail);
  const rerun = options.rerun ?? "opengame deploy";
  let missing: { install: string; message: string } | undefined;
  if (absent) {
    const pkg = await readBuildPackage(root).catch(() => ({} as Awaited<ReturnType<typeof readBuildPackage>>));
    const tool = absent.tool ? diagnostic(absent.tool) : undefined;
    if (Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length) {
      // The adding install, never npm ci: this tree has a node_modules or the install step above would have filled it.
      const plan = await lockfileInstall(root, pkg);
      const there = plan && plan.folder !== resolve(root) ? plan.folder : undefined;
      const install = plan?.install ?? "npm install";
      missing = { install: there ? installIn(plan!.manager, install, relative(resolve(root), there)) : install,
        message: `The build could not find ${tool ?? "a program it runs"}, so the project's dependencies are probably not installed. Run ${install}${there ? ` in ${there}` : ""}, then run ${rerun} again.` };
    } else {
      missing = { install: "", message: `The build could not find ${tool ?? "a program it runs"}, so it is probably not installed on this machine. Install it, or put it on PATH, then run ${rerun} again.` };
    }
  }
  const finding: RepairFinding = { release: null, check: "build", checkVersion: CLI_VERSION, state: "failed", certainty: "certain", fault: "game",
    evidence: { observed: timedOut ? `The build command ran for ${minutes} minutes without finishing.`
      : text ? `The build command exited${outcome.code === null ? "" : ` with code ${outcome.code}`}. Its last output:\n${text}`
      : outcome.error ? "The build command could not be started."
      // Printed straight to the terminal, so it is above this finding, not in it.
      // This said "without printing anything" under forty lines of vite's error.
      : !capture ? `The build command exited${outcome.code === null ? "" : ` with code ${outcome.code}`}. Its output is above.`
      : `The build command exited${outcome.code === null ? "" : ` with code ${outcome.code}`} without printing anything.`,
      file: "opengame.json" },
    fix: timedOut ? `Make ${label} finish within ${minutes} minutes, or build first and set build.output to the result.`
      : missing ? missing.message
      : `Fix the error the build printed, then run ${label} until it succeeds.`,
    verify: `${label}, then opengame deploy`, retry: "after-fix" };
  output.emit({ type: "finding", finding });
  throw new CliError(timedOut ? "build_timeout" : "build_failed", timedOut ? `The build did not finish within ${minutes} minutes. The finding's fix says how to make it finish or skip it.`
    : missing ? missing.message
    : `The build command failed. Its output is ${capture ? "in the finding above" : "above"}.`, 1, { finding, ...(missing?.install ? { next: missing.install } : {}) });
}

/** Whether a build command is the package's own build script, as init writes it (`npm run
 * build`, `pnpm run build`, `yarn build`, `bun run build`), so reading that script says what it
 * will do. Any other command is the creator's, and its result is judged by its files. */
export function runsBuildScript(command: string | undefined): boolean {
  return typeof command === "string" && /^\s*(?:npm\s+run(?:-script)?|pnpm(?:\s+run)?|yarn(?:\s+run)?|bun\s+run)\s+build\s*$/.test(command);
}

/**
 * The site framework building this project, read before its build runs, or undefined.
 *
 * A framework config that can only build a server (or one that serves under a base path) is
 * refused here, before the build spends minutes on it, with the setting to change
 * (build-output.ts, siteFramework). Only a project with a build command: a prebuilt export is
 * judged by its files alone. check, deploy and dev --build all read it, so the three agree.
 */
export async function frameworkBeforeBuild(root: string, manifest: GameManifest, building: boolean) {
  /* Only before a build that will run, and only when that build is the package's own build
     script, which is what siteFramework reads. An export built some other way (`nuxt
     generate` run by hand beside a `nuxt build` script, then --no-build) is judged by its
     files, and so is one whose opengame.json runs another command, such as `npx nuxt
     generate` (review, 17 Nov 2026). */
  if (!building || !runsBuildScript(manifest.build?.command)) return undefined;
  const pkg = await readBuildPackage(root).catch(() => undefined);
  return pkg ? siteFramework(root, pkg) : undefined;
}

/**
 * The export folder once the build has run, and when a build that ran left none, why.
 *
 * A Next.js app that never set output: "export" builds .next/ and nothing else, so the folder
 * is missing for a reason the generic sentence ("run your build command first", about the
 * build that just ran) does not name. Read strictly here, because the build has now shown
 * what the config does; and when the framework writes somewhere other than build.output, the
 * folder it writes is named.
 */
export async function builtExportFolder(root: string, manifest: GameManifest, framework: SiteFramework | undefined, built: boolean): Promise<string> {
  return outputFolder(root, manifest).catch(async (error: unknown) => {
    if (built && error instanceof CliError && error.code === "folder_missing" && manifest.build?.command && runsBuildScript(manifest.build.command)) {
      const pkg = await readBuildPackage(root).catch(() => undefined);
      if (pkg) await siteFramework(root, pkg, { strict: true });
      const output = manifest.build.output ?? ".";
      if (framework && output !== framework.output) {
        throw new CliError("folder_missing", `The build finished but ${output === "." ? "the project folder" : output} has no export. ${framework.name} writes its static build to ${framework.output}/ here, so set build.output in opengame.json to ${framework.output}.`);
      }
    }
    throw error;
  });
}

/**
 * `noBuild` is deploy's --no-build, which is a different thing from `runBuild` being false.
 * check passes false because a build there is opt-in and says nothing about it; deploy runs
 * the build by default, so skipping it is the creator's decision and is said out loud.
 */
export async function prepareDeploy(root: string, output: Output, runBuild = true, options: { vendor?: boolean; incremental?: boolean;
  unityAssets?: string | readonly string[]; unityOnly?: boolean; delivery?: string; noBuild?: boolean; workDirectory?: string;
  /** The account's file-count allowance for a plan, from the server (serverLimits). */
  allowance?: LargeAssetAllowance;
  /** Send a build too big for the file route file by file, through the large-game plan,
   * when the server says this account may (deploy.ts serverLimits, externalAssets). */
  autoAssets?: boolean } & BuildOptions = {}) {
  if (options.unityAssets && options.vendor) throw new CliError("conflicting_flags", "Use an asset plan without --vendor; the explicit asset plan preserves exported file paths and bytes.", 2);
  const manifest = await loadManifest(root, output, options.unityAssets ? safeReadFile : undefined);
  const framework = await frameworkBeforeBuild(root, manifest, runBuild && !options.noBuild);
  if (runBuild && manifest.build?.command) await build(manifest.build.command, root, output, undefined, { install: options.install, rerun: options.rerun });
  // After the build, whose own output owns the terminal while it runs.
  await output.face();
  output.emit({ type: "progress", stage: "check", message: "Checking and packaging your game" });
  // The manifest schema holds build.output to "." or a clean relative path, so it can be
  // printed as written.
  const where = manifest.build?.output && manifest.build.output !== "." ? manifest.build.output : "the project folder";
  /* The ordinary missing-folder sentence says to run the build command first, which is
     advice deploy normally follows itself. Under --no-build nothing ran, so the creator is
     told that, and that leaving the flag off is the other way out when there is a command. */
  const folder = await builtExportFolder(root, manifest, framework, runBuild && !options.noBuild).catch(async (error: unknown) => {
    if (!options.noBuild || !(error instanceof CliError) || error.code !== "folder_missing") throw error;
    throw new CliError("folder_missing", `The build folder ${where} does not exist, and --no-build means deploy did not build it. Build the export there first${manifest.build?.command ? ", or drop --no-build so deploy runs the build command" : ""}.`);
  });
  /* One notice, after the folder is known to exist, so it names what is actually being
     packaged. The flag is for a build that cannot run on this machine, but in the
     Construct, GDevelop, GameMaker and Solar2D guides the command is not a build at all:
     it adds the SDK to an export made by hand, and skipping it uploads a game with no SDK.
     A notice that only said "the build did not run" gave that creator nothing to
     recognise, so it says what a skipped command leaves out. It does not quote the
     command. The redaction the build transcript uses misses opaque values (a `curl -u`
     pair, a bare KEY=value), and the transcript is progress, which --json drops, while
     this notice lands in the final object an agent keeps. */
  if (options.noBuild) output.emit({ type: "notice", code: "build_skipped", message: manifest.build?.command
    ? `--no-build skipped build.command in opengame.json, so anything it adds or changes in the export is not in this upload. Packaging ${where} as it is on disk.`
    : `opengame.json has no build command, so --no-build changed nothing. Packaging ${where} as it is on disk.` });
  /* The owner's call, 11 Nov 2026: a big build goes file by file, so the server stores each file once
     by its hash, skips the ones it already holds and never unpacks a zip. A build that
     fits the file route keeps it; a bigger one becomes the large-game plan with its
     assets chosen automatically, exactly as --external-assets auto. Measured from sizes
     alone, before a byte is read. Without the server's word it is the archive, as before.
     The plan hashes its files through the descriptor-held reader (safe-fs: Python, or the
     in-process reader on Windows), and the archive falls back to a Node copy where neither
     runs, so on a Mac or Linux machine without Python 3 a big build keeps going as one
     archive, as every build did before the plan was chosen here. */
  const unityAssets = options.unityAssets ?? (options.autoAssets && !options.vendor && await descriptorReaderAvailable() && await pastFileRoute(folder) ? "auto" : undefined);
  if (unityAssets && !options.unityAssets) output.emit({ type: "notice", code: "external_assets_chosen",
    message: "This build is large, so its bigger files are sent one at a time. Files OpenGame already has are skipped." });
  const archive = unityAssets
    ? await createUnityArchive(folder, manifest, output, root, unityAssets, { unityOnly: options.unityAssets ? options.unityOnly : false, delivery: options.delivery, workDirectory: options.workDirectory, planChosen: !options.unityAssets, allowance: options.allowance })
      .catch(async (error: unknown) => {
        /* A plan this command chose, which the build cannot take (its code alone is past
           the file route, or the lane refuses a path), falls back to the archive, which
           takes any build within the caps. A plan the creator named is theirs to fix. */
        if (options.unityAssets || !(error instanceof CliError) || !["archive_limit", "unity_assets_plan", "unportable_name"].includes(error.code)) throw error;
        output.emit({ type: "notice", code: "external_assets_fallback", message: "This build cannot be sent file by file, so it goes as one archive instead." });
        return { ...await createArchive(folder, manifest, output, options), unityAssets: undefined };
      })
    : { ...await createArchive(folder, manifest, output, options), unityAssets: undefined };
  return { manifest, archive };
}

/** Whether the build's canonical file-route archive would be past what that route takes,
 * from the sizes the folder walk reads (no file is opened). */
async function pastFileRoute(folder: string) {
  const { files } = await collectFiles(folder);
  return files.length > LIMITS.bundle.fileCountMax || incrementalArchiveBytes(files.map(file => ({ path: file.path, byteSize: file.size })))
    > Math.min(LIMITS.bundle.archiveBytesMax, LIMITS.platform.incrementalUpload.archiveBytesMax);
}

/** The archive packaging wrote, moved into the cache under its hash. It was written into
 * .opengame (prepareDeploy's workDirectory), so this is a rename, not a second copy. */
async function cacheArchive(root: string, hash: string, archive: PackedArchive, packaging: PackagingReceipt) {
  const path = join(root, ".opengame", `${hash}.zip`);
  const temporary = archive.file;
  try {
    await replaceFile(temporary, path);
    const receiptPath = join(root, ".opengame", `${hash}.packaging.json`);
    const receiptTemporary = receiptPath + "." + randomUUID();
    try {
      const receipt = await open(receiptTemporary, "wx", 0o600);
      try { await receipt.writeFile(JSON.stringify(packaging, null, 2) + "\n"); await receipt.sync(); } finally { await receipt.close(); }
      await replaceFile(receiptTemporary, receiptPath);
    } finally { await unlink(receiptTemporary).catch(() => {}); }
  } finally { await unlink(temporary).catch(() => {}); }
}

/** The saved archive, checked against the deploy it belongs to: its size, then its hash,
 * read a slice at a time. Nothing but the path is kept, and the upload reads it a part at
 * a time. A file transport archive is read whole (filesFromArchive), which its 200 MiB
 * transport limit bounds. */
async function cachedArchive(root: string, pending: NonNullable<Project["deploy"]>): Promise<PackedArchive> {
  const file = join(root, ".opengame", `${pending.request.sha256}.zip`);
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== pending.request.byteSize || stat.size > LIMITS.bundle.archiveBytesMax) throw new Error();
    const digest = archiveDigest();
    const buffer = Buffer.allocUnsafe(Math.min(stat.size, 1 << 20) || 1);
    let read = 0;
    while (read < stat.size) {
      const result = await handle.read(buffer, 0, Math.min(buffer.length, stat.size - read), read);
      if (!result.bytesRead) break;
      digest.update(buffer.subarray(0, result.bytesRead));
      read += result.bytesRead;
    }
    const verified = digest.finish();
    if (read !== stat.size || verified.sha256 !== pending.request.sha256) throw new Error();
    return { file, byteSize: stat.size, sha256: verified.sha256, blocks: verified.blocks };
  } catch { throw new CliError("archive_unavailable", "The saved upload archive is missing or changed. Run opengame status first. To start a new deploy, use opengame deploy --idempotency-key with a new key."); }
  finally { await handle?.close(); }
}

/** Every byte of an archive small enough to send whole: one PUT, or the file transport. */
function wholeArchive(archive: PackedArchive): Promise<Uint8Array> {
  return readArchiveRange(archive, 0, archive.byteSize);
}

/** Parts read from the file as they are sent, so memory is the parts in flight. */
function archiveSource(archive: PackedArchive): ArchiveSource {
  return { byteLength: archive.byteSize, read: (offset, length) => readArchiveRange(archive, offset, length) };
}

/** Packaging leftovers from a deploy that was stopped mid-way (Ctrl-C, a closed laptop):
 * a snapshot folder can be the size of the build. Only run under the project lock, so no
 * other deploy of this project is writing them, and only for ones a few hours old.
 *
 * And every cached archive, with its packaging receipt, that the saved deploy does not name
 * (`keep`). A deploy only ever resumes its own archive, so the others are dead weight, and
 * they were never removed: a creator in the jam took to deleting `.opengame/*.zip` and
 * `*.packaging.json` by hand before every deploy (feedback, 25 Nov 2026). Those go at any
 * age, since nothing but the saved deploy reads them and the lock is held. */
async function sweepPackaging(directory: string, keep?: string) {
  const names = await readdir(directory).catch(() => [] as string[]);
  for (const name of names) {
    const cached = /^([0-9a-f]{64})\.(?:zip|packaging\.json)$/.exec(name);
    if (cached ? cached[1] === keep : !/^(?:snapshot-[A-Za-z0-9]{6}|archive-[0-9a-f-]{36}\.zip)$/.test(name)) continue;
    const path = join(directory, name);
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const info = await lstat(path).catch(() => null);
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    if (info && !info.isSymbolicLink() && (cached || Date.now() - info.mtimeMs > 6 * 3600_000)) await rm(path, { recursive: true, force: true });
  }
}

/** Whether the saved deploy's archive is still where it was cached, at its size. Its bytes
 * are checked again when it is read (cachedArchive); this only asks whether it is gone. */
async function archiveOnDisk(root: string, saved: NonNullable<Project["deploy"]>): Promise<boolean> {
  const info = await lstat(join(root, ".opengame", `${saved.request.sha256}.zip`)).catch(() => null);
  return Boolean(info?.isFile() && info.size === saved.request.byteSize);
}

/** When an allowance frees up, said both ways: how long, and the clock time where the
 * person is, so nobody has to keep their own log of deploy times to know when to come back.
 * Rounded to the nearest unit, beside a clock time that is exact. */
export function freesUpWords(seconds: number, now = Date.now()): string {
  const units = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;
  const when = seconds < 120 ? units(seconds, "second") : seconds < 7200 ? units(Math.round(seconds / 60), "minute") : units(Math.round(seconds / 3600), "hour");
  const at = new Date(now + seconds * 1000);
  const clock = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = at.toDateString() === new Date(now).toDateString() ? "" : ` ${at.toLocaleDateString([], { weekday: "short" })}`;
  return `in about ${when}, at${day} ${clock} your time`;
}

/* The server's own "in about N hours" (lib/platform/deploy.ts withRetryAfter: "The next one
   frees up", and "The next failed deploy is cleared" for storage), with any clock already added. */
const RELATIVE = /in about \d+ (?:seconds?|minutes?|hours?)(?:, at [^.]*? your time)?/;
const AGAIN = /\s*Try again[^.]*\.\s*$/;

/** The server's sentence with its wait said from now: its own relative time replaced, or,
 * when it gave none in words, a sentence that says it. */
export function withWhen(message: string, seconds: number, now = Date.now()): string {
  if (RELATIVE.test(message)) return message.replace(RELATIVE, freesUpWords(seconds, now));
  return `${message.replace(AGAIN, "").trim()} It frees up ${freesUpWords(seconds, now)}.`;
}

/** A refused deploy as `status` says it, from what was saved when it was refused. With no
 * wait the server's sentence stands as it was: a full storage allowance with nothing to
 * clear has no time to give, and "that has passed" would send the person to be refused again. */
export function refusalLine(refusal: DeployRefusal, now = Date.now()): { message: string; retryAfterSeconds?: number } {
  const lead = "Your last deploy was refused.";
  if (refusal.retryAfterSeconds === undefined) return { message: `${lead} ${refusal.message}` };
  const left = Math.ceil((Date.parse(refusal.at) + refusal.retryAfterSeconds * 1000 - now) / 1000);
  if (left > 0) return { message: `${lead} ${withWhen(refusal.message, left, now)}`, retryAfterSeconds: left };
  const said = refusal.message.replace(/\s*The next [^.]*\.\s*$/, "").replace(AGAIN, "").trim();
  return { message: `${lead} ${said} That wait is over, so run opengame deploy to try again.` };
}

/**
 * What the deploy's page is for besides watching, said under its address when the folder
 * left something for it: since 13 Nov 2026 every field init is not told is Auto (auto.ts),
 * which review writes from the game, so the page is where the creator checks what it wrote.
 * Controls are confirmed there anyway and ask nothing of a person, so they go unsaid. Nothing
 * is said when the folder states every field.
 */
export function detailsLine(provisional: readonly string[] | undefined): string {
  const words: Record<string, string> = { title: "name", description: "description", genre: "genre" };
  const owed = ["title", "description", "genre"].filter(field => provisional?.includes(field)).map(field => words[field]!);
  return owed.length ? `\nReview writes its ${new Intl.ListFormat("en").format(owed)} from the game. On that page, check what it wrote once review passes, and enter the jam if you like, or publish from here with opengame publish. Your agent can set any of them with opengame details.` : "";
}

/**
 * The words the creator typed, as review will offer them back tidied: title case for the
 * title, casing and marks for the rest (tidyTitle and tidyDescription, packages/shared). Said
 * before review runs so nobody is surprised by it; review's own tidy, which also fixes the
 * grammar, is what the deploy's page offers, beside the original, which the creator can keep.
 * Null when the words are already tidy or are Auto.
 */
export function tidyLine(manifest: { title: string; tagline?: string; description: string }, auto: readonly string[]): string | null {
  const changed = ([["title", manifest.title, tidyTitle], ["tagline", manifest.tagline ?? "", (text: string) => tidyDescription(text, { finalMark: false })], ["description", manifest.description, tidyDescription]] as const)
    .filter(([field, text]) => text.trim() && !auto.includes(field) && text !== PLACEHOLDER_DESCRIPTION)
    .map(([field, text, tidy]) => [field, text, tidiedOrNull(text, tidy(text))] as const)
    .filter((row): row is readonly [typeof row[0], string, string] => row[2] !== null);
  if (!changed.length) return null;
  return [`Review tidies the casing and grammar of what you wrote, and the deploy's page offers it beside yours, so you keep whichever you choose:`,
    ...changed.map(([field, text, tidied]) => `  ${field}: "${text}" reads "${tidied}"`)].join("\n");
}

/** The deploy's own page, which exists as soon as the operation does. */
function deploymentUrl(api: Api, id: string): string {
  return api.origin + deploymentPath(id);
}

function absolute(api: Api, value: string): string {
  return value.startsWith("/") ? api.origin + value : value;
}

/** Findings first, as their own events, then the outcome. The last line is
 * always one `result` or one `error`, and the exit code says whose move it is. */
async function report(op: Operation, command: string, api: Api, output: Output,
  options: { resumable?: boolean;
    /** The command that goes on from here, when only the same one does (deploy --publish --jam). */
    again?: string;
    /** The notice already said why this release does not go to review, so the result does not say it twice. */
    noReviewSaid?: boolean; timingsMs?: Record<string, number>; timedOut?: boolean; title?: string; arrive?: boolean;
    /** What the deploy's manifest said it is, for the line under a ready preview. */
    kind?: Pick<GameManifest, "kind" | "basedOn">;
    /** `status` only: the game's standing submission, once the deploy is not the news. */
    review?: Submission | null }) {
  const findings = op.findings ?? [];
  // A finished deploy is retried by nobody, so its chips say stopped rather than waiting.
  if (op.state === "failed" || op.state === "expired") output.markEnded();
  for (const finding of findings) output.emit({ type: "finding", finding });
  const uploadUrl = `${api.origin}/upload?operation=${op.id}`;
  const deploymentLink = deploymentUrl(api, op.id);
  // The exit code, retry and next command come from the protocol's one outcome
  // rule, the same one behind the website's stage and copy for this operation.
  const outcome = operationOutcome(op, findings);
  if (outcome) {
    const lead = findings.find(finding => findingLabel(finding) === "Blocker") ?? findings[0];
    /* The last line names the file and the change, not only that a check refused: an agent or
       a person reading the error alone got "Each failed check's finding names the file" and
       nothing else (launch E2E, J-opus-E2, a Unity build refused after a 48 s upload). */
    // The file too, when the sentence does not already name it.
    const file = lead?.evidence.file?.replace(/:\d+(:\d+)?$/, "");
    const named = file && !lead!.evidence.observed.includes(file) ? `${file}: ` : "";
    const said = outcome.code === "deploy_checks_failed" && lead
      ? `A check refused this upload. ${named}${lead.evidence.observed}${lead.fix ? ` ${lead.fix}` : ""}${findings.length > 1 ? ` ${findings.length - 1} more ${findings.length === 2 ? "finding is" : "findings are"} listed above.` : ""}`
      : outcome.message;
    /* Around a jam's close, the server's word on what this stopped deploy means for the jam: still
       eligible when the same build is deployed again in time, or, for a check that refused it, that
       a fixed build after the close is too late. A failure line alone read as the entry gone. */
    const message = op.closeNotice ? `${said}\n${op.closeNotice.message}` : said;
    throw new CliError(outcome.code, message, outcome.exit,
      { ...(lead ? { finding: lead } : {}), ...(outcome.next ? { next: outcome.next } : {}), retry: outcome.retry });
  }
  if (op.metadata?.keptFields.length) output.emit({ type: "notice", code: "website_metadata_kept",
    message: `Kept website changes to ${op.metadata.keptFields.join(", ")}. Run opengame pull to sync your local manifest.` });
  if (op.state === "ready") {
    // No previewUrl on a ready release means the server found it held, taken down or
    // cleaned, or could not check this time. The game page used to stand in here, under
    // "Play it at", for a release that cannot be played (review of #613). The sentence says
    // only what the CLI knows, that no link came back, because "cannot be played" was false
    // after a failed check (review of #662); the deploy's page says which it is.
    const preview = op.previewUrl ? absolute(api, op.previewUrl) : null;
    const url = preview ?? deploymentLink;
    if (options.title && options.arrive) await output.arrive(options.title);
    const review = options.review ? reviewSummary(options.review, op.releaseId) : null;
    // Said only for a world, a decomp or a mod, and not when the website's kind was kept
    // over the manifest's, since then the manifest is not what was deployed.
    const deployedAs = op.metadata?.keptFields.includes("kind") ? null : kindPhrase(options.kind?.kind, options.kind?.basedOn);
    const lines = options.review ? emitReview(options.review, output) : [];
    const stopped = Boolean(review && options.review && ["returned", "blocked"].includes(options.review.state) && options.review.releaseId === op.releaseId);
    output.emit({ type: "result", command, data: { operationId: op.id, state: op.state, done: true, gameId: op.gameId, publicId: op.publicId ?? null,
      releaseId: op.releaseId, previewUrl: preview, url, deploymentUrl: deploymentLink, uploadUrl, gameOrigin: op.gameOrigin ?? null, next: review?.next ?? null, ...(op.progress ? { progress: op.progress } : {}), findings,
      ...(options.timingsMs ? { timingsMs: options.timingsMs } : {}), ...(op.metadata ? { metadata: op.metadata } : {}),
      ...(options.review !== undefined ? { submission: options.review, review } : {}),
      // The server's word that this release will not go to review, so not live by itself.
      ...(op.noReview ? { noReview: op.noReview } : {}),
      /* A release review returned or refused leads with that: the first line read "Private
         preview ready" over the return two lines down (launch E2E, B-19). The preview link
         stays, after it. */
      message: (stopped ? [review!.message, ...lines, preview ? `Its private preview is still at ${url}` : `Its deployment page says more: ${url}`, ...(deployedAs ? [`Deployed as ${deployedAs}.`] : []), ...originLine(op)]
        : [preview ? `Private preview ready. Play it at ${url}` : `Release ready, but the server sent no preview link. Open ${url} to see why.`, ...(deployedAs ? [`Deployed as ${deployedAs}.`] : []), ...originLine(op),
        ...(review ? [review.message, ...lines] : []), ...noReviewLine(op, options.review, options.noReviewSaid)]).filter((line): line is string => Boolean(line)).join("\n") } });
    return;
  }
  const stage = op.progress?.message ?? OPERATION_STATUS[op.state].message;
  if (options.timedOut) {
    // With --jam, following the checks is not enough: a publish goes on to put it live and enter it.
    throw new CliError("checks_pending", `The checks are still running. ${stage} Follow them at ${deploymentLink}, or run opengame status --watch.${options.again ? ` To go on to publish it and enter it: ${options.again}` : ""}`, 5,
      { retry: "later", retryAfterSeconds: Math.ceil(LIMITS.platform.operations.pollIntervalMs / 1000) * 15, next: options.again ?? "opengame status --watch" });
  }
  const next = op.state === "uploading" && options.resumable === false ? null : operationNext(op, findings);
  output.emit({ type: "result", command, data: { operationId: op.id, state: op.state, done: false, gameId: op.gameId, publicId: op.publicId ?? null,
    releaseId: op.releaseId, previewUrl: null, url: deploymentLink, deploymentUrl: deploymentLink, uploadUrl, gameOrigin: op.gameOrigin ?? null, next, ...(op.progress ? { progress: op.progress } : {}), findings,
    ...(options.timingsMs ? { timingsMs: options.timingsMs } : {}), ...(op.metadata ? { metadata: op.metadata } : {}), ...(op.noReview ? { noReview: op.noReview } : {}),
    message: op.state === "uploading" ? `${options.resumable === false ? "An upload is pending in another checkout. Resume it there, or run opengame deploy here to upload this folder." : "Upload pending. Run opengame deploy to resume."}\n${deploymentLink}`
      : command === "deploy" ? [`Uploaded. The checks run on our side, so you can close this terminal.\n${stage}\nWatch them, and play the preview once it is ready, at ${deploymentLink}\nOr follow them here with opengame status --watch.`, ...originLine(op)].join("\n")
      : `${stage}\nFollow it at ${deploymentLink}, or with opengame status --watch.` } });
}

/**
 * Why this deploy's release will not go to review, for a ready result, unless a notice already
 * said it. Said beside a standing review of an older release, and named apart from it: `status`
 * on a published jam game whose new build stays private after the close showed the old review
 * alone, and never why the new build cannot go live (Greptile on opengamehq/opengame#136).
 */
export function noReviewLine(op: Operation, review: Submission | null | undefined, said = false): string[] {
  if (!op.noReview || said) return [];
  const message = terminalText(op.noReview.message);
  if (!review || !op.releaseId) return [message];
  return review.releaseId === op.releaseId ? [] : [`This deploy, release ${op.releaseId.slice(0, 8)}: ${message}`];
}

/** What happens before the next operation read.
 * A pace that reaches the deadline is the end of the watch, not another read.
 * Sleeping that remainder and then reading is how a timer that wakes early
 * turns one unchanged answer into a second request, and a few milliseconds
 * left into a spin. `delay` is the poll interval, or the time still owed to
 * an unchanged cursor; zero means the pace has elapsed. */
export function nextWatchWait(now: number, deadline: number, delay: number): { read: boolean; waitMs: number } {
  const left = Math.max(0, deadline - now);
  if (left === 0 || delay >= left) return { read: false, waitMs: delay > 0 ? left : 0 };
  return { read: true, waitMs: delay };
}

/** Follow an operation until it ends or the watch window closes. Progress is
 * the stage in words, emitted when it changes; saves take the lock briefly. */
async function watch(api: Api, token: string, initial: Operation, output: Output, persist?: (op: Operation) => Promise<void>, timeoutMs = LIMITS.platform.operations.watchTimeoutMs) {
  let op = initial;
  const deadline = Date.now() + timeoutMs;
  const describe = (value: Operation) => `${value.progress ? `${value.progress.code}:${value.progress.message}` : value.state}${output.json ? "" : JSON.stringify(value.checks ?? [])}`;
  const say = (value: Operation) => output.emit({ type: "progress", stage: value.progress?.code ?? value.state, operation: value.id,
    message: output.json ? value.progress?.message ?? OPERATION_STATUS[value.state].message
      : terminalDeploymentChecklist({ state: value.state, stage: value.progress?.code, checks: value.checks }) });
  if (!terminal(op) && op.state !== "uploading") say(op);
  /* How long to leave the server alone. A cursor the server moved is read again at once: that
     read is a held wait (waitMs), answered when something changes, so it costs nothing while
     nothing does, and a hold that ran its length unchanged is read again at once too. Everything
     else waits: an older server with no cursor, a cursor answered unchanged early (a stale
     proxy, a wait cut short) and a failed read. Those waits double while nothing said changes,
     up to deployProgress.pollMaxMs nominal, and are jittered (pollDelayMs), so a deadline rush of
     terminals does not ask on one beat; a Retry-After the server sends is honoured when it asks
     for longer. A change starts the doubling again. Backing off never costs the watch the last
     read the plain interval would have made before its deadline (lastRead). */
  const { pollIntervalMs } = LIMITS.platform.operations;
  const capMs = LIMITS.platform.deployProgress.pollMaxMs;
  const lastRead = (floor: number, paced: number) => lastWatchRead(floor, paced, deadline);
  let misses = 0;
  let quiet = 0;
  let readNotBefore = op.waitCursor ? 0 : Date.now() + pollDelayMs(pollIntervalMs, 0, capMs);
  while (!terminal(op) && op.state !== "uploading" && Date.now() < deadline) {
    // A cursor is only a change marker: reconnects carry the bearer token again.
    const step = nextWatchWait(Date.now(), deadline, Math.max(0, readNotBefore - Date.now()));
    if (step.waitMs) await sleep(step.waitMs);
    if (!step.read) break;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const heldMs = Math.min(LIMITS.platform.operations.waitTimeoutMs, remaining);
    const path = `/api/v1/operations/${op.id}` + (op.waitCursor ? `?after=${op.waitCursor}&waitMs=${heldMs}` : "");
    let next: Operation;
    const readStarted = Date.now();
    try {
      next = operation((await api.json(path, { token, signal: AbortSignal.timeout(remaining) })).operation, op.id);
      misses = 0;
    } catch (error) {
      // One failed read of a deploy that is still running is not the deploy
      // failing. Keep following it through a few, and stop on the fourth in a row.
      if (Date.now() >= deadline) break;
      // The token's spent minute is one of those: an upload of many files can end having used all of it.
      const passing = error instanceof CliError && (error.exitCode === 5 ? error.retry !== "never" && error.retry !== "after-fix"
        : error.code === "rate_limited" && (error.retryAfterSeconds ?? 60) <= 60);
      if (passing && ++misses <= WATCH_MISSES) {
        const now = Date.now();
        readNotBefore = lastRead(now + retryWaitMs(error.retryAfterSeconds, pollIntervalMs, now, Infinity),
          now + retryWaitMs(error.retryAfterSeconds, pollDelayMs(pollIntervalMs, misses - 1, capMs), now, Infinity));
        continue;
      }
      throw error;
    }
    const news = describe(next) !== describe(op);
    // A hold the server kept for most of what was asked is not a stale answer.
    const heldFull = Boolean(op.waitCursor) && Date.now() - readStarted >= heldMs / 2;
    quiet = news || heldFull ? 0 : quiet + 1;
    if (news && !terminal(next)) say(next);
    // Older servers omit the cursor and keep the original polling contract.
    const from = !next.waitCursor ? Date.now() : readStarted;
    readNotBefore = next.waitCursor && next.waitCursor !== op.waitCursor ? 0
      // A stale proxy or prematurely answered wait must not turn reconnect into a busy loop.
      : lastRead(from + pollIntervalMs, from + pollDelayMs(pollIntervalMs, quiet, capMs));
    // Only what remember() records can change the project file. Skipping the
    // lock on an unchanged poll keeps status --watch quick beside a running deploy.
    const changed = next.state !== op.state || next.gameId !== op.gameId || JSON.stringify(next.metadata) !== JSON.stringify(op.metadata);
    op = next;
    if (changed) await persist?.(op);
  }
  return { op, timedOut: !terminal(op) && op.state !== "uploading" };
}

/** Consecutive failed reads a watch rides out before it reports exit 5. */
export const WATCH_MISSES = 3;
/** How long before its deadline a backed-off watch makes the read its interval still allowed. */
const WATCH_LAST_READ_MS = 1_000;

/** When a backed-off watch reads next: `paced`, unless that falls in the deadline's last
 * WATCH_LAST_READ_MS while the plain interval (`floor`) would have read before the deadline.
 * A read sent a few milliseconds before the deadline is aborted by it, so a jittered pace
 * that landed there lost the read as surely as one that landed after. Never before `floor`. */
export function lastWatchRead(floor: number, paced: number, deadline: number): number {
  return paced < deadline - WATCH_LAST_READ_MS || floor >= deadline ? paced : Math.max(floor, deadline - WATCH_LAST_READ_MS);
}

/** How long the CLI waits before each round of resuming an upload whose connection dropped. */
const RESUME_WAITS_S = [5, 15, 30, 60] as const;
/** How many of those rounds this run takes: OPENGAME_UPLOAD_RESUME_ROUNDS, 0 to stop at the
 * first drop (a CI job that would rather fail fast and rerun), all four by default. */
function resumeRounds(): number {
  const raw = process.env.OPENGAME_UPLOAD_RESUME_ROUNDS;
  if (raw === undefined || raw === "") return RESUME_WAITS_S.length;
  const rounds = Number(raw);
  if (!Number.isInteger(rounds) || rounds < 0 || rounds > RESUME_WAITS_S.length) {
    throw new CliError("invalid_flag", `Set OPENGAME_UPLOAD_RESUME_ROUNDS to a whole number from 0 to ${RESUME_WAITS_S.length}, or leave it unset.`, 2);
  }
  return rounds;
}
/** A failure the link caused, which the same deploy can pick up again: never a refusal. */
function resumableDrop(error: unknown): error is CliError {
  return error instanceof CliError && error.retry === "later" && error.exitCode === 5 &&
    ["network", "upload_interrupted", "temporarily_unavailable"].includes(error.code);
}
/** The 429s an allowance gives, which the database raises before a deploy exists (lib/platform/deploy.ts DATABASE_REFUSALS). */
const ALLOWANCE_REFUSALS = ["deploy_rate_limited", "deploy_day_limited", "deploy_token_day_limited", "preview_day_limited", "scan_budget_exhausted", "platform_scan_budget_exhausted", "storage_budget_exhausted"] as const;
class DeadUpload extends Error { constructor(readonly cause: CliError) { super(cause.message); } }

/** The terminal's answer to "minor, patch or major": p or patch, major, and anything else, Enter
 * included, a minor, as a deploy that says nothing is (20261211171322_release_numbers_from_first_publish.sql).
 * A major is the one kind that takes the whole word, since it is the one players should notice. */
export function releaseAnswer(text: string): "major" | "minor" | "patch" {
  const answer = text.trim().toLowerCase();
  return answer === "major" ? "major" : answer === "p" || answer === "patch" ? "patch" : "minor";
}

export async function deployCommand(command: "deploy" | "status", root: string, flags: Flags, output: Output) {
  const started = performance.now();
  const timings: Record<string, number> = {};
  const timed = async <T>(stage: string, action: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try { return await action(); }
    finally { timings[stage] = Math.round(performance.now() - start); }
  };
  const assetPlan = assetPlanFlag(flags);
  if (assetPlan && flags.vendor) throw new CliError("conflicting_flags", "Use an asset plan without --vendor; the explicit asset plan preserves exported file paths and bytes.", 2);
  const key = typeof flags["idempotency-key"] === "string" ? flags["idempotency-key"] : undefined;
  if (key !== undefined && !validKey(key)) throw new CliError("invalid_idempotency_key", "Use letters, numbers, dots, colons, hyphens or underscores in --idempotency-key.");
  const metadata = flags.metadata ?? "preserve";
  const requestedTimeout = flags.timeout === undefined ? LIMITS.platform.operations.watchTimeoutMs : Number(flags.timeout) * 1000;
  if (!Number.isFinite(requestedTimeout) || requestedTimeout < 1000 || requestedTimeout > LIMITS.platform.operations.watchTimeoutMs) {
    throw new CliError("invalid_flag", `Use --timeout with a number of seconds from 1 to ${LIMITS.platform.operations.watchTimeoutMs / 1000}.`);
  }
  const timeout = Math.ceil(requestedTimeout);
  if (flags.wait && flags["no-wait"]) throw new CliError("conflicting_flags", "Use --wait or --no-wait, not both. A deploy returns once the upload is in unless you pass --wait.", 2);
  /* --publish waits for the checks and then for review, so it cannot also return at once. Its
     answers are read before anything is uploaded, so a flag the server would refuse costs
     nothing; the jam's flags mean nothing without it. */
  if (flags.publish && flags.preview) throw new CliError("conflicting_flags", "Use --publish or --preview, not both. A preview never goes live by itself.", 2);
  if (flags.publish && flags["no-wait"]) throw new CliError("conflicting_flags", "Use --publish or --no-wait, not both. --publish waits for review and publishes when it passes.", 2);
  /* Only the jam's flags and the banner style: deploy's own --title, --description and --genre
     write a missing opengame.json, so the game then has those words and publishing them again
     would be refused. The banner style is never in opengame.json, so it only answers the publish. */
  const jamFlags = ["no-jam", "track", "models", "sponsor", "sponsor-email", "sponsor-post", "banner-style"];
  const publishing = command === "deploy" && flags.publish ? publishAnswers(Object.fromEntries(Object.entries(flags).filter(([name]) => jamFlags.includes(name)))) : null;
  const strayJam = [...EVENT_FLAGS, ...jamFlags].find(name => flags[name] !== undefined);
  if (command === "deploy" && !publishing && strayJam) throw new CliError("conflicting_flags", `--${strayJam} answers the publish step, so it goes with --publish.`, 2);
  const wish = publishing ? eventFlag(flags) : null;
  /* --unlisted rides on the deploy's own request, so the game is unlisted the moment the server
     has it, before review or automatic publication can make it live (20261220235500). Until
     20 Dec 2026 it went with --publish only and was set once the deploy read ready, which is
     the read that submits it: a confident release could already be public by then. */
  unlistedAlone(flags);
  // --timeout only ever meant how long to watch, so a job that sets it is asking to wait.
  const wait = Boolean(flags.wait) || Boolean(publishing) || (!flags["no-wait"] && flags.timeout !== undefined);
  if (metadata !== "preserve" && metadata !== "local") throw new CliError("invalid_metadata", "Use --metadata=preserve or --metadata=local.");
  /* Read before anything is built, so a file that is missing or too long costs nothing. */
  let notes = command === "deploy" ? await notesFlag(flags) : undefined;
  let updateTitle = command === "deploy" ? titleFlag(flags) : undefined;
  /* A minor unless asked (20261211171322_release_numbers_from_first_publish.sql): a deploy that
     says nothing is a minor, so an agent or a script that never asks still counts 1.0, 1.1, 1.2. */
  const kinds = (["major", "minor", "patch"] as const).filter(kind => flags[kind]);
  if (command === "deploy" && kinds.length > 1) throw new CliError("conflicting_flags", `A version is one of major, minor or patch, not ${kinds.map(kind => `--${kind}`).join(" and ")}. Pass one of them.`, 2);
  let release: "major" | "minor" | "patch" | undefined = command !== "deploy" ? undefined : kinds[0];
  const api = new Api();
  /* opengame.json's related games, linked beside the deploy's checks (below), and waited for
     before the deploy says anything final, so no request outlives the command. */
  let linking: Promise<void> | null = null;
  try {
    if (command === "deploy") {
      const initialized = await ensureDeployManifest(root, flags, output);
      if (initialized) output.emit({ type: "notice", code: "initialized", message: initialized.message });
    }
    let active = await timed("credentials", () => activeToken(api.origin, Boolean(flags["token-stdin"])));
    if (!active && command === "deploy") {
      await output.intermediate(() => authCommand("login", { "no-browser": flags["no-browser"] ?? false }, output));
      active = await activeToken(api.origin, false);
    }
    if (!active) throw new CliError("not_signed_in", "Run opengame login, or supply OPENGAME_TOKEN.", 3, { next: "opengame login" });
    const token = active.token;
    api.tokenSource = active.source;
    /* Before anything is built or uploaded, so a closed event or an answer it lacks costs nothing. */
    let entry: ReadyEntry | null = null;
    if (wish) {
      const gameId = (await readProject(root, api.origin)).gameId ?? null;
      const slug = await folderGenre(root);
      /* An update of a live game on Auto carries the live genre forward, so the server's answer about
         it is final before anything is uploaded. A token that may not read the game leaves it to review. */
      const live = gameId !== null && (slug === null || slug === "auto")
        && await readGame(api, token, gameId).then(game => game.publication?.state === "published", (error: unknown) => { if (error instanceof CliError && error.exitCode === EXIT.server) throw error; return false; });
      entry = await checkEntry(api, token, { wish, gameId, title: "this game", kind: await folderKind(root),
        genre: live ? "live" : slug === null || slug === "auto" ? slug : { slug, from: "file", sure: gameId === null || metadata === "local" },
        command: sameCommand("opengame deploy", root, flags), nothing: "Nothing was published." }, output);
    }
    /* What goes on from here once the upload is in: a publish of this folder's game, never the deploy
       again, which starts a second one when the checks have ended in between. Of a deploy's own
       flags the banner is the one a publish takes the same way: its title, description and genre
       only fill in a missing manifest. */
    const publishFlags: Record<string, string | boolean> = flags["banner-style"] !== undefined ? { "banner-style": flags["banner-style"] } : {};
    const goOn = entry ? entryCommand(sameCommand("opengame deploy", root, flags), entry) : "opengame deploy";
    const persist = async (op: Operation) => { await updateProject(root, api.origin, state => remember(op, state)); };
    if (command === "status") {
      await showAllowance(api, token, output);
      // Read without the deploy's lock, so status works beside a running deploy.
      const state = await readProject(root, api.origin);
      if (!state.deploy?.operationId || (state.deploy.terminal && state.gameId)) {
        if (state.deploy && !state.deploy.terminal) throw new CliError("upload_pending", "Your deploy was saved before the server answered. Run opengame deploy to resume it.", undefined, { next: "opengame deploy" });
        // The newest deploy from this folder was refused at the door: say that, and when the
        // allowance frees up, before the game's own state (which is the deploy before it).
        const refusal = state.deploy && !state.deploy.operationId && state.deploy.refused ? refusalLine(state.deploy.refused) : null;
        if (refusal && !state.gameId) {
          const saved = state.deploy!.refused!;
          throw refusal.retryAfterSeconds !== undefined
            ? new CliError(saved.code, refusal.message, EXIT.rateLimited, { retry: "later", retryAfterSeconds: refusal.retryAfterSeconds, next: "opengame deploy" })
            : saved.retryAfterSeconds === undefined ? new CliError(saved.code, refusal.message, EXIT.rateLimited)
            : new CliError("not_linked", `${refusal.message} No game exists for this folder yet.`, undefined, { next: "opengame deploy" });
        }
        if (refusal) output.emit({ type: "notice", code: "deploy_refused", message: refusal.message });
        if (!state.gameId) throw new CliError("not_linked", "Run opengame deploy to create a game, or opengame link --game <id> to use an existing game.");
        const game = await readGame(api, token, state.gameId);
        // Nothing plays and nothing is taken: not a "ready preview", which is what this said.
        refuseRemoved(game);
        const deadline = Date.now() + timeout;
        // Where the game itself stands, before its newest deploy: published and where, or
        // on its way there. The deploy below can be a draft of the next release.
        if (game.publication) output.emit({ type: "notice", code: "publication", message: publicationLine(game.publication, game.title) });
        // A server new enough to report review that left it out is saying this credential
        // may not read it (a deploy-only token). Said, so silence is not read as "no review".
        if (game.status && game.submission === undefined) output.emit({ type: "notice", code: "review_unreadable",
          message: "This token cannot read the game's review. Use a token with read or submit access to see it here." });
        /* And its review. status read only the deploy, so a release a reviewer had returned
           reported "Private preview ready" and exit 0, while the skills told agents that
           status --watch follows review. Once the deploy is ready (or there is none), the
           standing submission is followed under --watch until it settles or the watch
           window closes; a person can take days, so the window closing is not an error. */
        const follow = async (ready: boolean) => {
          let review = game.submission;
          if (review && ready && flags.watch) review = await followReview(api, token, review, output, deadline);
          return review;
        };
        if (game.latestOperation) {
          const latest = operation((await api.json(`/api/v1/operations/${game.latestOperation.id}`, { token })).operation, game.latestOperation.id);
          const ours = state.deploy?.operationId === latest.id ? persist : undefined;
          if (ours) await ours(latest);
          if (flags.watch) await output.face();
          const watched = flags.watch ? await watch(api, token, latest, output, ours, timeout) : { op: latest, timedOut: false };
          // This checkout's own deploy: save its achievements if the deploy that made it could not.
          if (ours) await syncAchievements(api, token, root, watched.op, state.deploy!.request.manifest.achievements, output);
          // And link the related games its opengame.json lists, which a plain first deploy could not:
          // OpenGame names a new game only once its checks start (review of #2868).
          if (ours) await linkPending(api, token, root, watched.op, output);
          const review = watched.op.state === "ready" ? await follow(true) : game.submission;
          await report(watched.op, command, api, output, { resumable: false, timedOut: watched.timedOut, title: game.title, arrive: latest.state !== "ready",
            ...(game.submission !== undefined ? { review } : {}) });
        } else {
          const review = await follow(true);
          const summary = review ? reviewSummary(review, null) : null;
          const lines = review ? emitReview(review, output) : [];
          const where = game.status ? `${game.status.label}. ${game.status.message}` : `${game.visibility}.`;
          output.emit({ type: "result", command, data: { gameId: game.id, publicId: game.publicId, visibility: game.visibility, operationId: null, done: true,
            publication: game.publication, url: game.publication?.url ?? api.origin + creatorGamePath(game), next: summary?.next ?? "opengame deploy",
            ...(game.status ? { status: game.status } : {}), ...(review !== undefined ? { submission: review, review: summary } : {}),
            message: [summary ? summary.message : game.publication ? "Run opengame deploy to upload a new build." : `${game.title}: ${where} Run opengame deploy to upload a new build.`, ...lines].join("\n") } });
        }
        return;
      }
      const op = (await readSavedOperation(api, token, root, state))!;
      if (flags.watch) await output.face();
      const watched = flags.watch ? await watch(api, token, op, output, persist, timeout) : { op, timedOut: false };
      await syncAchievements(api, token, root, watched.op, state.deploy.request.manifest.achievements, output);
      await linkPending(api, token, root, watched.op, output);
      // The arrival plays once, when this command saw the preview become ready.
      await report(watched.op, command, api, output, { timedOut: watched.timedOut, title: state.deploy.request.manifest.title, kind: state.deploy.request.manifest, arrive: op.state !== "ready" });
      return;
    }
    const limits = await timed("limits", () => serverLimits(api, token));
    await ensureProjectIgnored(root);
    // Create and upload under the lock, which keeps a second process from
    // replacing the saved retry key. Watching happens after it is released.
    // The operation whose page was given, so a restarted upload's new deploy is given too.
    let announced: string | null = null;
    /* Why this deploy will not enter the jam, when the server knows already: a mod, the entry
       limit, the jam's window. Review runs anyway and the game can go to the marketplace, so it
       is a notice and not a stop, said once, before review rather than at the details step
       after it. Older servers send nothing. */
    let jamSaid = false;
    let reviewSaid = false;
    let closeSaid: string | undefined;
    const sayJam = (op: Operation) => {
      /* The server's own answer that this build will not go to review (a jam's close that holds
         the game), said once, the moment any answer carries it: before that, the terminal had
         nothing but "goes to review" while the deploy's page said the build stays a preview. */
      /* Kept for an upload that is interrupted after this answer (the resume loop below), and
         cleared by an answer without one: a deploy started again from changed files is not the
         one the notice was about. */
      closeSaid = op.closeNotice?.message;
      if (!reviewSaid && op.noReview) {
        reviewSaid = true;
        // Settled is final; anything else passes by itself (the day's allowance, a pause), so it is a wait.
        output.emit({ type: "notice", code: op.noReview.settled ? "release_not_reviewed" : "review_not_started", message: op.noReview.message });
      }
      if (jamSaid || !op.jamNotice) return;
      jamSaid = true;
      output.emit({ type: "notice", code: "jam_not_entered", message: op.jamNotice.message });
    };
    /* The key of the deploy this run is uploading, once it has one. The folder lock is let go
       between resume rounds, for up to a minute, and another deploy from the same folder can
       replace the saved deploy in that time; a round resumes only the deploy this run started
       (Greptile on opengamehq/opengame#20), and stops when that is gone. */
    let ownKey: string | undefined;
    /* The related list of the opengame.json this run packed, which the request never carries
       (withoutCover); null when this run resumed a saved deploy and packed nothing. */
    let fileRelated: string[] | undefined | null = null;
    /* A deploy already on its way carries the request it was made with, and --unlisted rides on
       the request, so following one that did not ask for it would drop the flag without a word
       and let the game go live public: the case --unlisted on the request was made for (review
       of 20261220235500). Said, with the command that unlists it now. Every path that follows a
       saved deploy instead of making a new request asks this first: the recovery of an oversized
       file upload the server already holds returned before it, and a plain deploy --unlisted
       then followed a public request (Greptile on opengamehq/opengame#197 and #198). */
    const refuseUnlistedRide = (saved: { request: object } | undefined) => {
      if (command !== "deploy" || !flags.unlisted || (saved?.request as { listing?: string } | undefined)?.listing === "unlisted") return;
      throw new CliError("conflicting_flags", "This folder's last deploy is still on its way and did not ask for Unlisted, so --unlisted cannot ride on it. Run opengame listing unlisted to unlist the game now, then deploy again if anything changed.", 2, { next: "opengame listing unlisted" });
    };
    /* --preview rides on the request in the same way, and the other way round matters as much: a
       saved ordinary deploy followed under --preview goes to review and can go live, and a saved
       preview followed by a plain deploy never does. So neither follows the other. */
    const previewing = Boolean(flags.preview);
    const otherKind = (saved: { request: object } | undefined) => command === "deploy" && saved !== undefined
      && Boolean((saved.request as { preview?: boolean }).preview) !== previewing;
    const refusePreviewRide = (saved: { request: object } | undefined) => {
      if (!otherKind(saved)) return;
      throw previewing
        ? new CliError("conflicting_flags", "This folder's last deploy is already on its way to review, so --preview cannot make it private. Follow it with opengame status --watch, then run opengame deploy --preview again.", 2, { next: "opengame status --watch" })
        : new CliError("conflicting_flags", "This exact build is already up as a private preview, so nothing was uploaded again. Once its checks pass, send it to review with opengame submit --release <id>; opengame status prints the id.", 2, { next: "opengame status --watch" });
    };
    const upload = (restarted: boolean, pinned?: string) => withProject(root, api.origin, async (state, save) => {
      // Keep the exact checked bytes for this attempt. The disk copy remains
      // necessary for another process to resume, but re-reading and hashing it
      // immediately wastes a full archive read before every first upload.
      let freshArchive: PackedArchive | undefined;
      const saved = state.deploy;
      if (pinned && saved?.key !== pinned) {
        throw new CliError("project_busy", "Another deploy from this folder replaced this upload while it waited to resume, so this one stopped. Run opengame status to follow that deploy.", undefined, { next: "opengame status --watch" });
      }
      // Resume only a deploy whose bytes have not reached the server. One that is
      // queued or checking (after --no-wait, or a watch the shell killed) used to
      // be resumed too, and the next plain deploy re-reported that build instead
      // of uploading the edits made since.
      let resume = resumesSavedDeploy(saved, pinned ?? key);
      const incompatibleFileUpload = Boolean(resume && saved?.transport && saved.request.byteSize > LIMITS.platform.incrementalUpload.archiveBytesMax);
      if (incompatibleFileUpload && saved) {
        if (saved.operationId) {
          const latest = operation((await api.json(`/api/v1/operations/${saved.operationId}`, { token })).operation, saved.operationId);
          if (remember(latest, state)) await save();
          if (latest.state !== "uploading") {
            refuseUnlistedRide(saved);
            refusePreviewRide(saved);
            return { op: latest, title: saved.request.manifest.title,
              achievements: saved.request.manifest.achievements, kind: saved.request.manifest };
          }
        }
        if (saved.unityAssets) throw new CliError("bundle_limit", "The saved asset plan has too many boot bytes for server file assembly. Move more boot files into the external asset plan, then deploy that plan with a new --idempotency-key.", 1);
        if (key) throw new CliError("bundle_limit", "The saved file upload exceeds the server assembly limit. Run opengame deploy without --idempotency-key to start a new direct ZIP upload.", 2);
        // A key identifies both bytes and transport. Reusing it for ZIP would
        // conflict with the operation that still has the old file manifest.
        saved.terminal = true;
        await save();
        resume = false;
        restarted = true;
        output.emit({ type: "notice", code: "upload_restarted", message: "The saved file upload exceeds the server assembly limit. Starting a new direct ZIP upload from your current files." });
      }
      /* An interrupted deploy of the other kind is not the one that was asked for, so this starts
         afresh rather than resume it. Its own operation, if it has one, goes on or expires as it was. */
      if (resume && otherKind(saved)) {
        if (key) throw new CliError("conflicting_flags", `The deploy saved under this --idempotency-key ${previewing ? "is not" : "is"} a private preview. Use a new --idempotency-key.`, 2);
        saved!.terminal = true;
        await save();
        resume = false;
        restarted = true;
        output.emit({ type: "notice", code: "upload_restarted", message: previewing ? "The last deploy in this folder is not a private preview, so it was not resumed. Starting a private preview from your current files."
          : "The last deploy in this folder is a private preview, so it was not resumed. Starting a deploy from your current files." });
      }
      if (resume && assetPlan && !saved?.unityAssets) {
        throw new CliError("conflicting_flags", "The saved upload uses a different delivery route. Use a new --idempotency-key for the asset plan.", 2);
      }
      if (resume && saved?.unityAssets) await assertUnitySourceRoot(root, saved.unityAssets.sourceRoot);
      if (resume && assetPlan && saved?.unityAssets) {
        // A saved plan was held to its lane's limits when it began. It is read at the most the lane
        // ever admitted, so this command never calls a plan the server took malformed
        // (unity_assets_plan) because limits were lowered since or a role read failed on resume.
        // Reading is not admitting: the replay below goes to the server, which holds it to the
        // lane's counts today and says so in its own words when the plan is past them.
        const selected = await readUnityAssetPlan(saved.unityAssets.sourceRoot, root, assetPlan.plan, { unityOnly: assetPlan.unityOnly, output, allowance: "served" });
        if (selected.delivery !== planDelivery(saved.unityAssets) ||
            unityInputDigest(saved.request, selected.assets, selected.delivery) !== saved.unityAssets.inputDigest) {
          throw new CliError("build_changed", "The selected asset plan differs from this saved deploy. Use a new --idempotency-key to upload the changed assets.", 1);
        }
      }
      let prepared: Awaited<ReturnType<typeof prepareDeploy>> | undefined;
      if (!resume) {
        // Expiry creates a new operation, not a different partition. The saved
        // paths are already validated, but their current bytes are re-read and
        // rehashed just like an explicit plan before rebuilding this attempt.
        const retainedAssets = restarted && saved?.unityAssets && !assetPlan
          ? saved.unityAssets.assets.map(file => file.path) : undefined;
        if (retainedAssets) await assertUnitySourceRoot(root, saved!.unityAssets!.sourceRoot);
        // Read the saved operation once before replacing it, so a candidate it
        // produced since the last command lends its metadata revision (REL-5).
        if (saved?.operationId && !saved.terminal) {
          try {
            const latest = operation((await api.json(`/api/v1/operations/${saved.operationId}`, { token })).operation, saved.operationId);
            if (remember(latest, state)) await save();
          } catch (error) { if (!(error instanceof CliError) || error.exitCode !== 5) throw error; }
        }
        const workDirectory = join(root, ".opengame");
        await mkdir(workDirectory, { recursive: true, mode: 0o700 });
        await sweepPackaging(workDirectory, saved && !saved.terminal && !saved.uploaded ? saved.request.sha256 : undefined);
        prepared = await timed("prepare", () => prepareDeploy(root, output, !flags["no-build"], { vendor: Boolean(flags.vendor), incremental: limits.incrementalUpload && !incompatibleFileUpload, noBuild: Boolean(flags["no-build"]), install: !flags["no-install"], workDirectory,
          /* A restart keeps the plan the saved deploy used, of whatever kind, with its
             delivery named: left to the default, which only a Unity plan passes, a large-game
             plan deploy chose by itself could never be restarted. */
          unityAssets: assetPlan?.plan ?? retainedAssets, unityOnly: assetPlan?.unityOnly ?? (retainedAssets ? false : undefined),
          autoAssets: !assetPlan && !retainedAssets && limits.externalAssets.includes("large-game-v1"), delivery: retainedAssets ? planDelivery(saved!.unityAssets) : undefined,
          allowance: limits.externalAssetAllowance }));
        // The same bytes are already being checked: follow that deploy rather than
        // spend a second scan on an identical build.
        if (!key && !restarted && saved && !saved.terminal && saved.uploaded && (saved.unityAssets?.inputDigest ?? saved.request.sha256) === (prepared.archive.unityAssets?.inputDigest ?? prepared.archive.sha256)) {
          resume = true;
          await prepared.archive.dispose();
        }
      }
      if (resume) { refuseUnlistedRide(saved); refusePreviewRide(saved); }
      if (!resume) {
        const { manifest, archive } = prepared!;
        fileRelated = manifest.related;
        await timed("cache", () => cacheArchive(root, archive.sha256, archive, archive.packaging));
        freshArchive = { file: join(root, ".opengame", `${archive.sha256}.zip`), byteSize: archive.byteSize, sha256: archive.sha256, blocks: archive.blocks };
        /* An archive that goes in one PUT, or by the file transport, is small, and is kept
           in memory from here as it always was, so this attempt sends exactly the bytes it
           checked even if the cached copy is overwritten under it. A larger one is read a
           part at a time, each block checked against the digest taken as it was written. */
        if (archive.byteSize <= Math.max(LIMITS.platform.deploy.multipart.aboveBytes, archive.incremental || archive.unityAssets ? LIMITS.platform.incrementalUpload.archiveBytesMax : 0)) {
          freshArchive.bytes = await wholeArchive(freshArchive);
        }
        const previousHash = state.deploy?.request.sha256;
        const provisional = await provisionalFields(root, manifest);
        /* A person at a terminal deploying a new version of a game is asked what changed, once
           the build is done, so the answer is about the build in front of them. Nobody else
           is asked: an agent or a script says it with --notes, or says nothing. A first deploy
           is not asked either, since there is nothing yet for it to have changed. */
        /* An empty --notes "" is an answer too: nothing changed worth saying, so no question. */
        const answered = flags.notes !== undefined || flags["notes-file"] !== undefined;
        if (notes === undefined && !answered && state.gameId && !output.json && !agentMode() && process.stdin.isTTY) {
          /* The headline first, short, then the details: how a changelog reads on the tab. */
          /* Minor, patch or major first, since it is what the version is called on the tab (1.3,
             1.2.1 or 2.0). Enter is a minor, as a deploy that says nothing is. */
          if (!release) release = releaseAnswer(await ask("What kind of update is this? After 1.2, a minor update is 1.3, a patch (fixes only) 1.2.1 and a major (a big new version) 2.0. (Enter for minor, p for patch, major for major)"));
          if (updateTitle === undefined) updateTitle = boundedTitle(await ask("Name this update in a few words (optional, Enter skips):")) ?? undefined;
          notes = boundedNotes(await askLines("What changed in this version? (optional)",
            "Players see it on the game's Updates tab. Markdown works; links aren't allowed. An empty line finishes; Enter now skips.")) ?? undefined;
        }
        state.deploy = { key: restarted || !key ? randomUUID() : key, ...(archive.unityAssets ? { transport: planDelivery(archive.unityAssets), unityAssets: archive.unityAssets } : archive.incremental ? { transport: "files" as const } : {}), request: { ...(state.gameId ? { gameId: state.gameId } : {}), byteSize: archive.byteSize,
          fileCount: archive.fileCount, sha256: archive.sha256,
          // Build commands are local instructions, not game metadata. The cover is not
          // anything any more: OpenGame makes it after approval (archive.ts says so once).
          manifest: withoutCover({ ...manifest, ...(manifest.build ? { build: { output: manifest.build.output } } : {}) }),
          metadataRevision: state.metadataRevision ?? null, metadata, ...(command === "deploy" && flags.unlisted ? { listing: "unlisted" as const } : {}),
          ...(command === "deploy" && flags.preview ? { preview: true as const } : {}),
          ...(provisional.length ? { provisional } : {}),
          ...(notes ? { notes } : {}),
          ...(updateTitle ? { updateTitle } : {}),
          ...(release ? { release } : {}),
          /* One archive to storage: ask for parts where the server takes them. The server
             still sends anything at or under multipart.aboveBytes as one PUT. */
          ...(limits.archiveParts && !archive.unityAssets && !archive.incremental ? { multipart: true as const } : {}) } };
        await save();
        if (previousHash && previousHash !== archive.sha256) {
          await unlink(join(root, ".opengame", `${previousHash}.zip`)).catch(() => {});
          await unlink(join(root, ".opengame", `${previousHash}.packaging.json`)).catch(() => {});
        }
      } else output.emit({ type: "notice", code: "resuming_deploy", message: saved?.uploaded
        ? "This build is already being checked. Following that deploy."
        : "Resuming the saved deploy with its original archive. Use a new --idempotency-key to deploy newer edits." });
      const pending = state.deploy!;
      ownKey = pending.key;
      if (pending.request.metadata === "local") output.emit({ type: "notice", code: "local_metadata_selected",
        message: "This deploy uses your local metadata, replacing the website values when its candidate is prepared." });
      if (pending.request.byteSize > limits.archiveBytesMax || pending.request.fileCount > limits.fileCountMax) throw new CliError("bundle_limit", "This build exceeds the server's current size or file limit. Reduce the build, then deploy with a new --idempotency-key.", 1);
      /* A resume whose archive is gone asks the server where its operation stands before
         anything reads the archive: the per-file and asset transports read it before the
         create, and a deploy whose bytes landed while its answer was lost needs none of it.
         One that can still make a release (queued, checking, ready) is followed, and so is
         one that failed, which is that deploy's answer. One whose upload window closed starts
         again from the current files, as a dead upload does. One still uploading goes on,
         meets the missing archive, and starts again the same way (the catch below).

         An answer that does not come stops here with the saved key kept, to run again. It
         used to be read as "still uploading", and a deploy whose bytes had landed was started
         a second time under a new key, spending another of the day's deploys (Greptile on
         opengamehq/opengame#41, 26 Nov 2026).

         A deploy whose create landed but whose answer never came has no operation saved to
         ask about, so it starts again under a new key, and the operation it left holds its
         bytes only until its upload window closes. */
      if (resume && !freshArchive && pending.operationId && !pending.uploaded && !(await archiveOnDisk(root, pending))) {
        const latest = await api.json(`/api/v1/operations/${pending.operationId}`, { token })
          .then(body => operation(body.operation, pending.operationId!))
          .catch((error: unknown) => {
            if (error instanceof CliError && error.exitCode !== 5) throw error;
            throw new CliError("temporarily_unavailable", "The saved deploy’s archive is no longer in .opengame, and OpenGame could not say whether its upload finished, so nothing was started again. Run opengame deploy again in a minute; it keeps the same deploy.", 5,
              { retry: "later", retryAfterSeconds: 60, next: goOn });
          });
        if (remember(latest, state)) await save();
        if (latest.state === "expired") throw new DeadUpload(new CliError("upload_expired", "its upload window closed and its archive is no longer in .opengame"));
        if (latest.state !== "uploading") return { op: latest, title: pending.request.manifest.title, achievements: pending.request.manifest.achievements, kind: pending.request.manifest };
      }
      try {
        const assetUpload = pending.transport !== undefined && pending.transport !== "files";
        const delivery = planDelivery(pending.unityAssets);
        if (assetUpload) await assertUnitySourceRoot(root, pending.unityAssets!.sourceRoot);
        /* No statement is sent since 16 Nov 2026: a Kaigen plan asked for its publication
           statement here and the server refused one without it. --accept-statement is still
           read by the parser so a command written for an older CLI runs, and is ignored. */
        const fileUpload = pending.transport === "files" || assetUpload;
        const archiveBytes = fileUpload ? await wholeArchive(freshArchive ?? await timed("restore", () => cachedArchive(root, pending))) : undefined;
        const fileManifest = archiveBytes ? filesFromArchive(archiveBytes) : undefined;
        const uploadFiles = assetUpload ? unityFileUnion(fileManifest!, pending.unityAssets!.assets, delivery, "served") : fileManifest;
        // Unity keeps the route it always had; every later kind uses the general one.
        const assetRoute = delivery === LARGE_ASSET_DELIVERY ? "/api/v1/deploys/unity-assets" : "/api/v1/deploys/external-assets";
        /* The token's spent minute is waited out here too: an upload that dropped while it was paused comes back to this
           request within seconds. It is refused before the key is looked up, so asking again starts nothing twice. */
        let response = await timed("create", () => waitOutLimit(output, () => api.json(assetUpload ? assetRoute : fileUpload ? "/api/v1/deploys/files" : "/api/v1/deploys", {
          token, body: { ...pending.request, ...(fileManifest ? { files: fileManifest } : {}),
            ...(assetUpload ? { delivery, assets: pending.unityAssets!.assets } : {}) }, idempotencyKey: pending.key,
          /* A large-game plan lists every file's path, digest and size, about 150 bytes a
             row, so World at War's 26,200 files are a 3.9 MB request: past bodyBytesMax and
             past the 4.5 MB Vercel takes. Only this route reads gzip, and a body that fits
             is still sent plain (encodeJsonBody). */
          ...(assetUpload ? { gzip: { sentMax: LIMITS.platform.incrementalUpload.bodyBytesMax, decodedMax: LIMITS.platform.incrementalUpload.assetPlanBodyBytesMax } } : {}),
          // A server that says fileParts signs checksum PUTs and answers long pages for a client that asks (transport.ts).
          ...(fileUpload && limits.fileParts ? { headers: TRANSPORT_HEADERS } : {}) })));
        if (assetUpload && (response.delivery !== delivery || response.inputDigest !== pending.unityAssets!.inputDigest)) {
          throw new CliError("invalid_response", "The server returned a different asset identity. Keep the saved deploy and retry.", 5);
        }
        let op = operation(response.operation, pending.operationId);
        if (remember(op, state)) await save();
        /* The deploy's page exists from here, before a byte is sent, so the address is given
           now: a 1 GiB upload takes minutes, and somebody watching it should not need the
           terminal to find out how it went. Said once per deploy. */
        if (announced !== op.id) { announced = op.id; const url = deploymentUrl(api, op.id);
          output.emit({ type: "notice", code: "deployment_page", url, message: `Follow this deploy at ${url}${detailsLine(pending.request.provisional)}` });
          const tidy = tidyLine(pending.request.manifest, pending.request.provisional ?? []);
          if (tidy) output.emit({ type: "notice", code: "words_tidied", message: tidy }); }
        sayJam(op);
        if (op.state === "uploading" && fileUpload) {
          response = await timed("upload", () => uploadMissingFiles(api, token, op.id, archiveBytes!, uploadFiles!, response.files, output,
            assetUpload ? { route: "assets", delivery, inputDigest: pending.unityAssets!.inputDigest, readFile: file => readUnityAsset(pending.unityAssets!.sourceRoot, file),
              readFiles: files => readSmallUnityAssets(pending.unityAssets!.sourceRoot, files), fileParts: limits.fileParts,
              readPart: (file, offset, length) => readUnityAssetPart(pending.unityAssets!.sourceRoot, file, offset, length), filePacks: limits.filePacks, soloPacks: limits.soloPacks }
              : { fileParts: limits.fileParts, filePacks: limits.filePacks, soloPacks: limits.soloPacks }));
          op = operation(response.operation, op.id);
          if (remember(op, state)) await save();
        } else if (op.state === "uploading") {
          if (response.uploaded !== true && response.multipart !== undefined) {
            // Past multipart.aboveBytes the archive goes up in parts (archive-parts.ts),
            // and a rerun of the same deploy sends only the parts the server does not hold.
            const archive = freshArchive ?? await timed("restore", () => cachedArchive(root, pending));
            await timed("upload", () => uploadArchiveParts(api, token, op.id, archiveSource(archive), response.multipart, output));
          } else if (response.uploaded !== true) {
            // One PUT is at most multipart.singlePutBytesMax, so this is the one place the
            // whole archive is read into memory, and only a small one.
            const bytes = await wholeArchive(freshArchive ?? await timed("restore", () => cachedArchive(root, pending)));
            const tries = LIMITS.platform.deploy.uploadAttemptsMax;
            // An interrupted PUT is retried here, each time with a fresh URL from the
            // server's own retry endpoint, which also answers `uploaded` when the bytes
            // landed and only the answer was lost. A storage blip used to stop the deploy
            // and leave a person to work out that running it again was the fix.
            for (let attempt = 1, upload = response.upload; ; attempt++) {
              let shown = -1, shownAt = 0;
              try {
                const uploadStartedAt = Date.now();
                // Rate and time left, as every other upload line says them (transport.ts, Meter).
                const meter = new Meter();
                await timed("upload", () => api.upload(upload, bytes, (sent, total) => {
                  const percent = Math.floor(sent / total * 100);
                  const now = Date.now();
                  if (output.json ? percent === shown || percent % 10 !== 0 : percent === shown && now - shownAt < 1000) return;
                  shown = percent; shownAt = now;
                  output.emit({ type: "progress", stage: "upload", operation: op.id, message: meter.words(Math.min(sent, total), total, sent), bytes: sent, total, elapsedMs: now - uploadStartedAt });
                }));
                break;
              } catch (error) {
                if (!(error instanceof UploadInterrupted) || attempt >= tries) {
                  if (error instanceof UploadInterrupted) throw new CliError("upload_interrupted", `The upload did not finish after ${tries} tries; the last time ${error.cause}. Your game is fine and nothing was lost. Check your connection, then run ${goOn} to resume the same operation.`, 5, { next: goOn, retry: "later" });
                  throw error;
                }
                output.emit({ type: "notice", code: "upload_retrying", message: `The upload was interrupted (${error.cause}). Trying again, ${attempt + 1} of ${tries}.` });
                await sleep(uploadRetryPauseMs(attempt));
                const fresh = await api.json(`/api/v1/operations/${op.id}/upload`, { token, method: "POST" }).catch((reason: unknown) => {
                  // The server is the one who cannot answer now: keep the honest cause.
                  // Unless it said retrying cannot help: that answer, with its request id, is the news.
                  if (reason instanceof CliError && reason.exitCode === 5 && reason.retry !== "never") throw error;
                  throw reason;
                });
                op = operation(fresh.operation, op.id);
                if (fresh.uploaded === true || op.state !== "uploading") break;
                upload = fresh.upload;
              }
            }
          }
          /* Revocation applies to the next request, and confirming the upload is one. A token
             revoked while the bytes were in flight therefore cannot confirm them: the upload
             is discarded and nothing it would have led to can be submitted. Say that, rather
             than only that the token is not valid, so nobody goes looking for a lost upload. */
          response = await timed("confirm", () => api.json(`/api/v1/operations/${op.id}/upload`, { token, method: "PUT" })).catch(error => {
            if (error instanceof ApiError && error.code === "token_revoked") {
              throw new CliError("token_revoked", `${error.message} It was revoked while this upload was in flight, so the upload was discarded and cannot be submitted. Run opengame login (or replace OPENGAME_TOKEN), then run opengame deploy to upload again.`, 3, { next: "opengame login" });
            }
            throw error;
          });
          op = operation(response.operation, op.id);
          if (remember(op, state)) await save();
        }
        sayJam(op);
        return { op, title: pending.request.manifest.title, achievements: pending.request.manifest.achievements, kind: pending.request.manifest };
      } catch (error) {
        // A saved upload the server will never accept again. Resuming it only
        // repeats the refusal, so close it here and let the deploy start fresh.
        if (error instanceof ApiError && (DEAD_UPLOAD_CODES as readonly string[]).includes(error.code)) {
          pending.terminal = true; await save();
          throw new DeadUpload(error);
        }
        /* A saved deploy whose archive is gone (cleaned up by hand, or by a tool that empties
           caches) cannot send its bytes, and the answer used to be archive_unavailable with an
           instruction to invent a new retry key (jam feedback, 25 Nov 2026). Without a key of
           the person's own it starts again from the files as they are now, as a dead upload
           does. A saved operation was asked first (above), so this is one still waiting for its
           bytes. A changed archive is still refused: that is not a missing file. */
        if (error instanceof CliError && error.code === "archive_unavailable" && !key && !freshArchive && !(await archiveOnDisk(root, pending))) {
          pending.terminal = true; await save();
          throw new DeadUpload(new CliError("archive_unavailable", "its archive is no longer in .opengame"));
        }
        // The server answered the create itself with a refusal (a token without Deploy, a
        // removed game, an invalid request, a key reused for other bytes), so no operation
        // exists and the key saved for it has nothing to resume. Left open, `status` said
        // "Your deploy was saved before the server answered" and told the agent to deploy
        // again to resume it, after the server had answered. Found by the SDK e2e
        // acceptance run (16 Oct 2026) with a read-only token. A timeout keeps it open, as a
        // 429 does unless an allowance refused it (below): the same key is the right retry.
        if (error instanceof ApiError && !pending.operationId && error.status >= 400 && error.status < 500 &&
          error.status !== 408 && error.status !== 429) { pending.terminal = true; await save(); }
        /* So is a screening outage on the update's words (503 update_unchecked): the server
           refuses before the deploy exists, and its message says to deploy without --notes and
           --update-title. Left open, that next deploy resumed this request, notes and all, and
           met the same outage (review of #2756). Closed, it packs a new request from its flags. */
        if (error instanceof ApiError && !pending.operationId && error.code === "update_unchecked") { pending.terminal = true; await save(); }
        /* A refusal by an allowance is an answer too: the database refuses the deploy before it
           exists, so nothing was uploaded and there is nothing to resume. It used to stay open,
           and `status` said "Your deploy was saved before the server answered" about a deploy
           the server had refused, and the next deploy, a day later, resumed the refused
           archive instead of packing the edits made since (jam feedback, 25 Nov 2026). It is
           closed, and the refusal saved for status to say. Only the allowance codes: the
           token's request throttle (`rate_limited`) answers before the key is looked up, so a
           deploy whose create landed and whose answer was lost can meet it, and that one must
           keep its key. An explicit --idempotency-key still resumes a closed deploy, since
           resumesSavedDeploy honours a named key. */
        if (error instanceof ApiError && !pending.operationId && error.status === 429 && (ALLOWANCE_REFUSALS as readonly string[]).includes(error.code)) {
          pending.terminal = true;
          pending.refused = { code: error.code, message: error.message.slice(0, 600), at: new Date().toISOString(),
            ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}) };
          await save();
        }
        if (error instanceof ApiError && error.status === 429 && error.retryAfterSeconds !== undefined && error.retryAfterSeconds >= 120) {
          throw new CliError(error.code, withWhen(error.message, error.retryAfterSeconds), error.exitCode,
            { retry: "later", retryAfterSeconds: error.retryAfterSeconds, next: "opengame status" });
        }
        if (error instanceof ApiError && !pending.operationId && error.status === 400 && error.reason === "invalid_request" && pending.request.manifest.achievements !== undefined &&
            /manifest/i.test(error.message) && /valid|unknown|unrecogni[sz]ed|achievements/i.test(error.message)) {
          throw new CliError("achievements_unsupported", ERRORS.achievements_unsupported!.message!);
        }
        throw error;
      }
    });
    type Uploaded = { op: Operation; title: string; achievements?: GameManifest["achievements"]; kind?: Pick<GameManifest, "kind" | "basedOn"> };
    const uploadOrRestart = async (pinned?: string): Promise<Uploaded> => {
      try { return await upload(false, pinned); }
      catch (error) {
        if (!(error instanceof DeadUpload)) throw error;
        // The server's sentence ends by saying to deploy again; with a pinned key that is
        // exactly what repeats the refusal, so its last instruction is replaced, not added to.
        if (key) throw new CliError(error.cause.code, `${error.cause.message.replace(/\s*(Run opengame deploy[^.]*|Start a new deploy)\.$/, "")} Run opengame deploy with a new --idempotency-key, or without one.`, 2, { next: "opengame deploy" });
        output.emit({ type: "notice", code: "upload_restarted", message: `The saved upload could not finish (${error.cause.message.replace(/\.$/, "")}). Starting a new deploy from your current files.` });
        try { return await upload(true); }
        catch (again) {
          if (again instanceof DeadUpload) throw new CliError(again.cause.code, again.cause.message, 5, { retry: "later", next: goOn });
          throw again;
        }
      }
    };
    /* A dropped connection resumes in this run, since 18 Nov 2026. Each request and each part
       already has its own few tries, and when those ran out the deploy exited and asked the
       person to run it again, which resumed exactly where it stopped: the server keeps every
       file and part it verified. On a link that drops for a minute that was a terminal to
       babysit. The CLI now does the rerun itself, RESUME_WAITS_S apart, saying so each time.
       The server's own per-file signing count (deploy.uploadAttemptsMax) still bounds it: a
       file out of signings ends the upload as a dead one, which starts a new deploy that
       reuses every verified file, as before. */
    const rounds = resumeRounds();
    let result: Uploaded;
    for (let round = 0; ; round++) {
      try { result = await uploadOrRestart(round ? ownKey : undefined); break; }
      catch (error) {
        /* An upload given up on around a jam's close ends with the server's word that it still
           counts, and by when to run it again, under the failure itself. */
        if (resumableDrop(error) && round >= rounds && closeSaid) throw new CliError(error.code, `${error.message}\n${closeSaid}`, error.exitCode,
          { retry: error.retry, next: error.next, ...(error.retryAfterSeconds !== undefined ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
            ...(error.finding ? { finding: error.finding } : {}), ...(error.details ? { details: error.details } : {}) });
        if (!resumableDrop(error) || round >= rounds) throw error;
        const wait = RESUME_WAITS_S[round]!;
        const cause = error.code === "temporarily_unavailable" ? "OpenGame was too busy to take the upload" : "The connection dropped during the upload";
        output.emit({ type: "notice", code: "upload_resuming", message: `${cause}. Trying again in ${wait} s (${round + 1} of ${rounds}); everything already sent is kept.` });
        await sleep(wait * 1000);
      }
    }
    let op = result.op;
    let timedOut = false;
    /* A new game is linked to the games opengame.json lists once its id is known, before anything
       is live: the first upload of OG Warfare links it to OG Snipes, and each shows on the other's
       page once both are live. Only for a game not live with no links yet, and never a reason
       to fail the deploy (linkFromManifest). Started here and waited for after the checks, so
       its two requests cost a deploy no time. */
    const wantedRelated = fileRelated !== null ? fileRelated : await manifestRelated(root).catch(() => undefined);
    if (wantedRelated && op.gameId) linking = linkFromManifest(api, token, op.gameId, wantedRelated, output);
    /* Returning here is the default, since 28 Oct 2026. The checks run on our side whether or
       not a terminal waits, and with uploads up to 500 MB the scan alone ran past the five
       minute watch, so a plain deploy held the session for that long and then exited 5 with
       checks_pending: the terminal blocked and still had no answer. The deploy's page shows
       the checks as they run and offers Play when they pass. --wait keeps the old contract
       for a CI job that wants the outcome as an exit code. */
    if (wait) {
      if (!output.json) output.emit({ type: "notice", code: "deployment_follow", message: `Follow along at ${deploymentUrl(api, op.id)}` });
      ({ op, timedOut } = await timed("watch", () => watch(api, token, op, output, persist, timeout)));
      if (!output.json) output.emit({ type: "progress", stage: "deployment", message: terminalDeploymentChecklist({ state: op.state, stage: op.progress?.code, checks: op.checks }) });
    }
    /* A server that names the game only once the checks start gives the id here instead. */
    if (!linking && wantedRelated && op.gameId) linking = linkFromManifest(api, token, op.gameId, wantedRelated, output);
    await linking;
    /* A new game has no id until its checks start, which a plain deploy does not wait for, so the
       file's list is linked by the next opengame status or publish from this folder (review of
       #2868: a plain first deploy used to drop it without a word). */
    if (wantedRelated?.length && !op.gameId) {
      output.emit({ type: "notice", code: "related_pending", message: "The related games in opengame.json are linked once OpenGame has named this game. Run opengame status in this folder in a minute, or deploy with --wait." });
    }
    if (!previewing && op.state !== "failed" && op.state !== "expired") await reviewContinues(api, token, root, op, output);
    await syncAchievements(api, token, root, op, result.achievements, output);
    /* Achievements are saved once the preview is ready, and a plain deploy has gone by then.
       `status` finishes the job from this folder (it did for --no-wait all along); said here,
       because "you can close this terminal" read as though nothing was left to do. */
    if (!previewing && op.state !== "ready" && !terminal(op) && result.achievements?.length) {
      output.emit({ type: "notice", code: "achievements_pending", message: "The achievements in opengame.json are saved once the preview is ready. Run opengame status in this folder after that, or deploy with --wait." });
    }
    /* --publish: once the preview is ready, the release goes to review by itself; this follows
       that review and publishes it the moment it passes, as opengame publish --wait does. A
       deploy that did not get to ready is reported as without the flag. */
    if (publishing && op.state === "ready" && op.gameId) {
      if (result.title) await output.arrive(result.title);
      const unlist = flags.unlisted ? await publishUnlisted(api, token, op.gameId, output) : null;
      const published = await publishGame(api, token, op.gameId, { release: op.releaseId ?? null, answers: publishing, wait: true, output, page: deploymentUrl(api, op.id), operationId: op.id, unlist, ...(entry ? { enter: live => enterNow(api, token, live, flags, output, entry) } : {}) })
        .catch((error: unknown) => { throw withEntry(error, entry, publishAgain(root, publishFlags, true)); });
      const finished = await afterPublish(api, token, published, flags, output, entry);
      // `releaseId` is the published one's, which is this deploy's: publish names it, and reads it back.
      output.emit({ type: "result", command, data: { operationId: op.id, state: op.state, gameId: op.gameId, publicId: op.publicId ?? null,
        deploymentUrl: deploymentUrl(api, op.id), ...finished, timingsMs: { ...timings, total: Math.round(performance.now() - started) } } });
      return;
    }
    if (entry && !timedOut && !terminal(op)) output.emit({ type: "notice", code: "event_not_entered", message: `Not entered in ${terminalText(entry.event.name)} yet, because the game is not live. Run the same command again to go on.` });
    await report(op, command, api, output, { resumable: true, timedOut, ...(entry ? { again: entryCommand(publishAgain(root, publishFlags, true).again, entry) } : {}), title: result.title, kind: result.kind, arrive: true, noReviewSaid: reviewSaid, timingsMs: { ...timings, total: Math.round(performance.now() - started) } });
  } finally { await linking?.catch(() => {}); await api.close(); }
}

/** A new release does not replace one already submitted. Say so when this folder has a
 * submission still open for an older release, and how to send the new one instead:
 * after a redeploy the terminal said only "Private preview ready", and nothing told the
 * person the review they were waiting on was still about the previous build. A failed
 * read says nothing rather than holding up a deploy that worked. */
async function reviewContinues(api: Api, token: string, root: string, op: Operation, output: Output) {
  try {
    const submitted = savedSubmit(await readProject(root, api.origin), false)?.submissionId;
    if (!submitted) return;
    const current = await readSubmission(api, token, submitted);
    if (!current || current.releaseId === op.releaseId || !(["needs_certification", ...SUBMISSION_OPEN] as string[]).includes(current.state)) return;
    // A build the server will never send to review replaces nothing, and its own notice says why.
    if (op.noReview?.settled) return;
    /* Since the one flow (5 Nov 2026) a ready deploy goes to review by
       itself and replaces an older release still in review, so this says that rather than
       asking for a submit. One being published is the exception, and it is said too. */
    const publishing = current.state === "publishing";
    // "in review (In review)" said one thing twice once the review state was named In review.
    const label = RELEASE_STATUS[submissionStatus(current)].label;
    const where = label === RELEASE_STATUS.review.label ? "in review" : `in review (${label})`;
    output.emit({ type: "notice", code: "review_continues", message: publishing
      ? `${current.ref} is publishing release ${current.releaseId.slice(0, 8)}. This ${op.releaseId ? "release" : "deploy"} goes to review by itself once that has finished.`
      : `${current.ref} has release ${current.releaseId.slice(0, 8)} ${where}. This ${op.releaseId ? "release goes" : "deploy goes, once it is ready,"} to review by itself and replaces it.` });
  } catch { /* the deploy's own result is what matters here */ }
}

/** Printed on a deploy because a game that talks to its creator's own servers fails there
 * without it: World at War's game servers allowed only https://waw.fun and answered
 * https://wawzombies.opengame.gg with a 403 before reading a ticket (6 Nov 2026). Only the
 * origin comes from the server. When an older server sends none, the CLI prints no line. */
function originLine(op: Operation): string[] {
  return op.gameOrigin ? [`Once published, the game runs at ${op.gameOrigin}. If your own servers check Origin or send CORS headers, allow that exact origin, not a pattern on opengame.gg.`] : [];
}

/** One line for `status`: the release that is live, whether it is listed and the link to share. */
function publicationLine(live: NonNullable<CreatorGame["publication"]>, title: string): string {
  if (live.state === "publishing") return `${title}: publishing release ${live.releaseId.slice(0, 8)}. ${RELEASE_STATUS.publishing.message}`;
  return `${title}: release ${live.releaseId.slice(0, 8)} is live${live.listed ? "" : `, unlisted. ${LISTING.unlisted.message}`}${live.listed ? "." : ""} Share ${live.url}`;
}

/** The review half of a `status` result: where the submission stands, whether it has
 * settled, and the one command that moves it on. `newest` is the release this deploy
 * made, so a return about an older release says the newer one is the one to submit. */
function reviewSummary(review: Submission, newest: string | null) {
  /* A hold is settled as far as a caller can tell: nothing it or a poll does moves it, so
     "opengame status --watch" with done false sent an agent round a loop that the watch
     itself now refuses to run. It moves when our test machine is verified, which a later
     plain status will show. */
  const held = submissionStatus(review) === "held";
  const open = (SUBMISSION_OPEN as readonly string[]).includes(review.state) && !held;
  const message = reviewLine(review, newest);
  // `next` is always a command an agent can run. A passed review's details are confirmed with
  // opengame publish since 16 Nov 2026, or on the deploy's page, which stays the `url`. The
  // certify page is a person's. A return of the newest release needs a fixed deploy, which
  // goes to review by itself (the one flow); a newer release than the returned one is already
  // in review.
  const next = review.state === "awaiting_details" ? "opengame publish"
    : review.state === "needs_certification" ? "opengame status --watch"
    : held ? "opengame status"
    : open ? "opengame status --watch"
    /* A jam entry returned for a fault of ours (the checks ran past their deadline, or the
       playtest stopped on our side) needs no new build: submitting the same release with the
       jam's answers runs the checks again. It said "opengame deploy", so an agent following
       `next` uploaded the same bytes again (sweep, 16 Nov 2026). A return of an automatic
       review that entered no jam keeps deploy: while a jam is the destination the server takes
       a submission only with that jam's answers, and a new deploy goes to review by itself. */
    : review.state === "returned" ? (newest && newest !== review.releaseId ? "opengame status --watch"
      : sendAgain(review) && review.jam ? `opengame submit --release ${review.releaseId}` : "opengame deploy")
    : null;
  // `hold` is how an agent tells the launch policy's hold from an outage: both are
  // `waiting`, and only the outage is worth retrying anything over.
  return { state: review.state, label: RELEASE_STATUS[submissionStatus(review)].label, done: !open, next,
    ...(review.certifyUrl && (review.state === "needs_certification" || review.state === "awaiting_details" || open) ? { url: review.certifyUrl } : {}),
    ...(review.hold ? { hold: review.hold } : {}), message };
}

/**
 * The related games opengame.json lists, linked for this checkout's own deploy once OpenGame has
 * named its game (`linkFromManifest`, under the deploy's rule: a game not live with no links yet).
 * `opengame status` calls it, since a plain first deploy returns before the game has an id. A
 * folder whose file lists none, or a deploy still unnamed, costs nothing.
 */
async function linkPending(api: Api, token: string, root: string, op: Operation, output: Output): Promise<void> {
  if (!op.gameId) return;
  const wanted = await manifestRelated(root).catch(() => undefined);
  if (wanted?.length) await linkFromManifest(api, token, op.gameId, wanted, output);
}
