import type { RepairFinding } from "./findings";

export * from "./manifest";
export * from "./release";
export * from "./engine";
export * from "./authority";
export * from "./status";
export * from "./catalog";
export * from "./collaborators";
export * from "./findings";
export * from "./errors";
export * from "./jam-form";
export * from "./events";
export * from "./submission";
export * from "./review";
export * from "./scorecard";
export * from "./analytics";
export * from "./saves";

/* stillChecking is game page media's (2 Dec 2026, the plan's number): `--wait` ended with the
   file still being checked, which carries on without the caller. 75 is EX_TEMPFAIL, so a
   shell script reads "try again later" from it without knowing OpenGame. */
export const EXIT = {
  ok: 0, check: 1, input: 2, auth: 3, rateLimited: 4, server: 5, upgrade: 6, notLaunched: 7, stillChecking: 75,
} as const;

/** `current`, `latest` and `command` on a notice are `cli_update_available`'s (11 Dec 2026): this
 * CLI's version, npm's latest, and the command that installs it. */
export type CliEvent =
  | { type: "progress"; stage: string; message: string; operation?: string; bytes?: number; total?: number; files?: number; totalFiles?: number; elapsedMs?: number; limits?: unknown }
  | { type: "notice"; code: string; message: string; paths?: string[]; url?: string; userCode?: string; expiresAt?: string; dependencies?: Record<string, unknown>[]; allowance?: Record<string, unknown>; current?: string; latest?: string; command?: string }
  | { type: "finding"; finding: RepairFinding }
  | { type: "result"; command: string; data: unknown }
  | { type: "error"; code: string; message: string; exitCode: number; finding?: RepairFinding;
      /** Additive. Present when waiting is the fix; with exit 4 it is the wait the server asked for. */
      retry?: RepairFinding["retry"]; retryAfterSeconds?: number; next?: string;
      /** Additive, game page media (2 Dec 2026): the command that refused, the spec's own fix
       * sentence beside `message`, the item it was about, and the page to see it on. */
      command?: string; fix?: string; mediaId?: string; url?: string };
export * from "./token-management";
export * from "./incremental-upload";
export * from "./archive-parts";
export * from "./deploy-source";
export * from "./ignore-file";

export * from "./bootstrap";
export * from "./deploy-tier";
export * from "./client-usage";

export { studioExperimentSchema, studioExperimentRefusals, type StudioExperimentRefusal } from "./experiments";

export * from "./deployment-progress";
