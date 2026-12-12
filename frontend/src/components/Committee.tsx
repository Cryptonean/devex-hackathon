import type { ReactNode } from "react";

import type { ClaimResult } from "../lib/claim";
import { quorumLine } from "../lib/committee";
import { shortHash } from "../lib/format";
import "./evidence.css";

// The three verifiers' votes on one claim, one row each (name, reasons,
// signed or not), and the quorum line that decides it. `satellite` (the
// field's images) sits above the votes, as the evidence they read.

type Props = { claim: ClaimResult; satellite?: ReactNode };

export function Committee({ claim, satellite }: Props) {
  const committee = claim.committee;
  if (!committee) return null;
  const votes = claim.votes ?? [];
  const signature = new Map(votes.map((v) => [v.member, v.signature]));
  const met = votes.length >= committee.quorum;

  return (
    <section className="committee" aria-label="The verifiers' votes">
      {satellite && (
        <div className="committee__view">
          <p className="committee__view-label">What the Satellite member saw</p>
          {satellite}
        </div>
      )}
      <ol className="committee__members">
        {committee.members.map((m) => {
          const sig = signature.get(m.member);
          return (
            <li key={m.member} className={`member member--${m.vote}${sig ? " member--signed" : ""}`}>
              <strong className="member__name">{m.name}</strong>
              <ul className="member__reasons">
                {m.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <p className="member__vote">
                {sig ? "Signed" : m.vote === "reject" ? "Rejects" : "Did not sign"}
                {sig && (
                  <span className="member__sig mono" title={sig}>
                    {shortHash(sig, 4)}
                  </span>
                )}
              </p>
            </li>
          );
        })}
      </ol>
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
