import type { ReactNode } from "react";

import type { ClaimResult } from "../lib/claim";
import { quorumLine, rejecters, voteLabel } from "../lib/committee";
import { shortHash } from "../lib/format";
import "./evidence.css";

// The three verifiers' votes on one claim, side by side, and the quorum line
// that decides it. `satellite` (the field's images) sits next to the
// Satellite member's vote.

type Props = { claim: ClaimResult; satellite?: ReactNode };

export function Committee({ claim, satellite }: Props) {
  const committee = claim.committee;
  if (!committee) return null;
  const votes = claim.votes ?? [];
  const signature = new Map(votes.map((v) => [v.member, v.signature]));
  const met = votes.length >= committee.quorum;
  const vetoed = !met && rejecters(committee).length > 0;
  const unsigned = (vote: string) => (vetoed && vote === "approve" ? "Not signed: vetoed" : "Did not sign");

  return (
    <section className="committee" aria-label="The verifier committee's votes">
      <div className={`committee__grid${satellite ? " committee__grid--with-view" : ""}`}>
        <ol className="committee__members">
          {committee.members.map((m) => {
            const sig = signature.get(m.member);
            return (
              <li key={m.member} className={`member member--${m.vote}`}>
                <p className="member__head">
                  <span className="member__n" aria-hidden="true">
                    {m.member + 1}
                  </span>
                  <strong className="member__name">{m.name}</strong>
                  <span className="member__vote">{voteLabel(m.vote)}</span>
                </p>
                <ul className="member__reasons">
                  {m.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <p className="member__sig mono">{sig ? `Signed ${shortHash(sig, 6)}` : unsigned(m.vote)}</p>
              </li>
            );
          })}
        </ol>
        {satellite && (
          <div className="committee__view">
            <p className="committee__view-label">What the Satellite member saw</p>
            {satellite}
          </div>
        )}
      </div>
      <p className={`quorum quorum--${met ? "met" : "short"}`}>
        <span className="quorum__pips" aria-hidden="true">
          {committee.members.map((m) => (
            <span key={m.member} className={signature.has(m.member) ? "pip pip--on" : "pip"} />
          ))}
        </span>
        {quorumLine(committee, votes)}
      </p>
    </section>
  );
}
