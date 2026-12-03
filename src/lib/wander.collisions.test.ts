import { describe, expect, it } from 'vitest';
import {
  BURST_MAX,
  BURST_MIN,
  COLLIDE_PX,
  COLLISION_COOLDOWN_MS,
  COMPILER,
  COMPILER_REACTION,
  DUCK,
  DUCK_REACTION,
  EDGE_INSET_PX,
  FIGURE_PX,
  MAX_PARTICLES,
  SYSADMIN,
  SYSADMIN_REACTION,
  boxDistance,
  createPhysics,
  physicsMarks,
  physicsPoses,
  particleView,
  reactionStompDip,
  spriteBox,
  stepPhysics,
  stompDip,
  turnLeft,
  turnRight,
  type Bounds,
  type CollisionEvent,
  type CompilerState,
  type DuckState,
  type PhysicsWorld,
  type Rng,
  type SysadminState,
  type WanderWorld,
} from './wander';

/** mulberry32, as in wander.test.ts. */
function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Wander bounds for the real strips: 672x95 (desktop) and 342x95 (390px phone) inner size,
 * minus the 6px inset on each side and the 32px figure.
 */
const DESKTOP: Bounds = { maxX: 672 - 2 * EDGE_INSET_PX - FIGURE_PX, maxY: 95 - 2 * EDGE_INSET_PX - FIGURE_PX };
const PHONE: Bounds = { maxX: 342 - 2 * EDGE_INSET_PX - FIGURE_PX, maxY: DESKTOP.maxY };

const sys = (x: number, y: number, dir: SysadminState['dir'] = 'right'): SysadminState => ({
  x, y, dir, legPx: 400, pauseMs: 0, stridePx: 0,
});
const comp = (col: number, row: number, dir: CompilerState['dir'] = 'right'): CompilerState => ({
  col, row, dir, progress: 0, stepsSincePause: 0, pauseMs: 0,
});
const duckAt = (x: number, y: number, heading = Math.PI): DuckState => ({
  x, y, heading, turnRate: 0, targetTurnRate: 0, nextChangeMs: 5000, stridePx: 0, mode: 'walk', modeMs: 0,
  facing: Math.cos(heading) > 0 ? -1 : 1,
});

/** A world with the given ghosts; anyone not given is parked far away, out of trouble. */
function worldWith(over: Partial<WanderWorld>, bounds: Bounds = DESKTOP): PhysicsWorld {
  const base = createPhysics(bounds, seeded(1));
  return {
    ...base,
    wander: {
      sysadmin: sys(560, 10, 'left'),
      compiler: comp(20, 1, 'left'),
      duck: duckAt(40, 20, 0),
      ...over,
    },
  };
}

function run(world: PhysicsWorld, ms: number, frameMs: number, bounds: Bounds, rng: Rng) {
  const frames: PhysicsWorld[] = [];
  const events: CollisionEvent[] = [];
  let w = world;
  for (let t = 0; t < ms - 1e-9; t += frameMs) {
    w = stepPhysics(w, Math.min(frameMs, ms - t), bounds, rng);
    frames.push(w);
    events.push(...w.events);
  }
  return { world: w, frames, events };
}

const ghostEvents = (events: readonly CollisionEvent[], a: string, b: string) =>
  events.filter((e) => e.kind === 'ghost' && e.ghosts.includes(a as never) && e.ghosts.includes(b as never));
const wallEvents = (events: readonly CollisionEvent[], id: string) =>
  events.filter((e) => e.kind === 'wall' && e.ghosts[0] === id);

/** Strip size for a set of wander bounds. */
const stripOf = (b: Bounds) => ({ w: b.maxX + FIGURE_PX + 2 * EDGE_INSET_PX, h: b.maxY + FIGURE_PX + 2 * EDGE_INSET_PX });

