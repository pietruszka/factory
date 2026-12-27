import { PNG } from 'pngjs';
import { describe, expect, test } from 'vitest';

import { compareWithMockup } from '../../src/verify/mockup-compare.js';
import { pngOf } from '../support/png.js';

const WHITE = [255, 255, 255, 255] as const;
const BLACK = [0, 0, 0, 255] as const;
const blank = pngOf(40, 40, () => WHITE);
/** 10x10 pixel regions; `count` black pixels at the top of the second one. */
const marked = (count: number) => pngOf(40, 40, (x, y) => (y === 0 && x >= 10 && x < 10 + count ? BLACK : WHITE));
const failing = async (...args: Parameters<typeof compareWithMockup>) =>
  (await compareWithMockup(...args)).regions.filter((region) => !region.ok);

describe('compareWithMockup', () => {
  test('identical images pass in all 16 regions', async () => {
    const result = await compareWithMockup(blank, blank);

    expect(result).toMatchObject({ ok: true, vision: 'not run' });
    expect(result.regions).toHaveLength(16);
  });

  test('2% of a region passes, 3% fails that region only and marks the pixels in the overlay', async () => {
    expect(await failing(blank, marked(2))).toEqual([]);

    const result = await compareWithMockup(blank, marked(3));

    expect(result.ok).toBe(false);
    expect(result.regions.filter((region) => !region.ok)).toEqual([
      {
        region: 'row-1-col-2',
        x: 10,
        y: 0,
        width: 10,
        height: 10,
        diff_percent: 3,
        ok: false,
        note: '3.00% of the pixels differ, the limit is 2% (x 10, y 0, 10x10)',
      },
    ]);
    const overlay = PNG.sync.read(result.overlay).data;
    expect([...overlay.subarray(9 * 4, 11 * 4)]).toEqual([254, 254, 254, 255, 255, 0, 0, 255]);
  });

  test('a small colour shift and a transparent mockup on a white page are not differences', async () => {
    expect(await failing(pngOf(40, 40, () => [0, 0, 0, 0]), pngOf(40, 40, () => [235, 235, 235, 255]))).toEqual([]);
  });

  test('every pixel belongs to a region when the size does not divide by four, and a tiny image still compares', async () => {
    const corner = pngOf(43, 41, (x, y) => (x >= 40 && y >= 38 ? BLACK : WHITE));

    expect((await failing(pngOf(43, 41, () => WHITE), corner)).map((region) => region.region)).toEqual(['row-4-col-4']);
    expect(await failing(pngOf(2, 1, () => WHITE), pngOf(2, 1, () => BLACK))).toHaveLength(2);
  });

  test('the judge can fail a region the pixels pass, and a region without a verdict fails', async () => {
    const regions = await failing(blank, blank, ({ regions: asked }) =>
      Promise.resolve(asked.slice(1).map(({ region }) => ({ region, ok: region !== 'row-1-col-2', note: 'wrong font' }))),
    );

    expect(regions.map(({ region, note }) => [region, note])).toEqual([
      ['row-1-col-1', 'vision: no verdict (x 0, y 0, 10x10)'],
      ['row-1-col-2', 'vision: wrong font (x 10, y 0, 10x10)'],
    ]);
  });

  test('images of different sizes are refused', async () => {
    await expect(compareWithMockup(blank, pngOf(40, 39, () => WHITE))).rejects.toThrow('the screenshot is 40x39 and the mockup is 40x40');
  });
});
