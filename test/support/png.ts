import { PNG } from 'pngjs';

type Rgba = readonly [number, number, number, number];

/** A PNG where `paint` gives the colour of each pixel. */
export function pngOf(width: number, height: number, paint: (x: number, y: number) => Rgba): Buffer {
  const image = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) image.data.set(paint(x, y), (y * width + x) * 4);
  }
  return PNG.sync.write(image);
}
