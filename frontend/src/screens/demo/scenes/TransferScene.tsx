import { Hanging, Tag, TagOutline } from "../../../components/tag/Tag";
import { shortHexes, useReducedMotion } from "./sceneLogic";
import type { TransferSceneProps } from "./types";
import "./scenes.css";

// Step 6: a 10 second story in three beats. The cover never moves: a dashed
// copy sets off toward another wallet, passes two CIP-113 checks, and the
// Seedproof script sends it back. Under it, the runner's real answer.

const SAYS = [
  "A buyer tries to take the cover.",
  "CIP-113 asks the script named in its registry.",
  "Seedproof refuses. The cover never leaves the farmer.",
];

export function TransferScene({ state, active, tagRows }: TransferSceneProps) {
  const reduced = useReducedMotion();
  const status = state?.status;
  const refused = status === "done";
  const playing = active && !reduced && (status === "running" || refused);
  const picture = refused
    ? "The cover hangs in the farmer's wallet. A transfer toward another wallet passes the CIP-113 logic base and the registry, and the Seedproof script refuses it."
    : "The cover hangs in the farmer's wallet. Between it and another wallet stand the CIP-113 logic base, the registry and the Seedproof script.";
  const lines = state?.detail?.length ? state.detail : state?.note ? [state.note] : [];

  return (
    <section
      className={`scene-transfer${playing ? " is-playing" : ""}${refused ? " is-refused" : ""}`}
      aria-label="Someone tries to take the cover"
    >
      <div className="scene-transfer__stage" role="img" aria-label={picture}>
        <div className="scene-transfer__from">
          <Hanging len={5}>
            <Tag rows={tagRows} />
          </Hanging>
          <p className="scene-who">
            <b>Farmer's wallet</b>
            <span>holds the cover</span>
          </p>
        </div>
        <div className="scene-track">
          <span className="scene-track__node scene-track__node--1">
            <b>Logic base</b>
          </span>
          <span className="scene-track__node scene-track__node--2">
            <b>Registry</b>
          </span>
          <span className="scene-track__node scene-track__node--3">
            <b>Seedproof script</b>
          </span>
          <span className="scene-track__lane">
            <span className="scene-packet">
              <svg viewBox="0 0 30 42">
                <polygon points="5,1 25,1 29,5 29,41 1,41 1,5" />
              </svg>
            </span>
          </span>
          <span className="scene-stamp">Refused</span>
        </div>
        <div className="scene-transfer__to">
          <Hanging len={5} swing={false}>
            <TagOutline title="" />
          </Hanging>
          <p className="scene-who">
            <b>Another wallet</b>
            <span>a buyer, a broker</span>
          </p>
        </div>
      </div>

      <ol className="scene-says">
        {SAYS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>

      {refused && (
        <div className="scene-verdict" role="status">
          <p>
            <b>Refused.</b> Nothing was signed or sent.
          </p>
          {lines.map((l) => (
            <code key={l}>{shortHexes(l)}</code>
          ))}
        </div>
      )}
      {(status === "failed" || status === "skipped") && state?.note && (
        <p className={`scene-note${status === "failed" ? " scene-note--error" : ""}`} role="status">
          {state.note}
        </p>
      )}
    </section>
  );
}
