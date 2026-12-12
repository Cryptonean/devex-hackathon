import { useCallback, useEffect, useRef, useState } from "react";

import { type BeatId, voiceUrl } from "./beats";

// The spoken lines. Sound starts off and the choice is remembered. Browsers
// refuse to play before the viewer has touched the page: then the button
// shows "Sound off" without forgetting that they wanted it on.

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

export type Voice = {
  /** Sound is on and the browser lets it play. */
  on: boolean;
  toggle: () => void;
  /** Speak a beat's line; `next` is loaded meanwhile so it starts on time. */
  say: (id: BeatId, next?: BeatId) => void;
  /** The line's time is over (the audio has ended by then). */
  done: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
};

export function useVoice(): Voice {
  const [saved, setSaved] = useState(readSaved);
  const [blocked, setBlocked] = useState(false);
  const on = saved && !blocked;
  const onRef = useRef(on);
  onRef.current = on;
  const line = useRef<{ audio?: HTMLAudioElement; speaking: boolean }>({ speaking: false });
  const next = useRef<{ id: BeatId; audio: HTMLAudioElement }>();
  const paused = useRef(false);

  const play = useCallback((audio: HTMLAudioElement) => {
    audio.play().catch((e: unknown) => {
      // Only a refusal means "not allowed yet"; a pause during loading rejects too.
      if (e instanceof DOMException && e.name === "NotAllowedError") setBlocked(true);
    });
  }, []);

  const load = (id: BeatId): HTMLAudioElement => {
    const audio = new Audio(voiceUrl(id));
    audio.preload = "auto";
    return audio;
  };

  const say = useCallback(
    (id: BeatId, after?: BeatId) => {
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
