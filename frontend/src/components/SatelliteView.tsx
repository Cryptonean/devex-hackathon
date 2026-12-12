import { useEffect, useRef, useState } from "react";

import type { ClaimResult } from "../lib/claim";
import {
  DEFAULT_CREDIT,
  fetchImagery,
  fmtCloudFree,
  fmtSceneDate,
  type Imagery,
  imageryTarget,
  ndviToRgba,
  pinNdvi,
  rgbToRgba,
  type Scene,
} from "../lib/imagery";
import "./evidence.css";

// The field from space: Sentinel-2 true colour before and after planting,
// each pixel 10 m of ground, with the field pin marked and an NDVI layer
// that shows where plants are green.

export type Mode = "colour" | "ndvi";
type Props = { lat: number; lon: number; plantedAt: number; caption?: string };

const SCALE_METRES = 100;

/**
 * The verifier's two Sentinel-2 crops for a field: undefined while loading,
 * a message when they could not be had. Nothing is fetched until `enabled`.
 */
export function useImagery(
  { lat, lon, plantedAt }: { lat: number; lon: number; plantedAt: number },
  enabled = true,
): { img: Imagery | string | undefined; retry: () => void } {
  const [img, setImg] = useState<Imagery | string>();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setImg(undefined);
    fetchImagery({ lat, lon, plantedAt }).then(
      (i) => live && setImg(i),
      (e: unknown) => live && setImg(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [lat, lon, plantedAt, tick, enabled]);
  return { img, retry: () => setTick((t) => t + 1) };
}

function paint(canvas: HTMLCanvasElement | null, pixels: Uint8ClampedArray<ArrayBuffer>, scene: Scene) {
  const ctx = canvas?.getContext("2d");
  if (!ctx) return;
  ctx.putImageData(new ImageData(pixels, scene.width, scene.height), 0, 0);
}

function ScenePanel({ label, scene, mode, state }: { label: string; scene?: Scene | null; mode: Mode; state: "loading" | "ready" | "error" }) {
  const rgbRef = useRef<HTMLCanvasElement>(null);
  const ndviRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!scene) return;
    paint(rgbRef.current, rgbToRgba(scene.rgb), scene);
    paint(ndviRef.current, ndviToRgba(scene.ndvi), scene);
  }, [scene]);

  const date = scene ? fmtSceneDate(scene.date) : "";
  const ndvi = scene ? pinNdvi(scene) : null;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const described = scene
    ? `${label}: Sentinel-2 ${mode === "ndvi" ? "green-up map (NDVI)" : "true-colour image"} of the field on ${date}, ${fmtCloudFree(scene.cloudFree)}. The ring marks the field pin.`
    : undefined;

  return (
    <div className="sat__panel">
      <p className="sat__label">{label}</p>
      <div className="sat__frame" data-mode={mode} data-state={scene ? "scene" : state} role={scene ? "img" : undefined} aria-label={described}>
        {scene ? (
          <>
            <canvas ref={rgbRef} width={scene.width} height={scene.height} className="sat__layer" aria-hidden="true" />
            <canvas ref={ndviRef} width={scene.width} height={scene.height} className="sat__layer sat__ndvi" aria-hidden="true" />
            {/* The pin is already a point on the pixel grid, so it maps straight onto the stretched canvas. */}
            <span className="sat__pin" style={{ left: pct(scene.pin.x, scene.width), top: pct(scene.pin.y, scene.height) }} aria-hidden="true" />
            <span className="sat__scale" style={{ width: pct(SCALE_METRES / scene.metresPerPixel, scene.width) }} aria-hidden="true">
              {SCALE_METRES} m
            </span>
          </>
        ) : (
          <span className="sat__empty">
            {state === "loading" ? "Fetching the scene…" : state === "error" ? "No image" : "No clear scene in this window"}
          </span>
        )}
      </div>
      <p className="sat__meta mono">
        {scene && (
          <>
            <time dateTime={scene.date}>{date}</time>, {fmtCloudFree(scene.cloudFree)}
            <br />
            {ndvi === null ? "No clear pixel at the pin" : `NDVI at the pin ${ndvi.toFixed(2)}`}
          </>
        )}
      </p>
    </div>
  );
}

/** A claim's field: the pin the verifier checked, or the demo farm and its season. */
export function ClaimFieldView({ field, activatedAt }: { field?: ClaimResult["field"]; activatedAt: number }) {
  const t = imageryTarget(field, activatedAt);
  const caption = t.demo ? "Demo farm near Mukono, Uganda, in its 2026 season" : "The field pin from the activation";
  return <SatelliteView lat={t.lat} lon={t.lon} plantedAt={t.plantedAt} caption={caption} />;
}

/** The two layers as a pressed-button pair: true colour, or green-up (NDVI). */
export function LayerToggle({ mode, onMode }: { mode: Mode; onMode: (m: Mode) => void }) {
  return (
    <div className="sat__toggle" role="group" aria-label="Image layer">
      <button type="button" aria-pressed={mode === "colour"} onClick={() => onMode("colour")}>
        True colour
      </button>
      <button type="button" aria-pressed={mode === "ndvi"} onClick={() => onMode("ndvi")}>
        Green-up
      </button>
    </div>
  );
}

export function SatelliteView({ lat, lon, plantedAt, caption }: Props) {
  const { img, retry } = useImagery({ lat, lon, plantedAt });
  const [mode, setMode] = useState<Mode>("colour");

  const loaded = typeof img === "object" ? img : undefined;
  const state = img === undefined ? "loading" : loaded ? "ready" : "error";
  const ids = loaded ? [loaded.before?.sceneId, loaded.after?.sceneId].filter(Boolean).join(", ") : "";

  return (
    <figure className="sat">
      <div className="sat__bar">
        <p className="sat__where mono">
          Sentinel-2 at {lat.toFixed(5)}, {lon.toFixed(5)}
        </p>
        <LayerToggle mode={mode} onMode={setMode} />
      </div>
      <div className="sat__pair">
        <ScenePanel label="Before planting" scene={loaded?.before} mode={mode} state={state} />
        <ScenePanel label="After planting" scene={loaded?.after} mode={mode} state={state} />
      </div>
      {typeof img === "string" && (
        <div className="status status--error" role="alert">
          <p>Could not load the satellite images: {img}</p>
          <button type="button" className="btn btn--quiet btn--sm" onClick={retry}>
            Retry
          </button>
        </div>
      )}
      <figcaption className="sat__caption">
        <span className="sat__legend" data-on={mode === "ndvi" || undefined} aria-hidden={mode !== "ndvi"}>
          <span className="sat__ramp" /> From bare soil to green leaves. Dark where cloud hid the ground.
        </span>
        {caption && <span>{caption}. </span>}
        <span>10 m per pixel. </span>
        <span className="sat__credit" title={ids || undefined}>
          {loaded?.credit ?? DEFAULT_CREDIT}
        </span>
      </figcaption>
    </figure>
  );
}
