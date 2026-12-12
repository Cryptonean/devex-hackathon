import { useEffect, useState } from "react";

import { Committee } from "../../../components/Committee";
import { Hanging, Tag } from "../../../components/tag/Tag";
import { FieldTimelapse } from "./FieldTimelapse";
import { punchesFor, useReducedMotion } from "./sceneLogic";
import type { VoteSceneProps } from "./types";
import "./scenes.css";

// Step 7: the field from space is the evidence; the three verifiers vote one
// after another, and each one that signs punches its hole in the tag.

const VOTE_START_MS = 900;
const VOTE_STEP_MS = 800;

export function VoteScene({ state, active, tagRows, claim, activatedAt }: VoteSceneProps) {
  const reduced = useReducedMotion();
  const committee = claim?.committee;
  const n = committee?.members.length ?? 0;
  const [shown, setShown] = useState(0);

  // The stage mounts afresh for each step, so the votes start hidden and stagger in.
  useEffect(() => {
    if (!active || !n || reduced) return;
    setShown(0);
    const timers = Array.from({ length: n }, (_, i) => setTimeout(() => setShown(i + 1), VOTE_START_MS + i * VOTE_STEP_MS));
    return () => timers.forEach(clearTimeout);
  }, [active, n, reduced]);

  const visible = active && !reduced ? shown : n;
  const punches = punchesFor(committee, claim?.votes ?? [], visible, state?.status === "running");

  return (
    <section className="scene-vote" aria-label="Three verifiers check the field">
      <div className="scene-vote__tag">
        <Hanging len={6}>
          <Tag rows={tagRows} punches={punches} />
        </Hanging>
      </div>
      <div className="scene-vote__proof">
        <FieldTimelapse field={claim?.field} activatedAt={activatedAt} active={active} />
        <div className="scene-vote__votes" data-shown={visible}>
          {committee && claim ? (
            <Committee claim={claim} />
          ) : claim ? (
            <ul className="scene-note scene-vote__reasons">
              {claim.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          ) : (
            <p className={`scene-note${state?.status === "failed" ? " scene-note--error" : ""}`} role="status">
              {state?.note ?? "The verifiers have not voted yet."}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
