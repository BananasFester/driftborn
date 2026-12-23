/** Display colours as three numbers from 0 to 1, which is how the shaders take them. */
export type Rgb = readonly [number, number, number];

const seen = new Map<string, Rgb>();

/** '#rrggbb' as numbers (remembered: the rules hand out the same few over and over). */
export function rgb(css: string): Rgb {
  let c = seen.get(css);
  if (!c) {
    const n = parseInt(css.slice(1), 16);
    seen.set(css, (c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]));
  }
  return c;
}

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
