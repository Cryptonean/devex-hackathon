import "@fontsource-variable/archivo/wdth.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "../../../styles/tokens.css";
import "../../../styles/global.css";

import { useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

import { parseRecordedRun } from "../../../lib/replay";
import { fromStoredTerms } from "../../../lib/session";
import { BEATS, type ChapterNo, skippedHere } from "./beats";
import sample from "./fixture.json";
import { CHAPTER_MODULES } from "./index";
import { isCancel, refsOf, Tk } from "./kit";
import type { ChapterData } from "./types";

// Dev only (never built): /chapters-dev.html?ch=4 plays one chapter in a loop
// with the sample run, so a chapter can be worked on without the player.
// ?fast=1 jumps every beat to its end state.

const run = parseRecordedRun(sample);
const data: ChapterData = { steps: run.steps, facts: run, terms: fromStoredTerms(run.terms), replay: true };
const params = new URLSearchParams(location.search);
const n = Number(params.get("ch") ?? 1) as ChapterNo;
const fast = params.get("fast") === "1";

function Dev() {
  const stage = useRef<HTMLDivElement>(null);
  const [visit, setVisit] = useState(0);
  const [line, setLine] = useState("");
  const { Stage, beats } = CHAPTER_MODULES[n];

  useEffect(() => {
    const el = stage.current!;
    const tk = new Tk(el, fast);
    (async () => {
      for (const [index, beat] of BEATS.entries()) {
        if (beat.chapter !== n) continue;
        setLine(`${beat.id}  ${beat.caption}`);
        const play = beats[beat.id];
        if (!play) throw new Error(`Chapter ${n} has no beat ${beat.id}`);
        await Promise.all([play({ tk, r: refsOf(el), data: () => data, skipped: skippedHere(index, data.steps) }), tk.wait(beat.seconds * 1000 + 250)]);
        await tk.wait(250);
      }
      await tk.wait(fast ? 0 : 2500);
      if (!fast) setVisit((v) => v + 1);
    })().catch((e: unknown) => {
      if (!isCancel(e)) setLine(`Error: ${e instanceof Error ? e.message : String(e)}`);
    });
    return () => tk.kill();
  }, [visit, beats]);

  return (
    <main style={{ padding: 24 }}>
      <p className="mono" style={{ minHeight: "1.5em" }}>
        Chapter {n}: {line}
      </p>
      <div style={{ containerType: "inline-size", maxWidth: 1100, background: "var(--page)", borderRadius: 12, overflow: "hidden" }}>
        <div style={{ fontSize: "calc(100cqw / 63)", padding: "1em" }}>
          <div ref={stage} className="cx-stage" key={visit}>
            <Stage data={data} />
          </div>
        </div>
      </div>
      <p className="small" style={{ marginTop: 12 }}>
        Chapters: {[1, 2, 3, 4, 5].map((c) => (
          <a key={c} href={`?ch=${c}`} style={{ marginRight: 12 }}>
            {c}
          </a>
        ))}
        <a href={`?ch=${n}&fast=1`}>end state</a>
      </p>
    </main>
  );
}

// One root, kept across hot reloads, so two loops never run on one stage.
const host = window as unknown as { chaptersDevRoot?: Root };
host.chaptersDevRoot ??= createRoot(document.getElementById("root")!);
host.chaptersDevRoot.render(<Dev />);
