import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { Vote } from "devex-hackathon-off-chain";

import type { MemberVote } from "./committee.js";
import type { Decision, ExifCheck, LandCheck, LotCheck, NdviCheck, PhotoCheck, RainCheck } from "./decide.js";

// The claim log: one JSON file, rewritten whole on each change (temp file +
// rename, so a crash never leaves half a file). Writes run one at a time.
// ponytail: whole-file rewrite, fine for a demo's hundreds of claims; SQLite past that.

export type ClaimRecord = {
  id: string;
  batchName: string;
  index: number;
  /** The farmer's payment key hash. */
  farmer: string;
  evidence: string;
  decision: Decision;
  /** How each committee member voted; absent in claims stored before the committee. */
  committee?: { quorum: number; members: MemberVote[] };
  /** The approving members' signatures, in member order; only once the claim is approved. */
  votes?: Vote[];
  /** The single verifier signature of claims stored before the committee. */
  verdict?: string;
  validUntil?: number;
  createdAt: number;
  photoCheck: PhotoCheck;
  rainCheck: RainCheck;
  /** Absent in claims stored before the field checks existed. */
  ndviCheck?: NdviCheck;
  landCheck?: LandCheck;
  exifCheck?: ExifCheck;
  lotCheck?: LotCheck;
  field?: { lat: number; lon: number; source: "pin" | "demo" };
};

export class ClaimStore {
  private records: readonly ClaimRecord[];
  private writing: Promise<void> = Promise.resolve();

  constructor(readonly path: string) {
    this.records = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as ClaimRecord[]) : [];
  }

  list(): ClaimRecord[] {
    return [...this.records];
  }

  get(id: string): ClaimRecord | undefined {
    return this.records.find((r) => r.id === id);
  }

  /** Distinct bags of `batchName` claimed so far, counting bag `including` too when given. */
  countBatch(batchName: string, including?: number): number {
    const bags = new Set(this.records.filter((r) => r.batchName === batchName).map((r) => r.index));
    if (including !== undefined) bags.add(including);
    return bags.size;
  }

  add(r: ClaimRecord): Promise<void> {
    this.records = [...this.records, r];
    return this.save();
  }

  update(id: string, patch: Partial<ClaimRecord>): Promise<void> {
    if (!this.get(id)) return Promise.reject(new Error(`No claim ${id}`));
    this.records = this.records.map((r) => (r.id === id ? { ...r, ...patch, id } : r));
    return this.save();
  }

  private save(): Promise<void> {
    const write = async (): Promise<void> => {
      await mkdir(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.tmp`;
      await writeFile(tmp, JSON.stringify(this.records, null, 2), { mode: 0o600 });
      await rename(tmp, this.path);
    };
    const next = this.writing.then(write);
    this.writing = next.catch(() => undefined);
    return next;
  }
}
