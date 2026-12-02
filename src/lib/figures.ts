import type { GhostId } from './ghosts';

/**
 * Pixel-art ghosts in the spirit of the Chrome offline dinosaur: small, blocky,
 * readable at 16x16. Each figure is 16 strings of 16 characters; every character
 * is a key of PALETTE ('.' is transparent).
 *
 * PALETTE values are the hex values of the candlelit theme tokens in src/index.css.
 * Tailwind v4 only emits theme variables that are used in CSS, so the SVG fills
 * carry the hex values directly; figures.test.ts checks they still match the theme.
 */
export const GRID_SIZE = 16;

export const PALETTE: Readonly<Record<string, string>> = {
  A: '#e8b84f', // candle-400
  B: '#b8791c', // candle-600
  C: '#f8e3b0', // candle-200
  G: '#bcab87', // parchment-300
  K: '#120d0a', // crypt-900
  W: '#f7efdc', // parchment-50
};

export const FIGURES: Readonly<Record<GhostId, readonly string[]>> = {
  // A bearded sysadmin: grey hair and beard, round glasses, amber shirt.
  sysadmin: [
    '................',
    '....GGGGGGGG....',
    '...GGGGGGGGGG...',
    '...GCCCCCCCCG...',
    '...GKKKCCKKKG...',
    '...GKWKCCKWKG...',
    '...GKKKCCKKKG...',
    '...GCCCCCCCCG...',
    '...GGGGGGGGGG...',
    '...GGGKKKKGGG...',
    '...GGGGGGGGGG...',
    '....GGGGGGGG....',
    '.....GGGGGG.....',
    '...AAAGGGGAAA...',
    '..AAAAAAAAAAAA..',
    '..AAAAAAAAAAAA..',
  ],
  // The compiler: a toothed gear with angle brackets cut into it.
  compiler: [
    '......AAAA......',
    '..AA..AAAA..AA..',
    '..AAAAAAAAAAAA..',
    '.AAAAAAAAAAAAAA.',
    '.AAAAAAAAAAAAAA.',
    '.AAAAAAAAAAAAAA.',
    'AAAAAKAAAAKAAAAA',
    'AAAAKAAAAAAKAAAA',
    'AAAKAAAAAAAAKAAA',
    'AAAAKAAAAAAKAAAA',
    '.AAAAKAAAAKAAAA.',
    '.AAAAAAAAAAAAAA.',
    '.BBBBBBBBBBBBBB.',
    '..BBBBBBBBBBBB..',
    '..BB..BBBB..BB..',
    '......BBBB......',
  ],
  // A rubber duck in profile, facing left, with a beak, a wing and ripples.
  duck: [
    '................',
    '......AAAA......',
    '.....AAAAAA.....',
    '.....AAKAAA.....',
    '..BBBAAAAAA.....',
    '..BBBBAAAA......',
    '......AAAA....AA',
    '......AAAAA..AAA',
    '.....AAAAAAAAAAA',
    '....AAAAAAAAAAA.',
    '....AABBBBBAAAA.',
    '....AAABBBBAAAA.',
    '.....AAAAAAAAA..',
    '......AAAAAA....',
    '.GG..GG..GG..GG.',
    '................',
  ],
};

export interface PixelRect {
  x: number;
  y: number;
  fill: string;
}

/** One entry per filled pixel; transparent ('.') and unknown characters are skipped. */
export function bitmapToRects(bitmap: readonly string[]): PixelRect[] {
  const rects: PixelRect[] = [];
  bitmap.forEach((row, y) => {
    Array.from(row).forEach((ch, x) => {
      const fill = PALETTE[ch];
      if (fill !== undefined) rects.push({ x, y, fill });
    });
  });
  return rects;
}
