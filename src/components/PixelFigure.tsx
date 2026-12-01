import { FIGURES, GRID_SIZE, bitmapToRects } from '../lib/figures';
import type { GhostId } from '../lib/ghosts';

interface PixelFigureProps {
  ghost: GhostId;
  /** Rendered width and height in CSS pixels. Fixed so figures never shift layout. */
  size?: number;
  className?: string;
}

/**
 * A ghost's pixel-art figure as inline SVG: one <rect> per filled pixel,
 * crisp edges, no image files. Decorative; the ghost is always named in text beside it.
 */
export default function PixelFigure({ ghost, size = 48, className = '' }: PixelFigureProps) {
  const rects = bitmapToRects(FIGURES[ghost]);
  return (
    <svg
      data-figure={ghost}
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${GRID_SIZE} ${GRID_SIZE}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={`block shrink-0 ${className}`}
    >
      {rects.map(({ x, y, fill }) => (
        <rect key={`${x},${y}`} x={x} y={y} width={1} height={1} fill={fill} />
      ))}
    </svg>
  );
}
