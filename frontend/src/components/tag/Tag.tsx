import type { CSSProperties, ReactNode } from "react";

import "./tag.css";

// The Seedproof cover drawn as the tag tied to a seed bag. It is the CIP-113
// token, and every screen shows the protocol happening to it.
//
// Sizes are in em of --tag-fs, so one size class (or a parent setting
// --tag-fs) scales the whole tag, its string and its outline together.

export type TagSize = "lg" | "md" | "sm";
/** A verifier's hole in the tag: not yet checked, signed, or being checked now. */
export type Punch = "off" | "on" | "wait";

export const PUNCH_NAMES = ["Photo AI", "Satellite", "Weather"] as const;

type TagProps = {
  /** Label and value pairs, shown top to bottom. */
  rows: [string, string][];
  /** One entry per committee member: Photo AI, Satellite, Weather and records. */
  punches?: [Punch, Punch, Punch];
  title?: string;
  kicker?: string;
  foot?: string;
  size?: TagSize;
  className?: string;
};

const PUNCH_SAID: Record<Punch, string> = { off: "not checked", on: "signed", wait: "checking" };

export function Tag({
  rows,
  punches = ["off", "off", "off"],
  title = "Seedproof cover",
  kicker = "CIP-113 token",
  foot = "Not transferable. Burned when paid.",
  size,
  className = "",
}: TagProps) {
  const summary = `${title}, a ${kicker}. ${rows.map(([k, v]) => `${k}: ${v}`).join(". ")}. Verifiers: ${punches
    .map((p, i) => `${PUNCH_NAMES[i]} ${PUNCH_SAID[p]}`)
    .join(", ")}. ${foot}`;
  return (
    <article className={`tag${size ? ` tag--${size}` : ""} ${className}`} aria-label={summary}>
      <span className="tag__hole" aria-hidden="true" />
      <div className="tag__body" aria-hidden="true">
        <header className="tag__band">
          <b>{title}</b>
          <span>{kicker}</span>
        </header>
        <dl className="tag__rows">
          {rows.map(([k, v]) => (
            <div key={k} className="tag__row">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <div className="tag__punches">
          {punches.map((p, i) => (
            <span key={PUNCH_NAMES[i]} className={`punch punch--${p}`}>
              <i />
              {PUNCH_NAMES[i]}
            </span>
          ))}
        </div>
        <p className="tag__foot">{foot}</p>
      </div>
    </article>
  );
}

type HangingProps = {
  children: ReactNode;
  /** String length, in em of the tag size. Leave out to set `--len` from CSS (default 6em). */
  len?: number;
  size?: TagSize;
  /** Swing slowly by itself (default). Never draggable. */
  swing?: boolean;
  /** Start the swing part way through, so two tags side by side do not move in step. */
  late?: boolean;
  className?: string;
  style?: CSSProperties;
};

/** A nail, a string and whatever hangs from it (a Tag or a TagOutline). */
export function Hanging({ children, len, size, swing = true, late = false, className = "", style }: HangingProps) {
  const classes = ["hanger", size && `tag--${size}`, swing ? "" : "hanger--still", late ? "hanger--late" : "", className]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={classes} style={len === undefined ? style : { ...style, ["--len" as string]: `${len}em` }}>
      <div className="hanger__swing">
        <i className="hanger__nail" aria-hidden="true" />
        <i className="hanger__string" aria-hidden="true" />
        <div className="hanger__item">{children}</div>
      </div>
    </div>
  );
}

/** The dashed outline of a tag: a burned cover, or an empty place in another wallet. */
export function TagOutline({ title, sub, size, className = "" }: { title: string; sub?: string; size?: TagSize; className?: string }) {
  return (
    <div className={`tag-outline${size ? ` tag--${size}` : ""} ${className}`}>
      <svg viewBox="0 0 220 290" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="33,1 187,1 219,19 219,289 1,289 1,19" />
        <circle cx="110" cy="19" r="7" />
      </svg>
      <b>{title}</b>
      {sub && <span>{sub}</span>}
    </div>
  );
}

type MiniTagProps = {
  /** "Bag 3" */
  name: string;
  /** "Tied to a farmer", "Not sold yet" */
  state: string;
  sub?: string;
  /** tied: the green band; unsold: a faded band; used: greyed out. */
  tone?: "tied" | "unsold" | "used";
  children?: ReactNode;
  className?: string;
};

/** A small tag, for a sheet of bag tags or a list of covers. */
export function MiniTag({ name, state, sub, tone = "tied", children, className = "" }: MiniTagProps) {
  return (
    <article className={`minitag minitag--${tone} ${className}`}>
      <span className="tag__hole" aria-hidden="true" />
      <div className="minitag__body">
        <h3 className="minitag__band">{name}</h3>
        <p className="minitag__state">{state}</p>
        {sub && <p className="minitag__sub">{sub}</p>}
        {children && <div className="minitag__extra">{children}</div>}
      </div>
    </article>
  );
}
