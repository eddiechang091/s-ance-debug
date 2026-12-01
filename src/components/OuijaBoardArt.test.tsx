import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import {
  ALPHABET,
  FOOTER_VIEWBOX,
  HEADER_VIEWBOX,
  NUMBERS,
  OuijaFooter,
  OuijaHeader,
  arcLetters,
  numberX,
} from './OuijaBoardArt';

describe('arcLetters', () => {
  it('places A-Z in order, left to right', () => {
    const letters = arcLetters();
    expect(letters.map((l) => l.char).join('')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    const xs = letters.map((l) => l.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });

  it('curves like an arc: the middle letters sit higher than the ends', () => {
    const letters = arcLetters();
    const ends = Math.min(letters[0].y, letters[25].y);
    expect(letters[12].y).toBeLessThan(ends);
    expect(letters[0].rotate).toBeLessThan(0);
    expect(letters[25].rotate).toBeGreaterThan(0);
  });

  it('keeps every letter, with room for its glyph, inside the header viewBox', () => {
    for (const { x, y } of arcLetters()) {
      expect(x).toBeGreaterThan(12);
      expect(x).toBeLessThan(HEADER_VIEWBOX.width - 12);
      expect(y).toBeGreaterThan(12);
      expect(y).toBeLessThan(HEADER_VIEWBOX.height - 12);
    }
  });

  it('spaces neighbouring letters so they cannot overlap', () => {
    const letters = arcLetters();
    for (let i = 1; i < letters.length; i++) {
      const gap = Math.hypot(letters[i].x - letters[i - 1].x, letters[i].y - letters[i - 1].y);
      expect(gap).toBeGreaterThan(20);
    }
  });
});

describe('numberX', () => {
  it('spreads 0-9 evenly inside the footer viewBox', () => {
    const xs = NUMBERS.map((_, i) => numberX(i));
    expect(xs[0]).toBeGreaterThan(0);
    expect(xs[9]).toBeLessThan(FOOTER_VIEWBOX.width);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeGreaterThan(40);
  });
});

describe('ouija board art', () => {
  it('draws the header: YES, NO, sun, moon and the whole alphabet', () => {
    const { container } = render(<OuijaHeader />);
    const svg = container.querySelector('svg[data-ouija="header"]') as SVGSVGElement;

    expect(svg.querySelector('[data-board="yes"]')?.textContent).toBe('YES');
    expect(svg.querySelector('[data-board="no"]')?.textContent).toBe('NO');
    expect(svg.querySelector('[data-board="sun"]')).not.toBeNull();
    expect(svg.querySelector('[data-board="moon"]')).not.toBeNull();
    expect(svg.querySelectorAll('[data-board="sun"] line')).toHaveLength(8);
    for (const ch of ALPHABET) {
      expect(svg.querySelector(`[data-board-letter="${ch}"]`)?.textContent).toBe(ch);
    }
    expect(svg.querySelectorAll('[data-board-letter]')).toHaveLength(26);
  });

  it('draws the footer: numbers 0-9 and GOOD BYE', () => {
    const { container } = render(<OuijaFooter />);
    const svg = container.querySelector('svg[data-ouija="footer"]') as SVGSVGElement;

    expect(svg.querySelector('[data-board="goodbye"]')?.textContent).toBe('GOOD BYE');
    expect(Array.from(svg.querySelectorAll('[data-board-number]')).map((n) => n.textContent)).toEqual([
      '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
    ]);
  });

  it('is decorative, scales with its container, and uses no external assets or fonts', () => {
    const { container } = render(
      <>
        <OuijaHeader />
        <OuijaFooter />
      </>,
    );
    const svgs = Array.from(container.querySelectorAll('svg'));
    expect(svgs).toHaveLength(2);
    for (const svg of svgs) {
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/);
      // No fixed pixel width: the viewBox scales down on a 390px screen.
      expect(svg.getAttribute('width')).toBeNull();
      expect(svg.getAttribute('class')).toContain('w-full');
      expect(svg.querySelectorAll('image, foreignObject, style, animate, animateTransform')).toHaveLength(0);
      expect(svg.outerHTML).not.toMatch(/url\(|href=|font-family/);
    }
  });
});
