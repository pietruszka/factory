import { useEffect, useRef, useState } from 'react';

import type { ExplorerBody } from '../../hooks/use-explorer';
import { roundTitle } from './round-title';

const SPEEDS = [1, 1.5, 2, 0.5];

/** The place in the video, in seconds, that shows an action happen: just before it starts. */
export const leadIn = (atMs: number): number => Math.max(0, atMs / 1000 - 0.5);

export type Player = ReturnType<typeof usePlayer>;

/** The one video of the Recording card: which attempt it plays, where it is, and the round at that moment. */
export function usePlayer({ attempts, actions }: ExplorerBody) {
  const video = useRef<HTMLVideoElement>(null);
  const startAt = useRef(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [at, setAt] = useState({ attempt: 0, seconds: 0 });
  const [lengths, setLengths] = useState<Readonly<Record<number, number>>>({});
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [broken, setBroken] = useState<readonly string[]>([]);

  const shown = attempts.find(({ attempt }) => attempt === chosen) ?? attempts.at(-1);
  const attempt = shown?.attempt ?? 0;
  const time = at.attempt === attempt ? at.seconds : 0;
  const plays = (number: number): boolean => attempts.some((item) => item.attempt === number && item.video !== null && item.video.bytes !== null && !broken.includes(item.video.url));
  // The first action of each round, and of each title in it: a round can run several checks. Actions are saved in order.
  const own = actions.filter((action) => action.attempt === attempt);
  const rounds = own
    .filter((action, index) => own.findIndex(({ round, title }) => round === action.round && title === action.title) === index)
    .flatMap(({ round, title, at_ms }) => (at_ms === null ? [] : [{ round, seconds: leadIn(at_ms), title: roundTitle(own.filter((action) => action.round === round && action.title === title)) }]));
  /** The latest of these that had begun at `seconds`. */
  const roundAt = (seconds: number) => rounds.filter((item) => Math.round(item.seconds * 1000) <= Math.round(seconds * 1000)).at(-1);
  const lengthOf = (number: number): number | null => {
    const seconds = lengths[number];
    return seconds === undefined || !Number.isFinite(seconds) ? null : seconds;
  };
  const setLength = (number: number, seconds: number): void => setLengths((all) => ({ ...all, [number]: seconds }));

  // The chips name the length of every recording, and only one of them is on the page.
  const files = attempts.length < 2 ? '' : attempts.filter((item) => plays(item.attempt)).map((item) => `${item.attempt} ${item.video?.url ?? ''}`).join('\n');
  useEffect(() => {
    const probes = files === '' ? [] : files.split('\n').map((file) => {
      const [number = '', src = ''] = file.split(' ');
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.onloadedmetadata = () => setLength(Number(number), probe.duration);
      probe.src = src;
      return probe;
    });
    return () => probes.forEach((probe) => probe.removeAttribute('src'));
  }, [files]);

  const url = shown?.video?.url;
  useEffect(() => {
    setPlaying(false);
    const element = video.current;
    if (element === null || url === undefined) return;
    // A new element starts here once it has loaded.
    if (startAt.current > 0) element.currentTime = startAt.current;
    startAt.current = 0;
    // React drops an event that comes before the element is on the page, so what it told is read here.
    if (element.readyState > 0) setLength(attempt, element.duration);
    if (element.error) setBroken((urls) => [...urls, url]);
  }, [attempt, url]);

  function show(next: number, seconds: number): void {
    if (next === attempt) {
      if (video.current !== null) video.current.currentTime = seconds;
    } else {
      video.current?.pause();
      startAt.current = seconds;
    }
    // Polling adds attempts. The one that a person looks at stays.
    setChosen(next);
    setAt({ attempt: next, seconds });
  }

  return {
    video,
    attempt,
    shown,
    time,
    /** Null until the browser knows it. */
    length: lengthOf(attempt),
    lengthOf,
    playing,
    speed,
    rounds,
    round: roundAt(time)?.round ?? null,
    roundAt,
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
    onLength: (seconds: number) => setLength(attempt, seconds),
    onPlaying: (now: boolean) => {
      setPlaying(now);
      if (now) setChosen(attempt);
    },
    onBroken: (url: string) => setBroken((urls) => [...urls, url]),
  };
}
