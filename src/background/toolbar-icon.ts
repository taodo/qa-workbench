type Color = readonly [number, number, number];
const blue = [30, 79, 190] as const;
const white = [255, 255, 255] as const;
const outline = [30, 42, 71] as const;
const ring = [255, 246, 247] as const;
const darkRed = [124, 24, 46] as const;
const red = [241, 39, 56] as const;
const samples = 8;

function baseColor(x: number, y: number): Color | undefined {
  // Work in 16 px coordinates so all four sizes share the same geometry.
  const fromTileX = Math.max(0, Math.abs(x - 8) - 4.25);
  const fromTileY = Math.max(0, Math.abs(y - 8) - 4.25);
  if (Math.hypot(fromTileX, fromTileY) >= 3.25) return;

  const lens = Math.hypot(x - 6.7, y - 7);
  const handle = Math.max(0, Math.min(1, ((x - 9.3) + (y - 9.6)) / 6));
  const fromHandle = Math.hypot(x - 9.3 - handle * 3, y - 9.6 - handle * 3);
  return (lens >= 2.45 && lens <= 4.2) || fromHandle <= 1 ? white : blue;
}

function tint(alpha: number): Color {
  return [
    darkRed[0] + (red[0] - darkRed[0]) * alpha,
    darkRed[1] + (red[1] - darkRed[1]) * alpha,
    darkRed[2] + (red[2] - darkRed[2]) * alpha,
  ];
}

export function toolbarIconPixels(size: number, dotOpacity?: number): Uint8ClampedArray<ArrayBuffer> {
  const pixels = new Uint8ClampedArray(size * size * 4);
  const fill = dotOpacity === undefined ? undefined : tint(dotOpacity);
  const scale = 16 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let covered = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = (x + (sx + 0.5) / samples) * scale;
          const py = (y + (sy + 0.5) / samples) * scale;
          const dot = fill ? Math.hypot(px - 12.75, py - 3.25) : Infinity;
          const color = dot < 2 ? fill : dot < 2.75 ? ring : dot < 3.15 ? outline : baseColor(px, py);
          if (color) {
            covered++;
            r += color[0];
            g += color[1];
            b += color[2];
          }
        }
      }
      if (covered) pixels.set([r / covered, g / covered, b / covered, 255 * covered / samples ** 2],
        (y * size + x) * 4);
    }
  }
  return pixels;
}
