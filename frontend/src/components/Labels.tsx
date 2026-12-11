import { useRef, useState } from "react";

import { shortHash } from "../lib/format";
import { decodeLabel } from "../lib/label";

// The batch's bag labels as printable seed-packet cards. A label is the one
// string a farmer pastes to activate cover; the code inside is a secret until
// the bag is opened.

type Props = { batchName: string; labels: string[]; onGiveLabel: (label: string) => void };

const groups = (code: string) => code.match(/.{1,4}/g)?.join(" ") ?? code;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}

export function Labels({ batchName, labels, onGiveLabel }: Props) {
  const [copied, setCopied] = useState<number | "all">();
  const sheet = useRef<HTMLDivElement>(null);
  const copy = async (text: string, which: number | "all") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(undefined), 2000);
    } catch {
      alert("Copying is blocked in this browser: select the label text and copy it by hand.");
    }
  };
  const csv = () =>
    download(
      `seedproof-${batchName.slice(0, 8)}.csv`,
      ["batch,bag,code,label", ...labels.map((l) => {
        const d = decodeLabel(l);
        return `${d.batchName},${d.index},${d.code},${l}`;
      })].join("\n") + "\n",
    );
  const print = () => {
    sheet.current?.classList.add("print-target");
    window.print();
    sheet.current?.classList.remove("print-target");
  };

  return (
    <div className="labels" ref={sheet}>
      <div className="labels__tools no-print">
        <button type="button" className="btn btn--quiet" onClick={() => copy(labels.join("\n"), "all")}>
          {copied === "all" ? "Copied" : "Copy all"}
        </button>
        <button type="button" className="btn btn--quiet" onClick={csv}>
          Download CSV
        </button>
        <button type="button" className="btn btn--quiet" onClick={print}>
          Print
        </button>
      </div>
      <ul className="labels__grid">
        {labels.map((label, i) => {
          const { index, code } = decodeLabel(label);
          return (
            <li key={label} className="seedlabel">
              <p className="seedlabel__brand">Seedproof · covered bag</p>
              <p className="seedlabel__bag">
                Bag <span>{index + 1}</span> <span className="seedlabel__of">of {labels.length}</span>
              </p>
              <p className="seedlabel__batch mono">Batch {shortHash(batchName, 6)}</p>
              <p className="seedlabel__code mono" aria-label={`Code ${code}`}>
                {groups(code)}
              </p>
              <label className="seedlabel__full">
                <span className="sr-only">Full label for bag {index + 1}</span>
                <textarea readOnly rows={3} value={label} className="mono" onFocus={(e) => e.currentTarget.select()} />
              </label>
              <p className="seedlabel__string print-only mono">{label}</p>
              <div className="seedlabel__actions no-print">
                <button type="button" className="link" onClick={() => copy(label, i)}>
                  {copied === i ? "Copied" : "Copy label"}
                </button>
                <button type="button" className="link" onClick={() => onGiveLabel(label)}>
                  Give to the farmer
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