describe('ghost collisions (task 5.11): detection', () => {
  it('fires a ghost-ghost collision when two sprites come within the contact distance, then separates them', () => {
    const start = worldWith({ sysadmin: sys(100, 20, 'right'), duck: duckAt(120, 20, Math.PI) });
    const next = stepPhysics(start, 16, DESKTOP, seeded(2));

    const hits = ghostEvents(next.events, 'sysadmin', 'duck');
    expect(hits).toHaveLength(1);
    const hit = hits[0];
    // Impact point: the midpoint of the two centres (sysadmin walked 1.34px, duck 0.32px).
    expect(hit.x).toBeCloseTo((100 + 1.344 + 16 + 120 - 0.32 + 16) / 2, 1);
    expect(hit.y).toBeCloseTo(20 + 16, 5);
    // Both react, and they are pushed apart in the same frame: no overlap left.
    expect(next.reactions.sysadmin?.phase).toBe('stomp');
    expect(next.reactions.duck?.phase).toBe('startle');
    expect(boxDistance(next.wander.sysadmin, next.wander.duck)).toBeGreaterThanOrEqual(COLLIDE_PX - 1e-9);
    // One burst of 8-12 particles at the impact point.
    expect(next.particles.length).toBeGreaterThanOrEqual(BURST_MIN);
    expect(next.particles.length).toBeLessThanOrEqual(BURST_MAX);
    for (const p of next.particles) {
      expect(p.x0).toBe(hit.x);
      expect(p.y0).toBe(hit.y);
    }
  });

  it('does not fire while the ghosts are still apart', () => {
    const start = worldWith({ sysadmin: sys(100, 20, 'right'), duck: duckAt(100 + COLLIDE_PX + 3, 20, 0) });
    const next = stepPhysics(start, 16, DESKTOP, seeded(2));
    expect(ghostEvents(next.events, 'sysadmin', 'duck')).toHaveLength(0);
    expect(next.particles).toHaveLength(0);
  });

  it('fires a boundary collision when a sprite reaches the strip edge, keeping the whole sprite inside', () => {
    const start = worldWith({ sysadmin: sys(200, DESKTOP.maxY - 10, 'down') });
    const { frames, events } = run(start, 1500, 4, DESKTOP, seeded(3));

    const hits = wallEvents(events, 'sysadmin');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    const first = hits[0];
    expect(first.kind === 'wall' && first.side).toBe('bottom');
    // Contact point: the bottom of the sprite, at the edge of the wander floor.
    expect(first.y).toBeCloseTo(DESKTOP.maxY + FIGURE_PX, 6);

    const strip = stripOf(DESKTOP);
    for (const w of frames) {
      expect(w.wander.sysadmin.y).toBeLessThanOrEqual(DESKTOP.maxY);
      for (const pose of Object.values(physicsPoses(w, DESKTOP))) {
        const box = spriteBox(pose);
        // In strip coordinates (the floor is inset): the full sprite, stomp included, is inside.
        expect(box.left + EDGE_INSET_PX).toBeGreaterThanOrEqual(-1e-9);
        expect(box.top + EDGE_INSET_PX).toBeGreaterThanOrEqual(-1e-9);
        expect(box.right + EDGE_INSET_PX).toBeLessThanOrEqual(strip.w + 1e-9);
        expect(box.bottom + EDGE_INSET_PX).toBeLessThanOrEqual(strip.h + 1e-9);
      }
    }
  });

  it('cooldown: a pair fires once, not every frame while separating, and again only after ~500 ms', () => {
    // Naturally separating: exactly one event.
    const start = worldWith({ sysadmin: sys(100, 20, 'right'), duck: duckAt(120, 20, Math.PI) });
    const natural = run(start, 480, 16, DESKTOP, seeded(4));
    expect(ghostEvents(natural.events, 'sysadmin', 'duck')).toHaveLength(1);

    // Held in contact every frame: no repeat until the cooldown has run out.
    let w = stepPhysics(start, 16, DESKTOP, seeded(5));
    expect(ghostEvents(w.events, 'sysadmin', 'duck')).toHaveLength(1);
    const rng = seeded(6);
    let firedAt = -1;
    for (let i = 1; i <= 40 && firedAt < 0; i++) {
      w = { ...w, wander: { ...w.wander, sysadmin: { ...w.wander.sysadmin, x: 100, y: 20 }, duck: { ...w.wander.duck, x: 120, y: 20 } } };
      w = stepPhysics(w, 16, DESKTOP, rng);
      if (ghostEvents(w.events, 'sysadmin', 'duck').length > 0) firedAt = i * 16;
    }
    expect(firedAt).toBeGreaterThanOrEqual(COLLISION_COOLDOWN_MS);
    expect(firedAt).toBeLessThanOrEqual(COLLISION_COOLDOWN_MS + 16);
  });

  it('over long janky runs: sprites stay inside the strip, never overlap, and collisions keep happening', () => {
    const problems: string[] = [];
    let ghostHits = 0;
    let wallHits = 0;
    for (const bounds of [DESKTOP, PHONE]) {
      const strip = stripOf(bounds);
      for (const seed of [1, 2, 3, 7, 42]) {
        const rng = seeded(seed);
        const jank = seeded(seed + 500);
        let w = createPhysics(bounds, rng);
        for (let i = 0; i < 3000; i++) {
          const r = jank();
          w = stepPhysics(w, r > 0.98 ? 5000 : 1 + r * 49, bounds, rng);
          for (const e of w.events) {
            if (e.kind === 'ghost') ghostHits++;
            else wallHits++;
          }
          const poses = physicsPoses(w, bounds);
          for (const [id, pose] of Object.entries(poses)) {
            const box = spriteBox(pose);
            if (
              box.left + EDGE_INSET_PX < -1e-9 || box.top + EDGE_INSET_PX < -1e-9 ||
              box.right + EDGE_INSET_PX > strip.w + 1e-9 || box.bottom + EDGE_INSET_PX > strip.h + 1e-9
            ) {
              problems.push(`${bounds.maxX} seed ${seed} frame ${i}: ${id} clipped`);
            }
          }
          // Positions (not the decorative bob/dip): no two sprites overlap.
          // (The compiler's pose has no decorative offsets, recoil included.)
          const pos = { sysadmin: w.wander.sysadmin, compiler: poses.compiler, duck: w.wander.duck };
          for (const [a, b] of [['sysadmin', 'compiler'], ['sysadmin', 'duck'], ['compiler', 'duck']] as const) {
            if (boxDistance(pos[a], pos[b]) < FIGURE_PX - 1e-6) {
              problems.push(`${bounds.maxX} seed ${seed} frame ${i}: ${a}/${b} overlap`);
            }
          }
          if (w.particles.length > MAX_PARTICLES) problems.push(`too many particles: ${w.particles.length}`);
        }
      }
    }
    expect(problems.slice(0, 10)).toEqual([]);
    expect(ghostHits).toBeGreaterThan(0);
    expect(wallHits).toBeGreaterThan(0);
  });
});

