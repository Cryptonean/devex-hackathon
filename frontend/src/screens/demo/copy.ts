import type { StepId, StepStatus } from "../../lib/autoplay";

// What each demo step says, ported from the approved one-click demo. `tx`
// names the step's transaction in its Cardanoscan link.

export type StepCopy = { who: "Company" | "Farmer" | "Verifier" | "Anyone"; title: string; says: string; tx?: string };

export const STEP_COPY: Record<StepId, StepCopy> = {
  fund: {
    who: "Anyone",
    title: "Fund two test wallets",
    says: "The tap gives a seed company and a farmer test ADA, and the company 1,000 tUSD.",
    tx: "Tap transaction",
  },
  register: {
    who: "Company",
    title: "Lock the money first",
    says: "GreenSeed locks 20 tUSD for each of 8 bags and pays a 0.05 tUSD fee per bag, before any bag is sold.",
    tx: "Lock transaction",
  },
  activate1: {
    who: "Farmer",
    title: "Activate bag 1 with its secret code",
    says: "The code proves the bag is genuine and is used once. A CIP-113 cover token lands in the farmer's wallet, and the field's location goes on chain.",
    tx: "Activation",
  },
  activate2: {
    who: "Farmer",
    title: "Activate bag 2",
    says: "A second bag is covered. The same code used again would be refused: the bag would be fake.",
    tx: "Activation",
  },
  weather: {
    who: "Company",
    title: "Add weather cover",
    says: "If the rain fails in the farm's area, the farmer is paid without making any claim.",
    tx: "Weather cover",
  },
  transfer: {
    who: "Anyone",
    title: "Try to move the cover",
    says: "CIP-113 asks the Seedproof contract before a cover token can move. It says no, so a cover can't be sold. Nothing is sent.",
  },
  claim: {
    who: "Verifier",
    title: "Claim: three verifiers vote",
    says: "Each committee member checks its own evidence: Photo AI the field photo, Satellite the field's green-up and its seed lot, Weather and records the rain and the batch's claims. A member signs only if it approves; two signatures pay, so one fooled check is not enough.",
  },
  pay: {
    who: "Farmer",
    title: "Get paid",
    says: "The contract checks two of the three committee signatures and pays from the locked money: 12 tUSD now, 8 tUSD over one minute. The cover token is burned.",
    tx: "Payout",
  },
  lot: {
    who: "Anyone",
    title: "Seed-Lot Index: the whole lot",
    says: "One failed bag can be bad luck; a failed lot is bad seed. Satellites compare fields sown from the lot with nearby fields after the same rain, and give the lot a public score. Demo data: real fields near the demo farm, split into lots for the demo.",
  },
  weatherPaid: {
    who: "Verifier",
    title: "Weather payout, automatically",
    says: "When the rain window ends, each committee member signs its own rainfall reading, and the keeper pays the farmer with two dry readings: no claim, no click. Demo data: a 2-minute window can't be measured, so the readings are a real past dry spell at the demo farm (16 to 29 June 2026).",
    tx: "Weather payout",
  },
  collect: { who: "Farmer", title: "Collect the rest", says: "The vested 8 tUSD is collected: the farmer has all 20 tUSD.", tx: "Collection" },
  expire: {
    who: "Farmer",
    title: "An unused cover expires",
    says: "Bag 2 was never claimed. When its window ends, its cover is burned and its ADA goes back to the farmer.",
    tx: "Expiry",
  },
  close: {
    who: "Company",
    title: "The company takes back the rest",
    says: "Every window is over, so GreenSeed closes the batch and gets back what was not paid out.",
    tx: "Close",
  },
};

export const CHIP: Record<StepStatus, string> = {
  waiting: "Waiting",
  running: "Working",
  sent: "Sent",
  done: "Done",
  skipped: "Skipped",
  failed: "Failed",
};
