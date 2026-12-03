import { describe, expect, it } from 'vitest';
import {
  COMPILER,
  COMPILER_STEP_MS,
  DUCK,
  MAX_FRAME_MS,
  SYSADMIN,
  angleDiff,
  clampWander,
  compilerPose,
  createWander,
  duckBob,
  duckPose,
  duckRock,
  poseTransform,
  randomInspectionMs,
  stepCompiler,
  stepDuck,
  stepSysadmin,
  stepWander,
  sysadminPose,
  turnLeft,
  turnRight,
  wanderPoses,
  type Bounds,
  type CompilerState,
  type DuckState,
  type Rng,
  type SysadminState,
  type WanderWorld,
} from './wander';

/** Small seeded PRNG (mulberry32) so every run sees the same "random" walk. */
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

/** Desktop-ish area (672x96) and the 390px phone area (342x96), minus the 32px figure. */
const DESKTOP: Bounds = { maxX: 640, maxY: 64 };
const PHONE: Bounds = { maxX: 310, maxY: 64 };
const SEEDS = [1, 2, 3, 7, 42, 1234];

/** Random frame times, like a real rAF loop with jank: 1-50 ms. */
function frameTimes(rng: Rng, count: number): number[] {
  return Array.from({ length: count }, () => 1 + Math.floor(rng() * MAX_FRAME_MS));
}

function simulate<S>(
  start: S,
  step: (s: S, dt: number, b: Bounds, rng: Rng) => S,
  bounds: Bounds,
  seed: number,
  frames: number,
  fixedDt?: number,
): { states: S[]; dts: number[] } {
  const rng = seeded(seed);
  const dts = fixedDt === undefined ? frameTimes(seeded(seed + 1000), frames) : Array(frames).fill(fixedDt);
  const states: S[] = [start];
  let s = start;
  for (const dt of dts) {
    s = step(s, dt, bounds, rng);
    states.push(s);
  }
  return { states, dts };
}

