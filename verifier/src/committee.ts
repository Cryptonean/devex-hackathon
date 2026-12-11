import { memberSeed, publicKeyOf } from "devex-hackathon-off-chain";

// The verifier committee: three members, each with its own key
// (memberSeed(VERIFIER_SEED, i), the keys in Settings) and its own evidence.
// A claim or a weather payout needs QUORUM of them. Each member judges only
// its own checks, so a fake photo that fools the photo model still needs the
// satellite or the rain records to agree.

export const QUORUM = 2;

export type Member = 0 | 1 | 2;

export const MEMBERS: readonly { member: Member; name: string; evidence: string[] }[] = [
  { member: 0, name: "Photo AI", evidence: ["Gemini photo check (OpenRouter)", "Photo EXIF GPS"] },
  { member: 1, name: "Satellite", evidence: ["Sentinel-2 green-up", "ESA WorldCover land cover", "Seed-Lot Index"] },
  { member: 2, name: "Weather and records", evidence: ["Rainfall (Open-Meteo, NASA POWER)", "Claims per batch", "Human review desk"] },
];

/** How one member judged a claim, and why. Only an approving member signs. */
export type MemberVote = { member: Member; name: string; vote: "approve" | "reject" | "abstain"; reasons: string[] };

export type CommitteeInfo = {
  quorum: number;
  members: { member: Member; name: string; publicKey: string; evidence: string[] }[];
};

export async function committeeInfo(seed: string): Promise<CommitteeInfo> {
  const members = await Promise.all(
    MEMBERS.map(async (m) => ({ ...m, publicKey: await publicKeyOf(memberSeed(seed, m.member)) })),
  );
  return { quorum: QUORUM, members };
}
