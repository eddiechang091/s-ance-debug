import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import PixelFigure from './PixelFigure';
import { GHOSTS, type GhostId } from '../lib/ghosts';
import { prefersReducedMotion } from '../lib/motion';
import {
  FIGURE_PX,
  MAX_FRAME_MS,
  STATIC_SLOTS,
  clampWander,
  createWander,
  isDegenerate,
  poseTransform,
  stepWander,
  wanderPoses,
  type Bounds,
  type Rng,
} from '../lib/wander';

interface IdleGhostsProps {
  /** True only in the pre-summon idle state. When it turns false the loop stops. */
  active: boolean;
  /** Random source for the wander. Defaults to Math.random; tests pass a seeded one. */
  rng?: Rng;
}

/** Fixed resting spot for reduced motion: pure CSS, so it follows the area's width. */
function staticStyle(id: GhostId): CSSProperties {
  const pct = STATIC_SLOTS[id] * 100;
  return { left: `${pct}%`, top: '50%', transform: `translate(-${pct}%, -50%)` };
}

/**
 * The idle area above the input where the three ghosts wander before a séance (task 5.9).
 *
 * One requestAnimationFrame loop steps all three ghosts (rules in lib/wander.ts) and writes
 * only `transform`, so the loop never triggers layout. The area has its own fixed height,
 * clips its content and takes no pointer events, so the ghosts can never cover or block
 * the textarea, the summon button or the sample buttons. Under prefers-reduced-motion the
 * ghosts stand still and no loop runs. The area stays mounted in every phase so the page
 * below it never shifts; outside idle the loop is stopped and the ghosts fade out.
 */
export default function IdleGhosts({ active, rng = Math.random }: IdleGhostsProps) {
  const reduced = prefersReducedMotion();
  const running = active && !reduced;
  const areaRef = useRef<HTMLDivElement>(null);
  const ghostRefs = useRef<Partial<Record<GhostId, HTMLDivElement | null>>>({});

  // Layout effect: the first frame is placed before the browser paints, so the ghosts
  // never flash at the area's corner.
  useLayoutEffect(() => {
    if (!running) return;
    const area = areaRef.current;
    if (!area || typeof window.requestAnimationFrame !== 'function') return;

    const measure = (): Bounds => ({
      maxX: Math.max(0, area.clientWidth - FIGURE_PX),
      maxY: Math.max(0, area.clientHeight - FIGURE_PX),
    });

    let bounds = measure();
    let world = createWander(bounds, rng);
    let last: number | null = null;
    let frame = 0;

    const paint = (): void => {
      const poses = wanderPoses(world, bounds);
      for (const ghost of GHOSTS) {
        const el = ghostRefs.current[ghost.id];
        if (el) el.style.transform = poseTransform(poses[ghost.id]);
      }
    };

    const tick = (now: number): void => {
      const dt = last === null ? 0 : Math.min(MAX_FRAME_MS, Math.max(0, now - last));
      last = now;
      world = stepWander(world, dt, bounds, rng);
      paint();
      frame = window.requestAnimationFrame(tick);
    };

    // Size is read only here, on resize, never inside the animation loop.
    const remeasure = (): void => {
      const next = measure();
      world = isDegenerate(bounds) ? createWander(next, rng) : clampWander(world, next);
      bounds = next;
      paint();
    };

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(remeasure);
      observer.observe(area);
    } else {
      window.addEventListener('resize', remeasure);
    }

    paint();
    frame = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(frame);
      if (observer) observer.disconnect();
      else window.removeEventListener('resize', remeasure);
    };
  }, [running, rng]);

  const wander = reduced ? 'static' : active ? 'running' : 'stopped';

  return (
    <div
      ref={areaRef}
      data-testid="idle-ghosts"
      data-wander={wander}
      aria-hidden="true"
      className={`idle-ghosts pointer-events-none relative z-0 h-24 w-full select-none overflow-hidden rounded-lg motion-safe:transition-opacity motion-safe:duration-700 ${
        active ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {GHOSTS.map((ghost) => (
        <div
          key={ghost.id}
          ref={(el) => {
            ghostRefs.current[ghost.id] = el;
          }}
          data-wander-ghost={ghost.id}
          className="wander-ghost absolute left-0 top-0"
          style={reduced ? staticStyle(ghost.id) : undefined}
        >
          <PixelFigure ghost={ghost.id} size={FIGURE_PX} />
        </div>
      ))}
    </div>
  );
}
