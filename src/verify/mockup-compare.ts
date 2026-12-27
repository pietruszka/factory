import { PNG } from 'pngjs';

import type { VisionJudge } from '../ports/ui-browser.js';

/** The images are split into GRID by GRID regions. */
const GRID = 4;
const MAX_SHARE = 0.02;
/** A colour channel may be this far off, of 255, so text smoothing is not a difference. */
const TOLERANCE = 32;

interface RegionResult {
  /** `row-<n>-col-<n>`, counted from 1. */
  region: string;
  x: number;
  y: number;
  width: number;
  height: number;
  diff_percent: number;
  ok: boolean;
  /** Why the region failed. */
  note?: string;
}

interface MockupComparison {
  ok: boolean;
  /** `not run` without a judge: the pixel diff decides alone. */
  vision: 'run' | 'not run';
  regions: RegionResult[];
  /** The screenshot in pale grey with every differing pixel in red. */
  overlay: Buffer;
}

/** One channel of a pixel as it shows on a white page. */
function channel(image: PNG, at: number, offset: number): number {
  const alpha = (image.data[at + 3] ?? 0) / 255;
  return (image.data[at + offset] ?? 0) * alpha + 255 * (1 - alpha);
}

const differs = (a: PNG, b: PNG, at: number): boolean =>
  [0, 1, 2].some((offset) => Math.abs(channel(a, at, offset) - channel(b, at, offset)) > TOLERANCE);

/**
 * Compares the screenshot with the mockup region by region. More than 2% of differing pixels fails a region, and so
 * does the judge; neither can overrule the other. Throws when an image cannot be decoded or the sizes differ.
 * Only a canary test passes `maxShare`, to show that a weakened limit is noticed.
 */
export async function compareWithMockup(mockupPng: Buffer, screenshotPng: Buffer, judge?: VisionJudge, maxShare = MAX_SHARE): Promise<MockupComparison> {
  const mockup = PNG.sync.read(mockupPng);
  const shot = PNG.sync.read(screenshotPng);
  const { width, height } = mockup;
  if (shot.width !== width || shot.height !== height) {
    throw new Error(`the screenshot is ${shot.width}x${shot.height} and the mockup is ${width}x${height}`);
  }

  const overlay = new PNG({ width, height });
  const measured: Array<Omit<RegionResult, 'ok' | 'note' | 'diff_percent'> & { share: number }> = [];
  const edge = (size: number, index: number): number => Math.floor((size * index) / GRID);
  for (let row = 0; row < GRID; row += 1) {
    for (let col = 0; col < GRID; col += 1) {
      const [x, y, right, bottom] = [edge(width, col), edge(height, row), edge(width, col + 1), edge(height, row + 1)];
      // An image narrower than the grid leaves some regions without a pixel.
      if (right === x || bottom === y) continue;
      let count = 0;
      for (let py = y; py < bottom; py += 1) {
        for (let px = x; px < right; px += 1) {
          const at = (py * width + px) * 4;
          const different = differs(mockup, shot, at);
          if (different) count += 1;
          const grey = 191 + (channel(shot, at, 0) + channel(shot, at, 1) + channel(shot, at, 2)) / 12;
          overlay.data.set(different ? [255, 0, 0, 255] : [grey, grey, grey, 255], at);
        }
      }
      const size = { width: right - x, height: bottom - y };
      measured.push({ region: `row-${row + 1}-col-${col + 1}`, x, y, ...size, share: count / (size.width * size.height) });
    }
  }

  const verdicts = await judge?.({ mockup: mockupPng, screenshot: screenshotPng, regions: measured.map(({ region, x, y, width: w, height: h }) => ({ region, x, y, width: w, height: h })) });
  const regions = measured.map(({ share, ...region }): RegionResult => {
    const problems: string[] = [];
    if (share > maxShare) problems.push(`${(share * 100).toFixed(2)}% of the pixels differ, the limit is 2%`);
    if (verdicts !== undefined) {
      const verdict = verdicts.find((item) => item.region === region.region);
      if (verdict?.ok !== true) problems.push(`vision: ${verdict?.note ?? 'no verdict'}`);
    }
    const result: RegionResult = { ...region, diff_percent: Number((share * 100).toFixed(2)), ok: problems.length === 0 };
    if (problems.length > 0) {
      result.note = `${problems.join('; ')} (x ${region.x}, y ${region.y}, ${region.width}x${region.height})`;
    }
    return result;
  });
  return {
    ok: regions.every((region) => region.ok),
    vision: verdicts === undefined ? 'not run' : 'run',
    regions,
    overlay: PNG.sync.write(overlay),
  };
}
