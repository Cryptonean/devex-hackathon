import { type CSSProperties, useEffect, useRef, useState } from "react";

import { LayerToggle, type Mode, useImagery } from "../../../components/SatelliteView";
import type { ClaimResult } from "../../../lib/claim";
import { DEFAULT_CREDIT, fmtSceneDate, imageryTarget, ndviToRgba, pinNdvi, rgbToRgba, type Scene } from "../../../lib/imagery";
import { revealedCount, revealOrder, timeAfter, useReducedMotion } from "./sceneLogic";
import "./scenes.css";

// The claim's field from space, as a time-lapse: the Sentinel-2 crop from
// before planting turns, pixel by pixel in a scattered order, into the crop
// from after. Neighbours green up; a failed field stays bare.

const REVEAL_MS = 2500;
/** The ring's width in pixels: 50 m at 10 m a pixel, about a smallholder's field. */
const RING_PX = 5;

type Props = { field?: ClaimResult["field"]; activatedAt: number; active: boolean };

const layer = (s: Scene, mode: Mode) => (mode === "ndvi" ? ndviToRgba(s.ndvi) : rgbToRgba(s.rgb));
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtNdvi = (s: Scene) => pinNdvi(s)?.toFixed(2) ?? "not seen (cloud)";

export function FieldTimelapse({ field, activatedAt, active }: Props) {
  const target = imageryTarget(field, activatedAt);
  // Fetch only once the scene has been on screen.
  const [wanted, setWanted] = useState(active);
  useEffect(() => {
    if (active) setWanted(true);
  }, [active]);
  const { img, retry } = useImagery(target, wanted);
  const reduced = useReducedMotion();
  const [mode, setMode] = useState<Mode>("colour");
  const [run, setRun] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timeRef = useRef<HTMLDivElement>(null);

  const loaded = typeof img === "object" ? img : undefined;
  const end = loaded?.after ?? loaded?.before ?? undefined;
  const start =
    loaded?.before && loaded.after && loaded.before.width === loaded.after.width && loaded.before.height === loaded.after.height
      ? loaded.before
      : undefined;

  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx || !end) return;
    const { width: w, height: h } = end;
    const to = layer(end, mode);
    const setProgress = (p: number) => timeRef.current?.style.setProperty("--p", String(p));
    if (!start || reduced || !active) {
      ctx.putImageData(new ImageData(to, w, h), 0, 0);
      setProgress(1);
      return;
    }
    const frame = layer(start, mode);
    const order = revealOrder(w * h);
    let done = 0;
    let t0 = 0;
    let raf = 0;
    const tick = (now: number) => {
      t0 ||= now;
      const n = revealedCount(now - t0, REVEAL_MS, order.length);
      for (; done < n; done++) {
        const i = order[done]! * 4;
        frame.set(to.subarray(i, i + 4), i);
      }
      ctx.putImageData(new ImageData(frame, w, h), 0, 0);
      setProgress(n / order.length);
      if (n < order.length) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [start, end, mode, run, active, reduced]);

  if (typeof img === "string") {
    return (
      <p className="scene-note scene-note--error" role="status">
        The satellite images could not be loaded: {img}{" "}
        <button type="button" className="link" onClick={retry}>
          Try again
        </button>
      </p>
    );
  }
  if (loaded && !end) return <p className="scene-note">No clear Sentinel-2 scene of this field yet.</p>;

  const place = target.demo ? "Demo farm near Mukono, Uganda" : `Field at ${target.lat.toFixed(4)}, ${target.lon.toFixed(4)}`;
  const later = end && timeAfter(target.plantedAt, end.date);
  const dates = end && (start ? `Before planting ${fmtSceneDate(start.date)}, then ${fmtSceneDate(end.date)}.` : `${fmtSceneDate(end.date)}.`);
  const ndvi = end && (start ? `Green-up (NDVI) at the ring ${fmtNdvi(start)}, then ${fmtNdvi(end)}.` : `Green-up (NDVI) at the ring ${fmtNdvi(end)}.`);
  const described = end
    ? `Sentinel-2 ${mode === "ndvi" ? "green-up map" : "true-colour image"} of the ${target.demo ? "demo farm" : "field"}, ${end.metresPerPixel} m per pixel. ${dates} The ring marks the field. ${ndvi}`
    : undefined;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;

  return (
    <figure className="scene-field">
      <div className="scene-field__bar">
        <p className="scene-field__where">{place}</p>
        <LayerToggle mode={mode} onMode={setMode} />
      </div>
      <div className="scene-field__frame">
        {end ? (
          <>
            <canvas ref={canvasRef} width={end.width} height={end.height} className="scene-field__canvas" role="img" aria-label={described} />
            <span
              className="scene-field__ring"
              style={{ left: pct(end.pin.x, end.width), top: pct(end.pin.y, end.height), width: pct(RING_PX, end.width) }}
              aria-hidden="true"
            />
            {start && (
              <div className="scene-field__time" ref={timeRef} style={{ "--p": 1 } as CSSProperties}>
                <div className="scene-field__track" aria-hidden="true">
                  <span className="scene-field__fill" />
                  <span className="scene-field__lane">
                    <span className="scene-field__dot" />
                  </span>
                </div>
                {!reduced && (
                  <button type="button" className="scene-field__replay" onClick={() => setRun((r) => r + 1)} aria-label="Replay the time-lapse">
                    Replay
                  </button>
                )}
                <p className="scene-field__ends" aria-hidden="true">
                  <span>Planted {fmtDay(target.plantedAt)}</span>
                  <span>{later ?? fmtSceneDate(end.date)}</span>
                </p>
              </div>
            )}
          </>
        ) : (
          <span className="scene-field__wait">{wanted ? "Fetching the Sentinel-2 scenes…" : ""}</span>
        )}
      </div>
      <figcaption className="scene-field__cap">
        {mode === "ndvi" && (
          <span className="scene-field__legend">
            <span className="sat__ramp" aria-hidden="true" /> From bare soil to green leaves. Dark where cloud hid the ground.
          </span>
        )}
        <span className="scene-field__say">
          Sentinel-2, {end?.metresPerPixel ?? 10} m per pixel. The ring is the field.
        </span>
        {end && (
          <span className="scene-field__facts">
            {dates} {ndvi}
          </span>
        )}
        <span className="scene-field__credit">{loaded?.credit ?? DEFAULT_CREDIT}</span>
      </figcaption>
    </figure>
  );
}