function pathLength(points: { x: number; y: number }[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

const compilerXY = (s: CompilerState, b: Bounds) => compilerPose(s, b);

describe('idle wander: the Sysadmin patrol-marches', () => {
  it('turns only by a sharp 90° left or right, and only after an inspection pause', () => {
    for (const seed of SEEDS) {
      const start = createWander(DESKTOP, seeded(seed)).sysadmin;
      const { states } = simulate(start, stepSysadmin, DESKTOP, seed, 1500);
      let turns = 0;
      for (let i = 1; i < states.length; i++) {
        const prev = states[i - 1];
        const cur = states[i];
        // Straight lines: every frame moves along one axis only.
        expect(cur.x === prev.x || cur.y === prev.y).toBe(true);
        if (cur.dir !== prev.dir) {
          turns++;
          expect([turnLeft(prev.dir), turnRight(prev.dir)]).toContain(cur.dir);
          expect(prev.pauseMs).toBeGreaterThan(0);
        }
      }
      expect(turns).toBeGreaterThan(5);
    }
  });

  it('draws each inspection pause at random from 300-600 ms', () => {
    expect(randomInspectionMs(() => 0)).toBe(300);
    expect(randomInspectionMs(() => 0.5)).toBe(450);
    expect(randomInspectionMs(() => 0.9999)).toBeLessThan(600);

    // At the end of a leg the pause comes from the RNG, not a fixed timer.
    const atLegEnd: SysadminState = { x: 100, y: 32, dir: 'right', legPx: 14, pauseMs: 0, stridePx: 0 };
    const walkMs = (14 * 1000) / SYSADMIN.speedPxPerS;
    expect(stepSysadmin(atLegEnd, walkMs, DESKTOP, () => 0).pauseMs).toBeCloseTo(300);
    expect(stepSysadmin(atLegEnd, walkMs, DESKTOP, () => 0.75).pauseMs).toBeCloseTo(525);

    // Over a long patrol, pauses vary and always sit in the range.
    const { states } = simulate(createWander(DESKTOP, seeded(5)).sysadmin, stepSysadmin, DESKTOP, 5, 8000, 1);
    const pauses: number[] = [];
    let run = 0;
    for (let i = 1; i < states.length; i++) {
      if (states[i - 1].pauseMs > 0) run++;
      else if (run > 0) {
        pauses.push(run);
        run = 0;
      }
    }
    expect(pauses.length).toBeGreaterThan(2);
    for (const p of pauses) {
      expect(p).toBeGreaterThanOrEqual(299);
      expect(p).toBeLessThanOrEqual(601);
    }
    expect(new Set(pauses.map((p) => Math.round(p / 10))).size).toBeGreaterThan(1);
  });

  it('stomps down a little on each step, with no sway, bob or rotation', () => {
    const { states } = simulate(createWander(DESKTOP, seeded(9)).sysadmin, stepSysadmin, DESKTOP, 9, 2000, 4);
    let deepest = 0;
    for (const s of states) {
      const pose = sysadminPose(s, DESKTOP);
      expect(pose.x).toBe(s.x);
      expect(pose.rotateDeg).toBe(0);
      expect(pose.scaleX).toBe(1);
      const dip = pose.y - s.y;
      expect(dip).toBeGreaterThanOrEqual(0);
      expect(dip).toBeLessThanOrEqual(SYSADMIN.stompPx);
      if (s.pauseMs > 0) expect(dip).toBe(0);
      deepest = Math.max(deepest, dip);
    }
    expect(deepest).toBeGreaterThan(1);
  });
});

describe('idle wander: the Compiler moves like a machine', () => {
  it('stays on a 16px grid, turning by exactly 90°', () => {
    for (const seed of SEEDS) {
      const start = createWander(DESKTOP, seeded(seed)).compiler;
      const { states } = simulate(start, stepCompiler, DESKTOP, seed, 1500);
      let turns = 0;
      for (let i = 0; i < states.length; i++) {
        const s = states[i];
        const { x, y } = compilerXY(s, DESKTOP);
        const onX = Math.abs(x / COMPILER.cellPx - Math.round(x / COMPILER.cellPx)) < 1e-6;
        const onY = Math.abs(y / COMPILER.cellPx - Math.round(y / COMPILER.cellPx)) < 1e-6;
        // Horizontal or vertical only: one coordinate is always on the grid ...
        expect(onX || onY).toBe(true);
        // ... and both are whenever it sits on a cell.
        if (s.progress === 0) expect(onX && onY).toBe(true);
        if (i > 0 && s.dir !== states[i - 1].dir) {
          turns++;
          expect([turnLeft(states[i - 1].dir), turnRight(states[i - 1].dir)]).toContain(s.dir);
        }
      }
      expect(turns).toBeGreaterThan(5);
    }
  });

  it('moves at constant speed with linear interpolation (no easing)', () => {
    let s: CompilerState = { col: 2, row: 1, dir: 'right', progress: 0, stepsSincePause: 0, pauseMs: 0 };
    const xs = [compilerPose(s, DESKTOP).x];
    for (let i = 0; i < 6; i++) {
      s = stepCompiler(s, 50, DESKTOP, () => 0.5);
      xs.push(compilerPose(s, DESKTOP).x);
    }
    const perFrame = (COMPILER.speedPxPerS * 50) / 1000;
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeCloseTo(perFrame, 9);
    expect(compilerPose(s, DESKTOP).y).toBe(16);
    expect(compilerPose(s, DESKTOP).rotateDeg).toBe(0);
    expect(compilerPose(s, DESKTOP).scaleX).toBe(1);
  });

  it('pauses for exactly 400 ms after every 4 steps', () => {
    const start: CompilerState = { col: 5, row: 2, dir: 'right', progress: 0, stepsSincePause: 0, pauseMs: 0 };
    const paused = stepCompiler(start, COMPILER.stepsPerPause * COMPILER_STEP_MS, DESKTOP, () => 0.2);
    expect(paused.col).toBe(9);
    expect(paused.pauseMs).toBe(COMPILER.pauseMs);
    const almost = stepCompiler(paused, 399, DESKTOP, () => 0.2);
    expect(compilerPose(almost, DESKTOP)).toEqual(compilerPose(paused, DESKTOP));
    const done = stepCompiler(almost, 1, DESKTOP, () => 0.2);
    expect(done.pauseMs).toBe(0);
    expect([turnLeft('right'), turnRight('right')]).toContain(done.dir);
    expect(compilerPose(stepCompiler(done, 10, DESKTOP, () => 0.2), DESKTOP)).not.toEqual(
      compilerPose(done, DESKTOP),
    );

    // Over a long run: every pause comes after exactly 4 steps and lasts 400 ms (1 ms frames).
    const { states } = simulate(createWander(PHONE, seeded(11)).compiler, stepCompiler, PHONE, 11, 20000, 1);
    const stepsBetween: number[] = [];
    const pauseLengths: number[] = [];
    let steps = 0;
    let run = 0;
    for (let i = 1; i < states.length; i++) {
      const prev = states[i - 1];
      const cur = states[i];
      if (cur.col !== prev.col || cur.row !== prev.row) steps++;
      if (prev.pauseMs === 0 && cur.pauseMs > 0) {
        stepsBetween.push(steps);
        steps = 0;
      }
      if (prev.pauseMs > 0) run++;
      else if (run > 0) {
        pauseLengths.push(run);
        run = 0;
      }
    }
    expect(stepsBetween.length).toBeGreaterThan(5);
    expect(stepsBetween.slice(1).every((n) => n === COMPILER.stepsPerPause)).toBe(true);
    for (const len of pauseLengths) expect(Math.abs(len - COMPILER.pauseMs)).toBeLessThanOrEqual(1);
  });
});

describe('idle wander: the Duck waddles', () => {
  it('only ever curves: heading and turn rate change by capped amounts per frame', () => {
    for (const seed of SEEDS) {
      const start = createWander(DESKTOP, seeded(seed)).duck;
      const { states, dts } = simulate(start, stepDuck, DESKTOP, seed, 3000);
      let targetChanges = 0;
      for (let i = 1; i < states.length; i++) {
        const dtS = dts[i - 1] / 1000;
        const prev = states[i - 1];
        const cur = states[i];
        expect(Math.abs(angleDiff(cur.heading, prev.heading))).toBeLessThanOrEqual(DUCK.maxTurnRate * dtS + 1e-9);
        expect(Math.abs(cur.turnRate - prev.turnRate)).toBeLessThanOrEqual(DUCK.turnAccel * dtS + 1e-9);
        if (cur.targetTurnRate !== prev.targetTurnRate) targetChanges++;
      }
      // Frequent heading changes: roughly every 0.45-1 s of walking.
      const seconds = dts.reduce((a, b) => a + b, 0) / 1000;
      expect(targetChanges).toBeGreaterThan(seconds / 3);
    }
  });

  it('bobs its head on a sine of the step phase and rocks side to side', () => {
    const walking: DuckState = {
      x: 300, y: 32, heading: Math.PI, turnRate: 0, targetTurnRate: 0, nextChangeMs: 500,
      stridePx: DUCK.stepPx / 2, mode: 'walk', modeMs: 0, facing: 1,
    };
    const mid = duckPose(walking, DESKTOP);
    expect(mid.y).toBeCloseTo(32 - DUCK.bobPx);
    expect(mid.rotateDeg).toBeCloseTo(DUCK.rockDeg);
    const nextStep = duckPose({ ...walking, stridePx: DUCK.stepPx * 1.5 }, DESKTOP);
    expect(nextStep.y).toBeCloseTo(32 - DUCK.bobPx);
    expect(nextStep.rotateDeg).toBeCloseTo(-DUCK.rockDeg);
    const footDown = duckPose({ ...walking, stridePx: DUCK.stepPx }, DESKTOP);
    expect(footDown.y).toBeCloseTo(32);
    expect(duckBob(0.25)).toBeCloseTo(-DUCK.bobPx * Math.sin(Math.PI / 4));
    expect(duckRock(0.25)).toBeCloseTo(DUCK.rockDeg * Math.sin(Math.PI / 4));
  });

  it('sometimes stops to peck or look around, standing still while it does', () => {
    const modes = new Set<string>();
    let pecked = false;
    let looked = false;
    for (const seed of SEEDS) {
      const { states } = simulate(createWander(DESKTOP, seeded(seed)).duck, stepDuck, DESKTOP, seed, 4000, 16);
      for (let i = 1; i < states.length; i++) {
        const prev = states[i - 1];
        const cur = states[i];
        modes.add(cur.mode);
        if (prev.mode !== 'walk') {
          expect(cur.x).toBe(prev.x);
          expect(cur.y).toBe(prev.y);
          expect(cur.heading).toBe(prev.heading);
        }
        const pose = duckPose(cur, DESKTOP);
        if (cur.mode === 'peck' && pose.rotateDeg < -5) pecked = true;
        if (cur.mode === 'look' && pose.scaleX === -cur.facing) looked = true;
      }
    }
    expect(modes).toEqual(new Set(['walk', 'peck', 'look']));
    expect(pecked).toBe(true);
    expect(looked).toBe(true);
  });
});

describe('idle wander: the three together', () => {
  it('Sysadmin is fastest, Duck slowest', () => {
    expect(SYSADMIN.speedPxPerS).toBeGreaterThan(COMPILER.speedPxPerS);
    expect(COMPILER.speedPxPerS).toBeGreaterThan(DUCK.speedPxPerS);

    let world: WanderWorld = createWander(DESKTOP, seeded(3));
    const rng = seeded(4);
    const paths: Record<'sysadmin' | 'compiler' | 'duck', { x: number; y: number }[]> = {
      sysadmin: [], compiler: [], duck: [],
    };
    for (let i = 0; i < 1500; i++) {
      world = stepWander(world, 16, DESKTOP, rng);
      paths.sysadmin.push({ x: world.sysadmin.x, y: world.sysadmin.y });
      paths.compiler.push(compilerPose(world.compiler, DESKTOP));
      paths.duck.push({ x: world.duck.x, y: world.duck.y });
    }
    expect(pathLength(paths.sysadmin)).toBeGreaterThan(pathLength(paths.compiler));
    expect(pathLength(paths.compiler)).toBeGreaterThan(pathLength(paths.duck));
  });

  it('keeps every ghost inside the wander bounds, even with janky frames and resizes', () => {
    const boundsList: Bounds[] = [DESKTOP, PHONE, { maxX: 311.5, maxY: 63.2 }, { maxX: 40, maxY: 20 }];
    const outside: string[] = [];
    const check = (world: WanderWorld, bounds: Bounds, where: string): void => {
      for (const [id, pose] of Object.entries(wanderPoses(world, bounds))) {
        if (pose.x < 0 || pose.x > bounds.maxX || pose.y < 0 || pose.y > bounds.maxY) {
          outside.push(`${where} ${id} at (${pose.x}, ${pose.y})`);
        }
      }
    };
    for (const bounds of boundsList) {
      for (const seed of SEEDS) {
        const rng = seeded(seed);
        const jank = seeded(seed + 99);
        let world = createWander(bounds, rng);
        for (let i = 0; i < 3000; i++) {
          const r = jank();
          const dt = r < 0.02 ? 0 : r > 0.98 ? 5000 : 1 + r * 49;
          world = stepWander(world, dt, bounds, rng);
          check(world, bounds, `${bounds.maxX}x${bounds.maxY} seed ${seed} frame ${i}`);
        }
        // Shrink the area (e.g. desktop -> phone): everyone is pulled back in and stays in.
        const smaller: Bounds = { maxX: bounds.maxX / 2, maxY: bounds.maxY / 2 };
        world = clampWander(world, smaller);
        for (let i = 0; i < 500; i++) {
          world = stepWander(world, 16, smaller, rng);
          check(world, smaller, `shrunk ${smaller.maxX}x${smaller.maxY} seed ${seed} frame ${i}`);
        }
      }
    }
    expect(outside).toEqual([]);
  });

  it('does not move anyone before the area has a size', () => {
    const world = createWander({ maxX: 0, maxY: 0 }, seeded(1));
    expect(stepWander(world, 16, { maxX: 0, maxY: 0 }, seeded(2))).toBe(world);
  });

  it('describes each pose as a transform only', () => {
    expect(poseTransform({ x: 12.345, y: 6, rotateDeg: -7.5, scaleX: -1 })).toBe(
      'translate3d(12.35px, 6px, 0) scaleX(-1) rotate(-7.5deg)',
    );
  });
});
