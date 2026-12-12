import { type MouseEvent, useEffect, useRef } from "react";

import type { Page, RoleWallets } from "../../App";
import "./shell.css";

// The top bar, fixed over the page: the name, the four sections, where it
// runs, and Connect wallet (which turns into the connected wallet's name).
// Its height is published as --nav-h so each sheet leaves room for it.

const LINKS: { page: Page; label: string }[] = [
  { page: "demo", label: "Demo" },
  { page: "try", label: "Try it yourself" },
  { page: "phone", label: "Phone" },
  { page: "check", label: "Check" },
];

const ROLE: Record<string, string> = { company: "seed company", farmer: "farmer" };

/** "Connect wallet", "Demo wallets", "Lace, farmer" or "2 wallets". */
export function walletLabel(wallets: RoleWallets): string {
  const held = Object.entries(wallets).filter((e): e is [string, NonNullable<(typeof e)[1]>] => Boolean(e[1]));
  if (held.length === 0) return "Connect wallet";
  const browser = held.filter(([, w]) => w.kind === "browser");
  if (browser.length === 0) return "Demo wallets";
  if (browser.length === 1) return `${browser[0][1].name}, ${ROLE[browser[0][0]]}`;
  return `${browser.length} wallets`;
}

type NavProps = {
  page: Page;
  wallets: RoleWallets;
  onConnect: () => void;
  /** Glide to a section. Plain links still work when opened in a new tab. */
  onGo: (page: Page) => void;
};

export function Nav({ page, wallets, onConnect, onGo }: NavProps) {
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const publish = () => document.documentElement.style.setProperty("--nav-h", `${el.offsetHeight}px`);
    const resized = new ResizeObserver(publish);
    resized.observe(el);
    publish();
    return () => resized.disconnect();
  }, []);

  const go = (target: Page) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    history.pushState(null, "", target === "home" ? location.pathname + location.search : `#${target}`);
    onGo(target);
  };

  const label = walletLabel(wallets);
  const connected = label !== "Connect wallet";
  return (
    <header className="nav" ref={bar}>
      <div className="nav__inner page">
        <a className="nav__mark" href="#" onClick={go("home")} aria-current={page === "home" ? "page" : undefined}>
          Seedproof
        </a>
        <nav className="nav__links" aria-label="Main">
          <ul>
            {LINKS.map((l) => (
              <li key={l.page}>
                <a href={`#${l.page}`} onClick={go(l.page)} aria-current={page === l.page ? "page" : undefined}>
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <p className="nav__net">
          <i aria-hidden="true" />
          Cardano preprod, test funds only
        </p>
        <button type="button" className={`nav__connect${connected ? " nav__connect--on" : ""}`} onClick={onConnect}>
          {connected && <i aria-hidden="true" />}
          {label}
        </button>
      </div>
    </header>
  );
}
