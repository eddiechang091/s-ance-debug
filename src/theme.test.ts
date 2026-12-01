import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Read the source file directly: Vitest blanks processed CSS imports (including `?raw`).
const css = readFileSync('src/index.css', 'utf8');

/** Task 3.5: the theme's animations must all be switchable off for reduced-motion users. */
describe('séance theme stylesheet', () => {
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));

  it('defines the candlelit palette and serif display font tokens', () => {
    expect(css).toContain('--color-crypt-950');
    expect(css).toContain('--color-candle-400');
    expect(css).toContain('--color-parchment-200');
    expect(css).toContain('--font-serif');
  });

  it('disables every theme animation under prefers-reduced-motion', () => {
    expect(reduced.startsWith('@media (prefers-reduced-motion: reduce)')).toBe(true);
    for (const selector of ['body::before', '.seance-title', '.spirit-breathe', '.planchette-glide', '.fade-rise']) {
      expect(reduced).toContain(selector);
    }
    expect(reduced).toContain('animation: none');
  });

  it('ships no external font or image downloads', () => {
    expect(css).not.toMatch(/@font-face|url\(|fonts\.googleapis/);
  });
});
