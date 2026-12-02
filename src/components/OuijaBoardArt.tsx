/**
 * Decorative ouija board art (task 5.7): inline SVG only, drawn with the candlelit palette
 * through `currentColor` and Tailwind text colours. No image files, no new fonts.
 *
 * The header holds YES / NO in the top corners, a sun and a moon, and the A-Z arc.
 * The footer holds 0-9 and GOOD BYE. Both scale with the board width (viewBox), so on a
 * 390px screen the letters simply get smaller instead of overflowing. Everything is
 * aria-hidden: the board is atmosphere, the error lines and caption carry the meaning.
 */

export const ALPHABET: readonly string[] = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
export const NUMBERS: readonly string[] = Array.from('0123456789');

export const HEADER_VIEWBOX = { width: 600, height: 220 } as const;
export const FOOTER_VIEWBOX = { width: 600, height: 90 } as const;

/** Arc geometry: letters sit on a circle centred below the header, spanning SPAN_DEG degrees. */
const ARC = { cx: 300, cy: 275, radius: 250, spanDeg: 140 } as const;

export interface ArcLetter {
  char: string;
  x: number;
  y: number;
  /** Degrees; each letter is turned to follow the tangent of the arc. */
  rotate: number;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Positions of A-Z along the arc, left to right. */
export function arcLetters(): ArcLetter[] {
  const last = ALPHABET.length - 1;
  return ALPHABET.map((char, i) => {
    const deg = -ARC.spanDeg / 2 + (ARC.spanDeg * i) / last;
    const rad = (deg * Math.PI) / 180;
    return {
      char,
      x: round1(ARC.cx + ARC.radius * Math.sin(rad)),
      y: round1(ARC.cy - ARC.radius * Math.cos(rad)),
      rotate: round1(deg),
    };
  });
}

/** X position of each numeral in the footer row, evenly spaced. */
export function numberX(index: number): number {
  return round1(90 + (index * 420) / (NUMBERS.length - 1));
}

function Sun() {
  const rays = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);
  return (
    <g data-board="sun" className="text-candle-400" transform="translate(48 92)">
      <circle r="10" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" />
      {rays.map((a) => (
        <line
          key={a}
          x1={round1(Math.cos(a) * 15)}
          y1={round1(Math.sin(a) * 15)}
          x2={round1(Math.cos(a) * 22)}
          y2={round1(Math.sin(a) * 22)}
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      ))}
    </g>
  );
}

function Moon() {
  return (
    <path
      data-board="moon"
      className="text-parchment-200"
      d="M560 80 A14 14 0 1 0 560 104 A13 13 0 0 1 560 80 Z"
      fill="currentColor"
      fillOpacity="0.85"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinejoin="round"
    />
  );
}

const SVG_COMMON = {
  'aria-hidden': true,
  focusable: false,
  className: 'block h-auto w-full select-none font-serif',
} as const;

/** YES / NO, sun and moon, and the A-Z arc. */
export function OuijaHeader() {
  return (
    <svg
      {...SVG_COMMON}
      data-ouija="header"
      viewBox={`0 0 ${HEADER_VIEWBOX.width} ${HEADER_VIEWBOX.height}`}
    >
      <text
        data-board="yes"
        x="24"
        y="40"
        fontSize="30"
        letterSpacing="3"
        fill="currentColor"
        className="text-candle-300"
      >
        YES
      </text>
      <text
        data-board="no"
        x="576"
        y="40"
        fontSize="30"
        letterSpacing="3"
        textAnchor="end"
        fill="currentColor"
        className="text-candle-300"
      >
        NO
      </text>
      <Sun />
      <Moon />
      {arcLetters().map(({ char, x, y, rotate }) => (
        <text
          key={char}
          data-board-letter={char}
          x={x}
          y={y}
          fontSize="20"
          textAnchor="middle"
          dominantBaseline="central"
          transform={`rotate(${rotate} ${x} ${y})`}
          fill="currentColor"
          className="text-parchment-200"
        >
          {char}
        </text>
      ))}
    </svg>
  );
}

/** Numbers 0-9 and GOOD BYE. */
export function OuijaFooter() {
  return (
    <svg
      {...SVG_COMMON}
      data-ouija="footer"
      viewBox={`0 0 ${FOOTER_VIEWBOX.width} ${FOOTER_VIEWBOX.height}`}
    >
      {NUMBERS.map((n, i) => (
        <text
          key={n}
          data-board-number={n}
          x={numberX(i)}
          y="26"
          fontSize="24"
          textAnchor="middle"
          dominantBaseline="central"
          fill="currentColor"
          className="text-parchment-200"
        >
          {n}
        </text>
      ))}
      <text
        data-board="goodbye"
        x="300"
        y="72"
        fontSize="22"
        letterSpacing="7"
        textAnchor="middle"
        dominantBaseline="central"
        fill="currentColor"
        className="text-candle-300"
      >
        GOOD BYE
      </text>
    </svg>
  );
}
