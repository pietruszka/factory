import { useEffect, useRef, useState } from 'react';

import type { ExplorerBody } from '../../hooks/use-explorer';

const SPEEDS = [1, 1.5, 2, 0.5];

export type Player = ReturnType<typeof usePlayer>;

/** The one video of the Recording card: which attempt it plays, where it is, and the round at that moment. */
export function usePlayer({ attempts, actions }: ExplorerBody) {
  const video = useRef<HTMLVideoElement>(null);
  const startAt = useRef(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [at, setAt] = useState({ attempt: 0, seconds: 0 });
  const [length, setLength] = useState({ attempt: 0, seconds: 0 });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [broken, setBroken] = useState<readonly string[]>([]);

  const shown = attempts.find(({ attempt }) => attempt === chosen) ?? attempts.at(-1);
  const attempt = shown?.attempt ?? 0;
  const time = at.attempt === attempt ? at.seconds : 0;
  const plays = (number: number): boolean => attempts.some((item) => item.attempt === number && item.video !== null && item.video.bytes !== null && !broken.includes(item.video.url));
  // The first action of each round. Actions are saved in order.
  const rounds = actions
    .filter((action) => action.attempt === attempt)
    .filter((action, index, own) => own.findIndex(({ round }) => round === action.round) === index)
    .flatMap(({ round, at_ms }) => (at_ms === null ? [] : [{ round, seconds: at_ms / 1000 }]));
  const known = length.attempt === attempt && Number.isFinite(length.seconds);

  const url = shown?.video?.url;
  useEffect(() => {
    const element = video.current;
    if (element === null || url === undefined) return;
    // A new element starts here once it has loaded.
    if (startAt.current > 0) element.currentTime = startAt.current;
    startAt.current = 0;
    // React drops an event that comes before the element is on the page, so what it told is read here.
    if (element.readyState > 0) setLength({ attempt, seconds: element.duration });
    if (element.error) setBroken((urls) => [...urls, url]);
  }, [attempt, url]);

  function show(next: number, seconds: number): void {
    if (next === attempt) {
      if (video.current !== null) video.current.currentTime = seconds;
    } else {
      video.current?.pause();
      startAt.current = seconds;
      setPlaying(false);
      setChosen(next);
    }
    setAt({ attempt: next, seconds });
  }

  return {
    video,
    attempt,
    shown,
    time,
    /** Null until the browser knows it. */
    length: known ? length.seconds : null,
    playing,
    speed,
    rounds,
    /** The latest round that had begun at `time`. */
    round: rounds.filter(({ seconds }) => Math.round(seconds * 1000) <= Math.round(time * 1000)).at(-1)?.round ?? null,
    /** Whether this attempt has a video that can be played. */
    plays,
    unplayable: shown?.video != null && broken.includes(shown.video.url),
    show,
    toggle: () => {
      const element = video.current;
      if (element === null) return;
      element.playbackRate = speed;
      // A rejected play is an attempt switch, or a file error, which `onError` reports.
      if (element.paused) element.play().catch(() => undefined);
      else element.pause();
    },
    nextSpeed: () => {
      const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1;
      if (video.current !== null) video.current.playbackRate = next;
      setSpeed(next);
    },
    onTime: (seconds: number) => setAt({ attempt, seconds }),
    onLength: (seconds: number) => setLength({ attempt, seconds }),
    onPlaying: setPlaying,
    onBroken: (url: string) => setBroken((urls) => [...urls, url]),
  };
}
