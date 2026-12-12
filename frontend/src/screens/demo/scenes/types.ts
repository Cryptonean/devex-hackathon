import type { StepState } from "../../../lib/autoplay";
import type { ClaimResult } from "../../../lib/claim";

// The agreed interface between the Demo screen (which owns the run and its
// state) and the scenes (which draw one step). Shared by both agents: change
// only by agreement through the lead.

export type SceneProps = {
  /** The step's state from the live run or the recorded run; undefined before it starts. */
  state?: StepState;
  /** True while this step is the one on screen: start its animation. */
  active: boolean;
  /** Playing a recorded run (true) or a live one (false). */
  replay: boolean;
  /** The cover's rows for the tag: [label, value], from the real batch and farmer. */
  tagRows: [string, string][];
};

/** Step 6: a transfer of the cover is built and CIP-113 refuses it. */
export type TransferSceneProps = SceneProps;

/** Step 7: the three verifiers vote; the Satellite member's field from space. */
export type VoteSceneProps = SceneProps & {
  claim?: ClaimResult;
  /** When the cover was activated (POSIX ms): the planting date for the imagery. */
  activatedAt: number;
};

/** Step 8: the payout splits into now, vesting, and what stays locked. Amounts in tUSD units (6 decimals). */
export type PaySceneProps = SceneProps & {
  payout: bigint;
  upfront: bigint;
  /** The batch deposit before this payout. */
  deposit: bigint;
};
