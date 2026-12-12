import { useEffect, useRef } from "react";

import { useImagery } from "../../../components/SatelliteView";
import { type ImageryTarget, rgbToRgba, type Scene } from "../../../lib/imagery";
import { dayMonth } from "./evidence";

// The field from space in chapter 4: the verifier's real Sentinel-2 crops,
// before planting under after planting. The beats never touch this part: they
// set classes on the frame around it (is-scan, is-after, is-pulse), and CSS
// reveals the after picture under a scan line. It fetches as the chapter
// mounts, so the pictures are there by the time the satellite speaks.

function paint(canvas: HTMLCanvasElement | null, scene: Scene | null) {
  const ctx = canvas?.getContext("2d");
  if (!ctx || !scene) return;
  ctx.putImageData(new ImageData(rgbToRgba(scene.rgb), scene.width, scene.height), 0, 0);
}

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

export function SatScan({ target }: { target: ImageryTarget }) {
  const { img } = useImagery(target);
  const loaded = typeof img === "object" ? img : undefined;
  const base = loaded?.before ?? loaded?.after ?? null;
  // The after picture scans in over the before one only when both exist at the same size.
  const top =
    loaded?.before && loaded.after && loaded.after.width === loaded.before.width && loaded.after.height === loaded.before.height
      ? loaded.after
      : null;
  const baseRef = useRef<HTMLCanvasElement>(null);
  const topRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    paint(baseRef.current, base);
    paint(topRef.current, top);
  }, [base, top]);

  if (img === undefined) return <span className="cx-c4-sat__none">Fetching the Sentinel-2 picture…</span>;
  if (!base) return <span className="cx-c4-sat__none">Picture not available</span>;

  const when = (s: Scene) => `${dayMonth(s.date)}, ${Date.parse(s.date) < target.plantedAt ? "before" : "after"} planting`;
  const pin = (top ?? base).pin;
  return (
    <>
      <canvas ref={baseRef} width={base.width} height={base.height} className="cx-c4-sat__img" aria-hidden="true" />
      {top && <canvas ref={topRef} width={top.width} height={top.height} className="cx-c4-sat__img cx-c4-sat__after" aria-hidden="true" />}
      <i className="cx-c4-beam" aria-hidden="true" />
      <i className="cx-c4-sat__pin" style={{ left: pct(pin.x, base.width), top: pct(pin.y, base.height) }} aria-hidden="true" />
      <span className={`cx-c4-sat__date${top ? " cx-c4-sat__date--before" : ""}`}>{when(base)}</span>
      {top && <span className="cx-c4-sat__date cx-c4-sat__date--after">{when(top)}</span>}
    </>
  );
}
