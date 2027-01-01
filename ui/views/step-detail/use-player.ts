import { useEffect, useRef, useState } from 'react';

import type { ExplorerBody } from '../../hooks/use-explorer';
import { roundTitle } from './round-title';
import { fileAt, leadIn, partsOf, shownAt } from './video-parts';

/** Half speed first, because Factory does about four actions in a second. */
const SPEEDS = [0.5, 1, 1.5, 2];

export type Player = ReturnType<typeof usePlayer>;

/**
 * The one video of the Recording card: which attempt it plays, where it is, and the round at that moment.
 * Every time it gives out is without the waits for the model, which it skips.
 */
export function usePlayer({ attempts, actions }: ExplorerBody) {
  const video = useRef<HTMLVideoElement>(null);
  const startAt = useRef(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [at, setAt] = useState({ attempt: 0, seconds: 0 });
  const [lengths, setLengths] = useState<Readonly<Record<number, number>>>({});
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(0.5);
  const [broken, setBroken] = useState<readonly string[]>([]);

  const shown = attempts.find(({ attempt }) => attempt === chosen) ?? attempts.at(-1);
  const attempt = shown?.attempt ?? 0;
  /** Null until the browser knows it. */
  const fileLength = (number: number): number | null => {
    const seconds = lengths[number];
    return seconds === undefined || !Number.isFinite(seconds) ? null : seconds;
  };
  const partsIn = (number: number) => partsOf(actions.flatMap((action) => (action.attempt === number && action.at_ms !== null ? [action.at_ms] : [])), fileLength(number));
  const parts = partsIn(attempt);
  const time = shownAt(parts, at.attempt === attempt ? at.seconds : 0);
  const plays = (number: number): boolean => attempts.some((item) => item.attempt === number && item.video !== null && item.video.bytes !== null && !broken.includes(item.video.url));
  // The first action of each round, and of each title in it: a round can run several checks. Actions are saved in order.
  const own = actions.filter((action) => action.attempt === attempt);
  const rounds = own
    .filter((action, index) => own.findIndex(({ round, title }) => round === action.round && title === action.title) === index)
    .flatMap(({ round, title, at_ms }) => (at_ms === null ? [] : [{ round, seconds: shownAt(parts, leadIn(at_ms)), title: roundTitle(own.filter((action) => action.round === round && action.title === title)) }]));
  /** The latest of these that had begun at `seconds`. */
  const roundAt = (seconds: number) => rounds.filter((item) => Math.round(item.seconds * 1000) <= Math.round(seconds * 1000)).at(-1);
  const lengthOf = (number: number): number | null => {
    const seconds = fileLength(number);
    return seconds === null ? null : shownAt(partsIn(number), seconds);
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

  function onTime(seconds: number): void {
    setAt({ attempt, seconds });
    if (!playing || video.current === null) return;
    const next = parts.find(({ to }) => to > seconds);
    if (next === undefined) video.current.pause();
    // A browser can land just before the place it was sent to.
    else if (seconds < next.from - 0.1) video.current.currentTime = next.from;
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
    /** Goes to a place in the file, such as the start of an action. */
    show,
    /** Goes to a place on the timeline. */
    seek: (seconds: number) => show(attempt, fileAt(parts, seconds)),
    /** Where an action is on the timeline of its attempt. */
    clockAt: (number: number, atMs: number) => shownAt(partsIn(number), atMs / 1000),
    /** Whether waits are left out of this attempt. */
    cut: (fileLength(attempt) ?? 0) - (lengthOf(attempt) ?? 0) >= 1,
    toggle: () => {
      const element = video.current;
      if (element === null) return;
      element.playbackRate = speed;
      if (element.paused && !parts.some(({ to }) => to > element.currentTime)) element.currentTime = parts[0]?.from ?? 0;
      // A rejected play is an attempt switch, or a file error, which `onError` reports.
      if (element.paused) element.play().catch(() => undefined);
      else element.pause();
    },
    nextSpeed: () => {
      const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1;
      if (video.current !== null) video.current.playbackRate = next;
      setSpeed(next);
    },
    onTime,
    onLength: (seconds: number) => setLength(attempt, seconds),
    onPlaying: (now: boolean) => {
      setPlaying(now);
      if (now) setChosen(attempt);
    },
    onBroken: (url: string) => setBroken((urls) => [...urls, url]),
  };
}
