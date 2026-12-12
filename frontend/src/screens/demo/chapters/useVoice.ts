import { useCallback, useEffect, useRef, useState } from "react";

// The spoken lines, one audio file per line id (`urlOf`). Sound starts off
// and the choice is remembered, for the whole site. Browsers refuse to play
// before the viewer has touched the page: then the button shows "Sound off"
// without forgetting that they wanted it on.

const KEY = "seedproof.sound";

function readSaved(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

function save(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Private mode: the choice lasts for this visit only.
  }
}

export type Voice<Id extends string> = {
  /** Sound is on and the browser lets it play. */
  on: boolean;
  toggle: () => void;
  /** Speak a beat's line; `next` is loaded meanwhile so it starts on time. */
  say: (id: Id, next?: Id) => void;
  /** The line's time is over (the audio has ended by then). */
  done: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
};

export function useVoice<Id extends string>(urlOf: (id: Id) => string): Voice<Id> {
  const [saved, setSaved] = useState(readSaved);
  const [blocked, setBlocked] = useState(false);
  const on = saved && !blocked;
  const onRef = useRef(on);
  onRef.current = on;
  const line = useRef<{ audio?: HTMLAudioElement; speaking: boolean }>({ speaking: false });
  const next = useRef<{ id: Id; audio: HTMLAudioElement }>();
  const paused = useRef(false);

  const play = useCallback((audio: HTMLAudioElement) => {
    audio.play().catch((e: unknown) => {
      // Only a refusal means "not allowed yet"; a pause during loading rejects too.
      if (e instanceof DOMException && e.name === "NotAllowedError") setBlocked(true);
    });
  }, []);

  // ponytail: `urlOf` is read once, as the callbacks are made: pass a module-level function.
  const load = (id: Id): HTMLAudioElement => {
    const audio = new Audio(urlOf(id));
    audio.preload = "auto";
    return audio;
  };

  const say = useCallback(
    (id: Id, after?: Id) => {
      line.current.audio?.pause();
      line.current = { speaking: true };
      if (!onRef.current) return;
      const audio = next.current?.id === id ? next.current.audio : load(id);
      next.current = after ? { id: after, audio: load(after) } : undefined;
      line.current.audio = audio;
      if (!paused.current) play(audio);
    },
    [play],
  );

  const done = useCallback(() => {
    line.current.speaking = false;
  }, []);

  const pause = useCallback(() => {
    paused.current = true;
    line.current.audio?.pause();
  }, []);

  const resume = useCallback(() => {
    paused.current = false;
    const { audio, speaking } = line.current;
    if (audio && speaking && onRef.current && !audio.ended) play(audio);
  }, [play]);

  const stop = useCallback(() => {
    line.current.audio?.pause();
    line.current = { speaking: false };
    next.current = undefined;
  }, []);

  // Turning sound on starts with the next line, not halfway through this one.
  const toggle = useCallback(() => {
    const want = !onRef.current;
    save(want);
    setSaved(want);
    setBlocked(false);
    if (!want) line.current.audio?.pause();
  }, []);

  useEffect(() => stop, [stop]);

  return { on, toggle, say, done, pause, resume, stop };
}
