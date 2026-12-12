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

const SHOWN: Record<BagState, { state: string; sub: string; tone: "tied" | "unsold" | "used" }> = {
  tied: { state: "Tied to a farmer", sub: "Code used", tone: "tied" },
  unsold: { state: "Not sold yet", sub: "Code hidden", tone: "unsold" },
  closed: { state: "Batch closed", sub: "Code void", tone: "used" },
  checking: { state: "Checking the chain…", sub: "Code hidden", tone: "unsold" },
  unknown: { state: "Could not check", sub: "Code hidden", tone: "unsold" },
};

const groups = (code: string) => code.match(/.{1,4}/g)?.join(" ") ?? code;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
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
          {copied === "all" ? "Copied" : "Copy all labels"}
        </button>
        <button type="button" className="btn btn--quiet btn--sm" onClick={csv}>
          Download CSV
        </button>
      </div>
      {copied === "blocked" && (
        <p className="status status--error try-no-print" role="alert">
          This browser blocks copying. Download the CSV instead, or use Give to a farmer.
        </p>
      )}
      <ul className="try-sheet">
        {bags.map(({ label, index, code }) => {
          const state = states[index] ?? "checking";
          const shown = SHOWN[state];
          // A used code can be handed over again: the farmer side then shows the refusal.
          const open = state !== "closed";
          const used = state === "tied";
          return (
            <li key={label}>
              <MiniTag name={`Bag ${index + 1}`} state={shown.state} sub={shown.sub} tone={shown.tone}>
                {open && (
                  <span className="try-labels__acts try-no-print">
                    <button type="button" className="link" onClick={() => onGiveLabel(label)}>
                      {used ? "Try this code again" : "Give to a farmer"}
                    </button>
                    <button type="button" className="link" onClick={() => void copy(label, index)}>
                      {copied === index ? "Copied" : "Copy label"}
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
