import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import PixelFigure from './PixelFigure';
import { GHOSTS, type GhostId } from '../lib/ghosts';
import { prefersReducedMotion } from '../lib/motion';
import {
  EDGE_INSET_PX,
  FIGURE_PX,
  MAX_FRAME_MS,
  MAX_PARTICLES,
  STATIC_SLOTS,
  clampPhysics,
  createPhysics,
  isDegenerate,
  particleTransform,
  particleView,
  physicsMarks,
  physicsPoses,
  poseTransform,
  reactionLabel,
  stepPhysics,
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

const MARKS = [
  { ghost: 'sysadmin', glyph: '!' },
  { ghost: 'duck', glyph: '?' },
] as const;

const FLOOR_STYLE: CSSProperties = {
  left: EDGE_INSET_PX,
  top: EDGE_INSET_PX,
  right: EDGE_INSET_PX,
  bottom: EDGE_INSET_PX,
};

const PARTICLE_SLOTS = Array.from({ length: MAX_PARTICLES }, (_, i) => i);

/**
 * The idle area above the input where the three ghosts wander before a séance (tasks 5.9
 * and 5.11).
 *
 * One requestAnimationFrame loop steps all three ghosts, their collisions, reactions and
 * particles (rules in lib/wander.ts). Moving and fading write only `transform` and
 * `opacity`, so the loop never triggers layout. The ghosts roam a floor inset from the
 * strip's edges, so a dipping or tilting sprite is never clipped by the divider line.
 * The area has its own fixed height, clips its content and takes no pointer events, so
 * nothing in it can cover or block the textarea, the summon button or the sample buttons.
 * Under prefers-reduced-motion the ghosts stand still, and no loop, particles or reactions
 * run. The area stays mounted in every phase so the page below it never shifts; outside
 * idle the loop is stopped and the ghosts fade out.
 */
export default function IdleGhosts({ active, rng = Math.random }: IdleGhostsProps) {
  const reduced = prefersReducedMotion();
  const running = active && !reduced;
  const areaRef = useRef<HTMLDivElement>(null);
  const ghostRefs = useRef<Partial<Record<GhostId, HTMLDivElement | null>>>({});
  const markRefs = useRef<Partial<Record<GhostId, HTMLSpanElement | null>>>({});
  const particleRefs = useRef<(HTMLSpanElement | null)[]>([]);

  // Layout effect: the first frame is placed before the browser paints, so the ghosts
  // never flash at the area's corner.
  useLayoutEffect(() => {
    if (!running) return;
    const area = areaRef.current;
    if (!area || typeof window.requestAnimationFrame !== 'function') return;

    const measure = (): Bounds => ({
      maxX: Math.max(0, area.clientWidth - 2 * EDGE_INSET_PX - FIGURE_PX),
      maxY: Math.max(0, area.clientHeight - 2 * EDGE_INSET_PX - FIGURE_PX),
    });

    let bounds = measure();
    let world = createPhysics(bounds, rng);
    let last: number | null = null;
    let frame = 0;
    let shownCount = -1;
    // Which pool slot shows which particle. A slot's colour and shape are set once, when
    // a particle takes it; after that only transform and opacity change.
    const slotOf = new Map<number, number>();

    const paintParticles = (): void => {
      const alive = new Set<number>();
      for (const p of world.particles) alive.add(p.id);
      for (const [id, slot] of slotOf) {
        if (alive.has(id)) continue;
        slotOf.delete(id);
        const el = particleRefs.current[slot];
        if (el) {
          el.style.opacity = '0';
          delete el.dataset.particle;
        }
      }
      const used = new Set(slotOf.values());
      for (const p of world.particles) {
        let slot = slotOf.get(p.id);
        if (slot === undefined) {
          slot = PARTICLE_SLOTS.find((s) => !used.has(s));
          if (slot === undefined) continue;
          slotOf.set(p.id, slot);
          used.add(slot);
          const fresh = particleRefs.current[slot];
          if (fresh) {
            fresh.dataset.particle = p.kind;
            fresh.style.background = p.color;
            fresh.style.borderRadius = p.kind === 'dust' || p.kind === 'feather' ? '50%' : '0';
          }
        }
        const el = particleRefs.current[slot];
        if (!el) continue;
        const view = particleView(p);
        el.style.transform = particleTransform(view);
        el.style.opacity = view.opacity.toFixed(3);
      }
      if (world.particles.length !== shownCount) {
        shownCount = world.particles.length;
        area.dataset.particles = String(shownCount);
      }
    };

    const paint = (): void => {
      const poses = physicsPoses(world, bounds);
      for (const ghost of GHOSTS) {
        const el = ghostRefs.current[ghost.id];
        if (!el) continue;
        el.style.transform = poseTransform(poses[ghost.id]);
        const label = reactionLabel(world, ghost.id);
        if ((el.dataset.reaction ?? '') !== label) el.dataset.reaction = label;
      }
      const marks = physicsMarks(world, poses);
      for (const { ghost } of MARKS) {
        const el = markRefs.current[ghost];
        if (!el) continue;
        const mark = marks.find((m) => m.ghost === ghost);
        if (mark) {
          el.style.transform = `translate3d(${mark.x.toFixed(2)}px, ${mark.y.toFixed(2)}px, 0)`;
          el.style.opacity = mark.opacity.toFixed(3);
        } else if (el.style.opacity !== '0') {
          el.style.opacity = '0';
        }
      }
      paintParticles();
    };

    const tick = (now: number): void => {
      const dt = last === null ? 0 : Math.min(MAX_FRAME_MS, Math.max(0, now - last));
      last = now;
      world = stepPhysics(world, dt, bounds, rng);
      paint();
      frame = window.requestAnimationFrame(tick);
    };

    // Size is read only here, on resize, never inside the animation loop.
    const remeasure = (): void => {
      const next = measure();
      world = isDegenerate(bounds) ? createPhysics(next, rng) : clampPhysics(world, next);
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
      {/* The floor the ghosts roam: inset from the edges so no sprite is ever clipped. */}
      <div data-wander-floor="" className="absolute" style={FLOOR_STYLE}>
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
        {!reduced && (
          <>
            {PARTICLE_SLOTS.map((slot) => (
              <span
                key={slot}
                ref={(el) => {
                  particleRefs.current[slot] = el;
                }}
                className="idle-particle absolute left-0 top-0 block h-1 w-1"
                style={{ opacity: 0 }}
              />
            ))}
            {MARKS.map(({ ghost, glyph }) => (
              <span
                key={ghost}
                ref={(el) => {
                  markRefs.current[ghost] = el;
                }}
                data-mark={ghost}
                className={`idle-mark idle-mark-${ghost} absolute left-0 top-0 block h-3 w-2 text-center font-bold leading-3`}
                style={{ opacity: 0 }}
              >
                {glyph}
              </span>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
