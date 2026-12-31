export declare const SAVE_TYPE: 'application/x-opengame-save';
export type SaveKind = 'json' | 'bytes' | 'empty';
export type StatOp = 'add' | 'max' | 'min' | 'set';
export declare const SAVE_KINDS: readonly SaveKind[];
export declare const STAT_OPS: readonly StatOp[];
/** `platform.saves` in limits.json, or the part of it a caller has. */
export interface SaveCaps {
  slotCharsMax: number; labelCharsMax: number; headerBytesMax: number; formatMax: number;
  stats: { countMax: number; keyCharsMax: number; labelCharsMax: number; opsPerRequestMax: number };
}
export interface SaveUpload { id: string; base: number | null; merges: number | null; format: number; kind: SaveKind; takeover: boolean; /** The uploads this one follows whose answers had not come, the last sent first. */ after: string[]; /** The game can put two saves together, so keep the other one open for it. */ joins: boolean; label: string | null }
export interface StatDeclaration { key: string; label: string | null; op: StatOp; min: number | null; max: number | null; by: 'player' | 'server'; startFrom: string | null }
export interface StatChange { stat: string; op: StatOp; value: number }
export declare function validSlot(slot: unknown, caps: Pick<SaveCaps, 'slotCharsMax'>): slot is string;
export declare function validUploadId(id: unknown): id is string;
export declare function validRev(rev: unknown): rev is number;
export declare function cleanLabel(label: unknown, caps: Pick<SaveCaps, 'labelCharsMax'>): string | null;
export declare function encodeSave(header: object, bytes?: Uint8Array | null): Uint8Array<ArrayBuffer>;
export declare function decodeSave(body: Uint8Array, caps: Pick<SaveCaps, 'headerBytesMax'>): { header: Record<string, unknown>; bytes: Uint8Array } | null;
/** Whether bytes are one JSON value, found without building it. */
export declare function isJson(bytes: Uint8Array): boolean;
export declare function validUploadIds(ids: unknown): ids is string[];
export declare function readUpload(header: Record<string, unknown>, bytes: Uint8Array, caps: Pick<SaveCaps, 'formatMax' | 'labelCharsMax'>): { ok: true; upload: SaveUpload } | { ok: false; reason: string };
export declare function parseStats(raw: unknown, caps: { stats: Omit<SaveCaps['stats'], 'opsPerRequestMax'> }): { ok: true; stats: StatDeclaration[] } | { ok: false; reason: string; index?: number };
export declare function applyStat(stat: StatDeclaration, current: number | null | undefined, value: number): { value: number; held: boolean };
export declare function mergeStat(op: StatOp | undefined, account: number | undefined, guest: number | undefined): number | undefined;
export declare function readStatBatch(body: unknown, caps: Pick<SaveCaps, 'stats'>): { ok: true; id: string; ops: StatChange[] } | { ok: false; reason: string };
export declare function crossCheckStats(stats: readonly StatDeclaration[], shapes: readonly { readonly key: string; readonly order: 'asc' | 'desc'; readonly fromStat?: string }[]):
  { field: 'stats' | 'leaderboards'; index: number; reason: string } | null;
