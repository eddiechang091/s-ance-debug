import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import PixelFigure from './PixelFigure';
import { FIGURES, GRID_SIZE, PALETTE, bitmapToRects } from '../lib/figures';
import { GHOSTS, type GhostId } from '../lib/ghosts';

const IDS: GhostId[] = GHOSTS.map((g) => g.id);

function renderFigure(ghost: GhostId, size?: number): SVGSVGElement {
  const { container } = render(<PixelFigure ghost={ghost} size={size} />);
  return container.querySelector('svg') as SVGSVGElement;
}

describe('pixel figure bitmaps', () => {
  it('defines one 16x16 bitmap per ghost', () => {
    expect(Object.keys(FIGURES).sort()).toEqual([...IDS].sort());
    for (const id of IDS) {
      expect(FIGURES[id]).toHaveLength(GRID_SIZE);
      for (const row of FIGURES[id]) expect(row).toHaveLength(GRID_SIZE);
    }
  });

  it('only uses transparent or palette characters', () => {
    for (const id of IDS) {
      for (const row of FIGURES[id]) {
        for (const ch of row) expect(ch === '.' || ch in PALETTE).toBe(true);
      }
    }
  });

  it('keeps the palette in step with the candlelit theme in index.css', () => {
    const css = readFileSync('src/index.css', 'utf8').toLowerCase();
    for (const hex of Object.values(PALETTE)) expect(css).toContain(hex.toLowerCase());
  });

  it('makes every ghost a different bitmap, with a real silhouette', () => {
    const joined = IDS.map((id) => FIGURES[id].join('/'));
    expect(new Set(joined).size).toBe(IDS.length);
    for (const id of IDS) {
      const filled = bitmapToRects(FIGURES[id]).length;
      expect(filled).toBeGreaterThan(40);
      expect(filled).toBeLessThan(GRID_SIZE * GRID_SIZE);
    }
  });
});

describe('PixelFigure', () => {
  it.each(IDS)('renders the %s figure as crisp inline SVG, one rect per filled pixel', (id) => {
    const svg = renderFigure(id);
    const rects = svg.querySelectorAll('rect');

    expect(svg.getAttribute('shape-rendering')).toBe('crispEdges');
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.getAttribute('data-figure')).toBe(id);
    expect(rects).toHaveLength(bitmapToRects(FIGURES[id]).length);
    expect(svg.querySelectorAll('image, use')).toHaveLength(0);
    for (const rect of rects) {
      expect(rect.getAttribute('width')).toBe('1');
      expect(rect.getAttribute('height')).toBe('1');
      expect(Object.values(PALETTE)).toContain(rect.getAttribute('fill'));
    }
  });

  it('places each rect where its bitmap character is', () => {
    const svg = renderFigure('duck');
    const rects = Array.from(svg.querySelectorAll('rect'));
    const at = (x: number, y: number) =>
      rects.find((r) => r.getAttribute('x') === String(x) && r.getAttribute('y') === String(y));

    // Row 3 of the duck is '.....AAKAAA.....': the eye is the dark pixel at x=7.
    expect(at(7, 3)?.getAttribute('fill')).toBe(PALETTE.K);
    expect(at(5, 3)?.getAttribute('fill')).toBe(PALETTE.A);
    expect(at(0, 3)).toBeUndefined();
  });

  it('draws visibly different pixels for each ghost', () => {
    const signatures = IDS.map((id) =>
      Array.from(renderFigure(id).querySelectorAll('rect'))
        .map((r) => `${r.getAttribute('x')},${r.getAttribute('y')}:${r.getAttribute('fill')}`)
        .join(';'),
    );
    expect(new Set(signatures).size).toBe(IDS.length);
  });

  it('has a fixed size and is hidden from assistive tech (the ghost is named in text)', () => {
    const svg = renderFigure('compiler', 40);
    expect(svg.getAttribute('width')).toBe('40');
    expect(svg.getAttribute('height')).toBe('40');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  });
});