describe('ghost collisions (task 5.11): reactions', () => {
  it('Sysadmin: sharp stomp, "!" glare pause, sharp 90° turn, storms off at 1.2x speed', () => {
    const R = SYSADMIN_REACTION;
    // The reaction stomp is deeper and quicker than his marching stomp.
    const marchMs = (SYSADMIN.stompFraction * SYSADMIN.stepPx * 1000) / SYSADMIN.speedPxPerS;
    expect(R.stompPx).toBeGreaterThan(SYSADMIN.stompPx);
    expect(R.stompMs).toBeLessThan(marchMs);
    expect(reactionStompDip(R.stompMs / 2)).toBeCloseTo(R.stompPx);
    expect(Math.max(...Array.from({ length: 100 }, (_, i) => stompDip(i / 100)))).toBeLessThanOrEqual(SYSADMIN.stompPx);

    const start = worldWith({ sysadmin: sys(DESKTOP.maxX - 1, 20, 'right') });
    const rng = seeded(7);
    let w = stepPhysics(start, 16, DESKTOP, rng);
    expect(wallEvents(w.events, 'sysadmin')).toHaveLength(1);
    expect(w.reactions.sysadmin?.phase).toBe('stomp');
    const at = { x: w.wander.sysadmin.x, y: w.wander.sysadmin.y };

    let deepest = 0;
    const opacityAt: Record<number, number> = {};
    let elapsed = 0;
    while (w.reactions.sysadmin && w.reactions.sysadmin.phase !== 'storm') {
      const poses = physicsPoses(w, DESKTOP);
      deepest = Math.max(deepest, poses.sysadmin.y - w.wander.sysadmin.y);
      const mark = physicsMarks(w, poses).find((m) => m.ghost === 'sysadmin');
      opacityAt[Math.round(elapsed)] = mark?.opacity ?? 0;
      // Standing still through the stomp and the glare.
      expect(w.wander.sysadmin.x).toBe(at.x);
      expect(w.wander.sysadmin.y).toBe(at.y);
      expect(w.wander.sysadmin.dir).toBe('right');
      w = stepPhysics(w, 4, DESKTOP, rng);
      elapsed += 4;
    }
    expect(deepest).toBeGreaterThan(SYSADMIN.stompPx + 2);
    expect(elapsed).toBeCloseTo(R.stompMs + R.glareMs, -1);
    // "!" fades in over ~500 ms.
    expect(opacityAt[100]).toBeCloseTo(100 / R.markFadeInMs, 1);
    expect(opacityAt[300]).toBeCloseTo(300 / R.markFadeInMs, 1);

    // Sharp 90° turn, then storming off faster than his patrol.
    expect([turnLeft('right'), turnRight('right')]).toContain(w.wander.sysadmin.dir);
    const before = { x: w.wander.sysadmin.x, y: w.wander.sysadmin.y };
    w = stepPhysics(w, 50, DESKTOP, rng);
    const moved = Math.hypot(w.wander.sysadmin.x - before.x, w.wander.sysadmin.y - before.y);
    const normal = (SYSADMIN.speedPxPerS * 50) / 1000;
    expect(moved / normal).toBeCloseTo(R.stormSpeedup, 1);
    const markLater = physicsMarks(w, physicsPoses(w, DESKTOP)).find((m) => m.ghost === 'sysadmin');
    expect(markLater?.opacity ?? 0).toBeGreaterThan(0.7);
    // Dust at his feet while he storms off.
    expect(w.particles.some((p) => p.kind === 'dust' && Math.abs(p.y0 - (w.wander.sysadmin.y + FIGURE_PX)) < 3)).toBe(true);
  });

  it('Compiler: recoils exactly one 16px cell, about-faces exactly 180°, pauses exactly 400 ms, resumes on the grid', () => {
    expect(COMPILER_REACTION.recoilPx).toBe(COMPILER.cellPx);
    expect(COMPILER_REACTION.pauseMs).toBe(COMPILER.pauseMs);

    // Head-on with the duck, mid-cell.
    const start = worldWith({ compiler: comp(10, 1, 'right'), duck: duckAt(10 * 16 + 30, 16, 0) });
    const rng = seeded(8);
    const fromPose = physicsPoses(stepPhysics(worldWith({ compiler: comp(10, 1, 'right') }), 16, DESKTOP, seeded(8)), DESKTOP).compiler;
    let w = stepPhysics(start, 16, DESKTOP, rng);
    expect(ghostEvents(w.events, 'compiler', 'duck')).toHaveLength(1);
    expect(w.wander.compiler.dir).toBe('left');
    const r = w.reactions.compiler;
    expect(r?.phase).toBe('recoil');
    expect(r?.from.x).toBeCloseTo(fromPose.x, 9);
    expect(Math.abs((r?.to.x ?? 0) - (r?.from.x ?? 0))).toBeCloseTo(16, 9);
    expect(r?.to.y).toBe(r?.from.y);

    // Rigid, linear recoil: equal steps, no rotation, no off-axis motion.
    const xs: number[] = [];
    for (let i = 0; i < 5; i++) {
      w = stepPhysics(w, 20, DESKTOP, rng);
      const p = physicsPoses(w, DESKTOP).compiler;
      xs.push(p.x);
      expect(p.y).toBe(16);
      expect(p.rotateDeg).toBe(0);
    }
    for (let i = 1; i < xs.length; i++) expect(xs[i - 1] - xs[i]).toBeCloseTo(16 / 5, 9);
    expect(w.reactions.compiler?.phase).toBe('pause');

    // Exactly 400 ms still.
    const still = physicsPoses(w, DESKTOP).compiler;
    for (let t = 0; t < 399; t += 19) {
      w = stepPhysics(w, 19, DESKTOP, rng);
      expect(physicsPoses(w, DESKTOP).compiler).toEqual(still);
    }
    w = stepPhysics(w, 1, DESKTOP, rng);
    expect(w.reactions.compiler).toBeNull();
    expect(physicsPoses(w, DESKTOP).compiler).toEqual(still);
    w = stepPhysics(w, 10, DESKTOP, rng);
    const resumed = physicsPoses(w, DESKTOP).compiler;
    expect(resumed.x).toBeCloseTo(still.x - (COMPILER.speedPxPerS * 10) / 1000, 9);
    expect(resumed.y).toBe(16);
  });

  it('Compiler at a wall: one cell back, 180°, and back to whole cells', () => {
    const maxCol = Math.floor(DESKTOP.maxX / COMPILER.cellPx);
    const w = stepPhysics(worldWith({ compiler: comp(maxCol, 2, 'right') }), 16, DESKTOP, seeded(9));
    expect(wallEvents(w.events, 'compiler')).toHaveLength(1);
    expect(w.wander.compiler).toMatchObject({ col: maxCol - 1, row: 2, dir: 'left', progress: 0 });
    expect(w.reactions.compiler?.to).toEqual({ x: (maxCol - 1) * 16, y: 32 });
    // Pixel bits only, in straight lines: no gravity, no drift, no spin.
    expect(w.particles.length).toBeGreaterThanOrEqual(BURST_MIN);
    for (const p of w.particles) {
      expect(p.kind).toBe('pixel');
      expect(p.gravity).toBe(0);
      expect(p.swayPx).toBe(0);
      expect(p.spinDeg).toBe(0);
      const a = particleView({ ...p, ageMs: 100 });
      const b = particleView({ ...p, ageMs: 400 });
      // Collinear with the spawn point.
      expect((a.x - p.x0) * (b.y - p.y0) - (a.y - p.y0) * (b.x - p.x0)).toBeCloseTo(0, 6);
    }
  });

  it('Duck: big wobble and head-bob frenzy, "?" mark, dazed with feathers, then curves away', () => {
    const R = DUCK_REACTION;
    const start = worldWith({ duck: duckAt(DESKTOP.maxX, 20, 0) });
    const rng = seeded(10);
    let w = stepPhysics(start, 16, DESKTOP, rng);
    expect(wallEvents(w.events, 'duck')).toHaveLength(1);
    expect(w.reactions.duck?.phase).toBe('startle');
    expect(w.particles.some((p) => p.kind === 'feather')).toBe(true);
    expect(w.particles.some((p) => p.kind === 'dust')).toBe(true);

    let wobble = 0;
    let bobPeaks = 0;
    let prevBob = 0;
    let rising = false;
    let elapsed = 0;
    const startHeading = w.wander.duck.heading;
    while (w.reactions.duck?.phase === 'startle') {
      const pose = physicsPoses(w, DESKTOP).duck;
      wobble = Math.max(wobble, Math.abs(pose.rotateDeg));
      const bob = w.wander.duck.y - pose.y;
      if (bob < prevBob && rising) bobPeaks++;
      rising = bob > prevBob;
      prevBob = bob;
      w = stepPhysics(w, 4, DESKTOP, rng);
      elapsed += 4;
    }
    expect(wobble).toBeGreaterThan(DUCK.rockDeg * 2);
    // Normal waddle: one bob per 500 ms step. The frenzy: several in 350 ms.
    expect(bobPeaks).toBeGreaterThanOrEqual(3);
    expect(elapsed).toBeCloseTo(R.startleMs, -1);

    const mark = physicsMarks(w, physicsPoses(w, DESKTOP)).find((m) => m.ghost === 'duck');
    expect(mark?.glyph).toBe('?');
    expect(mark?.opacity).toBeCloseTo(R.startleMs / R.markFadeInMs, 1);

    // Dazed: gentle rock, feathers puffing, turning away smoothly (capped rate, no snap).
    const feathersBefore = w.particles.filter((p) => p.kind === 'feather').map((p) => p.id);
    let maxRock = 0;
    let prevHeading = w.wander.duck.heading;
    while (w.reactions.duck) {
      maxRock = Math.max(maxRock, Math.abs(physicsPoses(w, DESKTOP).duck.rotateDeg));
      w = stepPhysics(w, 10, DESKTOP, rng);
      expect(Math.abs(w.wander.duck.heading - prevHeading)).toBeLessThanOrEqual(R.dazedTurnRate * 0.01 + 1e-9);
      prevHeading = w.wander.duck.heading;
    }
    expect(maxRock).toBeLessThanOrEqual(R.dazedRockDeg + 1e-9);
    const newFeathers = w.particles.filter((p) => p.kind === 'feather' && !feathersBefore.includes(p.id));
    expect(newFeathers.length).toBeGreaterThanOrEqual(3);
    expect(Math.abs(w.wander.duck.heading - startHeading)).toBeGreaterThan(0.3);
    // Waddles off curving (non-zero turn rate), away from the right wall.
    expect(w.wander.duck.turnRate).not.toBe(0);
    const x0 = w.wander.duck.x;
    w = run(w, 1500, 16, DESKTOP, rng).world;
    expect(w.wander.duck.x).toBeLessThan(x0);
  });
});

