import { useRef, useState } from "react";

import { decodeLabel } from "../lib/label";
import { MiniTag } from "./tag/Tag";

// A batch's bag labels as a sheet of small tags, one per bag. A label is the
// one string a farmer types to activate cover; the code inside is a secret
// until the bag is opened.

export type BagState = "tied" | "unsold" | "closed" | "checking" | "unknown";

type Props = {
  batchName: string;
  labels: string[];
  /** Each bag's state, by bag index. */
  states: BagState[];
  onGiveLabel: (label: string) => void;
};

const SHOWN: Record<BagState, { state: string; tone: "tied" | "unsold" | "used" }> = {
  tied: { state: "Activated", tone: "tied" },
  unsold: { state: "Unsold", tone: "unsold" },
  closed: { state: "Void", tone: "used" },
  checking: { state: "Checking…", tone: "unsold" },
  unknown: { state: "Unknown", tone: "unsold" },
};

const groups = (code: string) => code.match(/.{1,4}/g)?.join(" ") ?? code;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

/** Two sheets for copy, a tick once copied. */
function CopyIcon({ done }: { done: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
      {done ? (
        <path d="M3 8.5l3 3 7-7" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <>
          <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
          <path d="M10.5 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h.5" />
        </>
      )}
    </svg>
  );
}

export function Labels({ batchName, labels, states, onGiveLabel }: Props) {
  const [copied, setCopied] = useState<number | "all" | "blocked">();
  const sheet = useRef<HTMLDivElement>(null);
  const bags = labels.map((label) => ({ label, ...decodeLabel(label) }));

  const copy = async (text: string, which: number | "all") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(undefined), 2000);
    } catch {
      setCopied("blocked");
    }
  };
  const csv = () =>
    download(
      `seedproof-${batchName.slice(0, 8)}.csv`,
      ["batch,bag,code,label", ...bags.map((b) => `${b.batchName},${b.index},${b.code},${b.label}`)].join("\n") + "\n",
    );
  const print = () => {
    sheet.current?.classList.add("print-target");
    window.print();
    sheet.current?.classList.remove("print-target");
  };

  return (
    <div className="try-labels" ref={sheet}>
      <div className="try-labels__tools try-no-print">
        <button type="button" className="btn btn--quiet btn--sm" onClick={print}>
          Print tags
        </button>
        <button type="button" className="btn btn--quiet btn--sm" onClick={() => void copy(labels.join("\n"), "all")}>
          {copied === "all" ? "Copied" : "Copy all"}
        </button>
        <button type="button" className="btn btn--quiet btn--sm" onClick={csv}>
          Download CSV
        </button>
      </div>
      {copied === "blocked" && (
        <p className="status status--error try-no-print" role="alert">
          This browser blocks copying. Use Download CSV or Give to farmer.
        </p>
      )}
      <ul className="try-sheet">
        {bags.map(({ label, index, code }) => {
          const state = states[index] ?? "checking";
          const shown = SHOWN[state];
          // A used code can be handed over again: the farmer side then shows the refusal.
          const open = state !== "closed";
          const bag = index + 1;
          return (
            <li key={label}>
              <MiniTag name={`Bag ${bag}`} state={shown.state} tone={shown.tone}>
                {open && (
                  <span className="try-labels__acts try-no-print">
                    <button type="button" className="link" onClick={() => onGiveLabel(label)}>
                      {state === "tied" ? "Reuse code" : "Give to farmer"}
                    </button>
                    <button
                      type="button"
                      className="try-icon"
                      onClick={() => void copy(label, index)}
                      aria-label={copied === index ? `Copied the code of bag ${bag}` : `Copy the code of bag ${bag}`}
                      title={copied === index ? "Copied" : "Copy code"}
                    >
                      <CopyIcon done={copied === index} />
                    </button>
                  </span>
                )}
                <span className="try-print-only mono">{groups(code)}</span>
                <span className="try-print-only try-print-label mono">{label}</span>
              </MiniTag>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