describe('ghost collisions (task 5.11): particles', () => {
  it('sysadmin bursts are grey/tan dust with a couple of debris bits; duck bursts are dust and feathers', () => {
    const s = stepPhysics(worldWith({ sysadmin: sys(DESKTOP.maxX - 1, 20, 'right') }), 16, DESKTOP, seeded(11));
    const kinds = s.particles.map((p) => p.kind);
    expect(kinds.filter((k) => k === 'debris')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'dust').length).toBeGreaterThanOrEqual(BURST_MIN - 2);
    expect(kinds.every((k) => k === 'dust' || k === 'debris')).toBe(true);

    const d = stepPhysics(worldWith({ duck: duckAt(DESKTOP.maxX, 20, 0) }), 16, DESKTOP, seeded(12));
    expect(d.particles.every((p) => p.kind === 'dust' || p.kind === 'feather')).toBe(true);
    for (const f of d.particles.filter((p) => p.kind === 'feather')) {
      // Floats: drifts down slowly by the end of its life, swaying side to side.
      const mid = particleView({ ...f, ageMs: f.lifeMs / 2 });
      const end = particleView({ ...f, ageMs: f.lifeMs - 1 });
      expect(end.y).toBeGreaterThan(mid.y);
      expect(end.y - f.y0).toBeLessThan(25);
      expect(f.swayPx).toBeGreaterThan(0);
      expect(f.w).toBeGreaterThan(f.h);
    }
  });

  it('fade out with opacity, live 400-700 ms, are removed, and never exceed the cap', () => {
    const rng = seeded(13);
    let w = stepPhysics(worldWith({ sysadmin: sys(100, 20, 'right'), duck: duckAt(120, 20, Math.PI) }), 16, DESKTOP, rng);
    const burst = w.particles.map((p) => p.id);
    expect(burst.length).toBeGreaterThanOrEqual(BURST_MIN);
    for (const p of w.particles) {
      expect(p.lifeMs).toBeGreaterThanOrEqual(400);
      expect(p.lifeMs).toBeLessThanOrEqual(700);
      const o1 = particleView({ ...p, ageMs: p.lifeMs * 0.2 }).opacity;
      const o2 = particleView({ ...p, ageMs: p.lifeMs * 0.8 }).opacity;
      expect(o1).toBeGreaterThan(o2);
      expect(particleView({ ...p, ageMs: p.lifeMs }).opacity).toBeCloseTo(0, 9);
    }
    w = run(w, 720, 16, DESKTOP, rng).world;
    expect(w.particles.filter((p) => burst.includes(p.id))).toEqual([]);

    // Cap: a burst on top of 45 live particles drops the oldest, keeping 48 at most.
    const crowded = worldWith({ compiler: comp(Math.floor(DESKTOP.maxX / 16), 2, 'right') });
    const filler = w.particles.length > 0 ? w.particles[0] : stepPhysics(crowded, 16, DESKTOP, seeded(1)).particles[0];
    const many = Array.from({ length: 45 }, (_, i) => ({ ...filler, id: 1000 + i, ageMs: 0, lifeMs: 700 }));
    const capped = stepPhysics({ ...crowded, particles: many, nextParticleId: 2000 }, 16, DESKTOP, seeded(14));
    expect(capped.particles.length).toBe(MAX_PARTICLES);
    expect(capped.particles.some((p) => p.id >= 2000)).toBe(true);
    expect(capped.particles.some((p) => p.id === 1000)).toBe(false);
  });
});
