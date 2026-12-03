import type { GhostId } from './ghosts';

/**
 * Idle ghost wander (task 5.9): pure motion rules for the three ghosts that roam the
 * idle area above the input before a séance starts.
 *
 * Every function here is pure: state in, state out, with the random source and the
 * frame time passed in. The component (IdleGhosts) owns the single requestAnimationFrame
 * loop and only writes `transform` to the DOM.
 *
 * Coordinates are the top-left corner of a ghost in CSS pixels, inside
 * `0 <= x <= maxX`, `0 <= y <= maxY` (the area size minus the figure size).
 *
 * How each ghost reads by movement alone:
 * - Sysadmin: fastest. Straight patrol legs, sharp 90° left/right turns only, a random
 *   300-600 ms inspection pause before every turn, a quick downward stomp dip per step.
 *   No sideways sway, no head bob, no rotation.
 * - Compiler: a machine. Cell-to-cell moves on a 16px grid, horizontal or vertical only,
 *   constant speed, linear interpolation, exact 90° turns, and a pause of exactly
 *   400 ms after every 4 steps. No drift, wobble, bob or sway.
 * - Duck: slowest. Heading curves smoothly (turn rate and turn acceleration are capped),
 *   changes often, a sine head bob and side-to-side rock tied to the step phase, and
 *   occasional pauses to peck or look around.
 */

/** Returns a number in [0, 1), like Math.random. Injected so tests can seed it. */
export type Rng = () => number;

/** Rendered size of each ghost figure in CSS pixels. */
export const FIGURE_PX = 32;

/** Longest frame the loop will simulate, so a backgrounded tab does not teleport ghosts. */
export const MAX_FRAME_MS = 50;

/** Largest top-left coordinate a ghost may take. */
export interface Bounds {
  maxX: number;
  maxY: number;
}

/** What gets drawn for a ghost this frame: position plus purely visual offsets. */
export interface Pose {
  x: number;
  y: number;
  rotateDeg: number;
  /** 1 = the figure as drawn, -1 = mirrored horizontally. */
  scaleX: number;
}

export type Dir = 'up' | 'right' | 'down' | 'left';

const CLOCKWISE: readonly Dir[] = ['up', 'right', 'down', 'left'];

export const DIR_VECTOR: Readonly<Record<Dir, { dx: number; dy: number }>> = {
  up: { dx: 0, dy: -1 },
  right: { dx: 1, dy: 0 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
};

export function turnRight(dir: Dir): Dir {
  return CLOCKWISE[(CLOCKWISE.indexOf(dir) + 1) % 4];
}

export function turnLeft(dir: Dir): Dir {
  return CLOCKWISE[(CLOCKWISE.indexOf(dir) + 3) % 4];
}

function reverse(dir: Dir): Dir {
  return CLOCKWISE[(CLOCKWISE.indexOf(dir) + 2) % 4];
}

const EPS = 1e-6;

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** True when there is no room to move (area not laid out yet, or smaller than a figure). */
export function isDegenerate(bounds: Bounds): boolean {
  return !(bounds.maxX > 0 && bounds.maxY > 0);
}

function between(rng: Rng, lo: number, hi: number): number {
  return lo + rng() * (hi - lo);
}

/** Pixels a ghost at (x, y) can still travel in `dir` before it reaches the edge. */
function roomAhead(x: number, y: number, dir: Dir, bounds: Bounds): number {
  switch (dir) {
    case 'right':
      return bounds.maxX - x;
    case 'left':
      return x;
    case 'down':
      return bounds.maxY - y;
    case 'up':
      return y;
  }
}

// ---------------------------------------------------------------------------
// Sysadmin: patrol march
// ---------------------------------------------------------------------------

export const SYSADMIN = {
  speedPxPerS: 84,
  stepPx: 14,
  minLegSteps: 2,
  maxLegSteps: 7,
  minPauseMs: 300,
  maxPauseMs: 600,
  /** Depth of the stomp dip, in pixels, downwards. */
  stompPx: 2,
  /** Share of each step spent in the dip; the rest of the step is flat. */
  stompFraction: 0.3,
} as const;

export interface SysadminState {
  x: number;
  y: number;
  dir: Dir;
  /** Pixels left in the current straight leg. */
  legPx: number;
  /** Inspection pause left, in ms. While > 0 the sysadmin stands still. */
  pauseMs: number;
  /** Pixels walked in this leg; drives the stomp phase. */
  stridePx: number;
}

/** A random patrol leg: a whole number of steps, so every leg ends on a step boundary. */
export function randomLegPx(rng: Rng): number {
  const span = SYSADMIN.maxLegSteps - SYSADMIN.minLegSteps + 1;
  const steps = SYSADMIN.minLegSteps + Math.min(span - 1, Math.floor(rng() * span));
  return steps * SYSADMIN.stepPx;
}

/** A fresh random inspection pause in [300, 600) ms. Never a fixed timer. */
export function randomInspectionMs(rng: Rng): number {
  return between(rng, SYSADMIN.minPauseMs, SYSADMIN.maxPauseMs);
}

/** A sharp 90° turn, left or right at random, preferring the side that has room. */
function sysadminTurn(x: number, y: number, dir: Dir, bounds: Bounds, rng: Rng): Dir {
  const [first, second] =
    rng() < 0.5 ? [turnLeft(dir), turnRight(dir)] : [turnRight(dir), turnLeft(dir)];
  if (roomAhead(x, y, first, bounds) > EPS) return first;
  if (roomAhead(x, y, second, bounds) > EPS) return second;
  // Only reachable in a zero-height or zero-width area, which stepWander never steps.
  return reverse(dir);
}

export function stepSysadmin(
  state: SysadminState,
  dtMs: number,
  bounds: Bounds,
  rng: Rng,
): SysadminState {
  if (isDegenerate(bounds)) return state;
  let { x, y, dir, legPx, pauseMs, stridePx } = state;
  let t = dtMs;
  for (let i = 0; i < 16 && t > EPS; i++) {
    if (pauseMs > 0) {
      const used = Math.min(t, pauseMs);
      pauseMs -= used;
      t -= used;
      if (pauseMs <= EPS) {
        pauseMs = 0;
        dir = sysadminTurn(x, y, dir, bounds, rng);
        legPx = randomLegPx(rng);
        stridePx = 0;
      }
      continue;
    }
    const room = roomAhead(x, y, dir, bounds);
    const move = Math.max(0, Math.min((SYSADMIN.speedPxPerS * t) / 1000, legPx, room));
    const { dx, dy } = DIR_VECTOR[dir];
    x = clamp(x + dx * move, 0, bounds.maxX);
    y = clamp(y + dy * move, 0, bounds.maxY);
    legPx -= move;
    stridePx += move;
    t -= (move * 1000) / SYSADMIN.speedPxPerS;
    if (legPx <= EPS || room - move <= EPS) {
      // End of the leg, or a wall: stop and inspect, then turn.
      legPx = 0;
      pauseMs = randomInspectionMs(rng);
    }
  }
  return { x, y, dir, legPx, pauseMs, stridePx };
}

/** Downward stomp offset for a step phase in [0, 1): a quick dip, then flat. */
export function stompDip(phase: number): number {
  const f = SYSADMIN.stompFraction;
  return phase >= 0 && phase < f ? SYSADMIN.stompPx * Math.sin((Math.PI * phase) / f) : 0;
}

export function sysadminPose(state: SysadminState, bounds: Bounds): Pose {
  const phase = (state.stridePx % SYSADMIN.stepPx) / SYSADMIN.stepPx;
  const dip = state.pauseMs > 0 ? 0 : stompDip(phase);
  return {
    x: clamp(state.x, 0, Math.max(0, bounds.maxX)),
    y: clamp(state.y + dip, 0, Math.max(0, bounds.maxY)),
    rotateDeg: 0,
    scaleX: 1,
  };
}

// ---------------------------------------------------------------------------
// Compiler: grid machine
// ---------------------------------------------------------------------------

export const COMPILER = {
  cellPx: 16,
  speedPxPerS: 48,
  stepsPerPause: 4,
  pauseMs: 400,
} as const;

/** Time to cross one cell. Constant: every step is the same length at the same speed. */
export const COMPILER_STEP_MS = (COMPILER.cellPx * 1000) / COMPILER.speedPxPerS;

export interface CompilerState {
  /** Grid cell the compiler is leaving (or sitting on when progress is 0). */
  col: number;
  row: number;
  dir: Dir;
  /** Fraction of the way to the next cell, in [0, 1). */
  progress: number;
  stepsSincePause: number;
  pauseMs: number;
}

interface Grid {
  maxCol: number;
  maxRow: number;
}

function gridOf(bounds: Bounds): Grid {
  return {
    maxCol: Math.floor(Math.max(0, bounds.maxX) / COMPILER.cellPx),
    maxRow: Math.floor(Math.max(0, bounds.maxY) / COMPILER.cellPx),
  };
}

function canStep(col: number, row: number, dir: Dir, grid: Grid): boolean {
  const { dx, dy } = DIR_VECTOR[dir];
  const c = col + dx;
  const r = row + dy;
  return c >= 0 && c <= grid.maxCol && r >= 0 && r <= grid.maxRow;
}

/** An exact 90° turn, left or right at random, to a side that has a free cell. */
function compilerTurn(col: number, row: number, dir: Dir, grid: Grid, rng: Rng): Dir {
  const [first, second] =
    rng() < 0.5 ? [turnLeft(dir), turnRight(dir)] : [turnRight(dir), turnLeft(dir)];
  if (canStep(col, row, first, grid)) return first;
  if (canStep(col, row, second, grid)) return second;
  return reverse(dir);
}

export function stepCompiler(
  state: CompilerState,
  dtMs: number,
  bounds: Bounds,
  rng: Rng,
): CompilerState {
  const grid = gridOf(bounds);
  if (grid.maxCol < 1 || grid.maxRow < 1) return state;
  let { col, row, dir, progress, stepsSincePause, pauseMs } = state;
  let t = dtMs;
  for (let i = 0; i < 32 && t > EPS; i++) {
    if (pauseMs > 0) {
      const used = Math.min(t, pauseMs);
      pauseMs -= used;
      t -= used;
      if (pauseMs <= EPS) {
        pauseMs = 0;
        dir = compilerTurn(col, row, dir, grid, rng);
      }
      continue;
    }
    if (progress <= EPS && !canStep(col, row, dir, grid)) {
      // At a wall on a cell boundary: exact 90° turn, no pause (pauses stay every N steps).
      dir = compilerTurn(col, row, dir, grid, rng);
      if (!canStep(col, row, dir, grid)) break;
    }
    const remainingMs = (1 - progress) * COMPILER_STEP_MS;
    if (t < remainingMs) {
      progress += t / COMPILER_STEP_MS;
      t = 0;
    } else {
      t -= remainingMs;
      const { dx, dy } = DIR_VECTOR[dir];
      col += dx;
      row += dy;
      progress = 0;
      stepsSincePause += 1;
      if (stepsSincePause >= COMPILER.stepsPerPause) {
        stepsSincePause = 0;
        pauseMs = COMPILER.pauseMs;
      }
    }
  }
  return { col, row, dir, progress, stepsSincePause, pauseMs };
}

export function compilerPose(state: CompilerState, bounds: Bounds): Pose {
  const { dx, dy } = DIR_VECTOR[state.dir];
  const cell = COMPILER.cellPx;
  return {
    // Linear interpolation between two grid cells: no easing.
    x: clamp((state.col + dx * state.progress) * cell, 0, Math.max(0, bounds.maxX)),
    y: clamp((state.row + dy * state.progress) * cell, 0, Math.max(0, bounds.maxY)),
    rotateDeg: 0,
    scaleX: 1,
  };
}

// ---------------------------------------------------------------------------
// Duck: waddle
// ---------------------------------------------------------------------------

export const DUCK = {
  speedPxPerS: 20,
  stepPx: 10,
  /** Cap on how fast the heading can change, rad/s. Keeps every turn a curve. */
  maxTurnRate: 1.5,
  /** Cap on how fast the turn rate itself can change, rad/s². */
  turnAccel: 3,
  minHeadingMs: 450,
  maxHeadingMs: 1000,
  /** Look this far ahead (seconds of travel) to start curving away from an edge. */
  lookAheadS: 1.2,
  /** Chance, at each heading change, to stop and peck or look around instead. */
  pauseChance: 0.2,
  peckMs: 600,
  lookMs: 1200,
  bobPx: 3,
  rockDeg: 7,
  peckDeg: 22,
  peckDipPx: 3,
} as const;

export type DuckMode = 'walk' | 'peck' | 'look';

export interface DuckState {
  x: number;
  y: number;
  /** Radians; 0 = right, π/2 = down (screen coordinates). */
  heading: number;
  turnRate: number;
  targetTurnRate: number;
  nextChangeMs: number;
  stridePx: number;
  mode: DuckMode;
  modeMs: number;
  /** The figure faces left as drawn: 1 = facing left, -1 = mirrored to face right. */
  facing: 1 | -1;
}

/** Signed smallest angle from `from` to `to`, in (-π, π]. */
export function angleDiff(to: number, from: number): number {
  let d = (to - from) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

function facingFor(heading: number, previous: 1 | -1): 1 | -1 {
  const c = Math.cos(heading);
  if (c > 0.2) return -1;
  if (c < -0.2) return 1;
  return previous;
}

export function stepDuck(state: DuckState, dtMs: number, bounds: Bounds, rng: Rng): DuckState {
  if (isDegenerate(bounds) || dtMs <= 0) return state;
  if (state.mode !== 'walk') {
    const modeMs = state.modeMs - dtMs;
    return modeMs > 0 ? { ...state, modeMs } : { ...state, mode: 'walk', modeMs: 0 };
  }

  let { targetTurnRate, nextChangeMs } = state;
  nextChangeMs -= dtMs;
  if (nextChangeMs <= 0) {
    nextChangeMs = between(rng, DUCK.minHeadingMs, DUCK.maxHeadingMs);
    if (rng() < DUCK.pauseChance) {
      const mode: DuckMode = rng() < 0.5 ? 'peck' : 'look';
      return {
        ...state,
        nextChangeMs,
        mode,
        modeMs: mode === 'peck' ? DUCK.peckMs : DUCK.lookMs,
      };
    }
    targetTurnRate = (rng() * 2 - 1) * DUCK.maxTurnRate;
  }

  const dtS = dtMs / 1000;
  const reach = DUCK.speedPxPerS * DUCK.lookAheadS;
  const aheadX = state.x + Math.cos(state.heading) * reach;
  const aheadY = state.y + Math.sin(state.heading) * reach;
  let steer = targetTurnRate;
  if (aheadX < 0 || aheadX > bounds.maxX || aheadY < 0 || aheadY > bounds.maxY) {
    // Heading for an edge: curve back towards the middle at the full (capped) rate.
    const toCentre = Math.atan2(bounds.maxY / 2 - state.y, bounds.maxX / 2 - state.x);
    steer = (angleDiff(toCentre, state.heading) >= 0 ? 1 : -1) * DUCK.maxTurnRate;
  }

  const maxDelta = DUCK.turnAccel * dtS;
  const turnRate = clamp(
    state.turnRate + clamp(steer - state.turnRate, -maxDelta, maxDelta),
    -DUCK.maxTurnRate,
    DUCK.maxTurnRate,
  );
  const heading = angleDiff(state.heading + turnRate * dtS, 0);
  const dist = DUCK.speedPxPerS * dtS;
  return {
    x: clamp(state.x + Math.cos(heading) * dist, 0, bounds.maxX),
    y: clamp(state.y + Math.sin(heading) * dist, 0, bounds.maxY),
    heading,
    turnRate,
    targetTurnRate,
    nextChangeMs,
    stridePx: state.stridePx + dist,
    mode: 'walk',
    modeMs: 0,
    facing: facingFor(heading, state.facing),
  };
}

/** Upward head bob for a walk phase (in steps): one sine hump per step. */
export function duckBob(stepPhase: number): number {
  return -DUCK.bobPx * Math.abs(Math.sin(Math.PI * stepPhase));
}

/** Side-to-side rock for a walk phase (in steps): leans one way, then the other. */
export function duckRock(stepPhase: number): number {
  return DUCK.rockDeg * Math.sin(Math.PI * stepPhase);
}

export function duckPose(state: DuckState, bounds: Bounds): Pose {
  let offsetY = 0;
  let rotateDeg = 0;
  let scaleX: number = state.facing;
  if (state.mode === 'walk') {
    const phase = state.stridePx / DUCK.stepPx;
    offsetY = duckBob(phase);
    rotateDeg = duckRock(phase);
  } else if (state.mode === 'peck') {
    // A quick head dip in the first 40% of the pause, then still.
    const p = 1 - state.modeMs / DUCK.peckMs;
    const k = p >= 0 && p < 0.4 ? Math.sin((Math.PI * p) / 0.4) : 0;
    offsetY = DUCK.peckDipPx * k;
    rotateDeg = -DUCK.peckDeg * k;
  } else {
    // Look around: glance the other way for the middle third of the pause.
    const p = 1 - state.modeMs / DUCK.lookMs;
    if (p >= 1 / 3 && p < 2 / 3) scaleX = -state.facing;
  }
  return {
    x: clamp(state.x, 0, Math.max(0, bounds.maxX)),
    y: clamp(state.y + offsetY, 0, Math.max(0, bounds.maxY)),
    rotateDeg,
    scaleX,
  };
}

// ---------------------------------------------------------------------------
// The three together
// ---------------------------------------------------------------------------

export interface WanderWorld {
  sysadmin: SysadminState;
  compiler: CompilerState;
  duck: DuckState;
}

/**
 * Horizontal starting slot of each ghost as a fraction of the free width. Also where they
 * stand, still, under prefers-reduced-motion.
 */
export const STATIC_SLOTS: Readonly<Record<GhostId, number>> = {
  sysadmin: 0.12,
  compiler: 0.5,
  duck: 0.88,
};

export function createWander(bounds: Bounds, rng: Rng): WanderWorld {
  const maxX = Math.max(0, bounds.maxX);
  const maxY = Math.max(0, bounds.maxY);
  const grid = gridOf(bounds);
  const heading = Math.PI + (rng() - 0.5);
  return {
    sysadmin: {
      x: STATIC_SLOTS.sysadmin * maxX,
      y: Math.round(maxY / 2),
      dir: CLOCKWISE[Math.min(3, Math.floor(rng() * 4))],
      legPx: randomLegPx(rng),
      pauseMs: 0,
      stridePx: 0,
    },
    compiler: {
      col: Math.round(STATIC_SLOTS.compiler * grid.maxCol),
      row: Math.round(grid.maxRow / 2),
      dir: rng() < 0.5 ? 'left' : 'right',
      progress: 0,
      stepsSincePause: 0,
      pauseMs: 0,
    },
    duck: {
      x: STATIC_SLOTS.duck * maxX,
      y: maxY / 2,
      heading,
      turnRate: 0,
      targetTurnRate: 0,
      nextChangeMs: between(rng, DUCK.minHeadingMs, DUCK.maxHeadingMs),
      stridePx: 0,
      mode: 'walk',
      modeMs: 0,
      facing: facingFor(heading, 1),
    },
  };
}

/** Advances all three ghosts by one frame. Frames longer than MAX_FRAME_MS are capped. */
export function stepWander(
  world: WanderWorld,
  dtMs: number,
  bounds: Bounds,
  rng: Rng,
): WanderWorld {
  const dt = clamp(Number.isFinite(dtMs) ? dtMs : 0, 0, MAX_FRAME_MS);
  if (dt === 0 || isDegenerate(bounds)) return world;
  return {
    sysadmin: stepSysadmin(world.sysadmin, dt, bounds, rng),
    compiler: stepCompiler(world.compiler, dt, bounds, rng),
    duck: stepDuck(world.duck, dt, bounds, rng),
  };
}

/** Pulls every ghost back inside new bounds (after the area is resized). */
export function clampWander(world: WanderWorld, bounds: Bounds): WanderWorld {
  const maxX = Math.max(0, bounds.maxX);
  const maxY = Math.max(0, bounds.maxY);
  const grid = gridOf(bounds);
  const { compiler } = world;
  const col = clamp(compiler.col, 0, grid.maxCol);
  const row = clamp(compiler.row, 0, grid.maxRow);
  const moved = col !== compiler.col || row !== compiler.row;
  return {
    sysadmin: {
      ...world.sysadmin,
      x: clamp(world.sysadmin.x, 0, maxX),
      y: clamp(world.sysadmin.y, 0, maxY),
    },
    compiler: {
      ...compiler,
      col,
      row,
      // Snap back onto the grid if the next cell is now outside it.
      progress: moved || !canStep(col, row, compiler.dir, grid) ? 0 : compiler.progress,
    },
    duck: { ...world.duck, x: clamp(world.duck.x, 0, maxX), y: clamp(world.duck.y, 0, maxY) },
  };
}

export function wanderPoses(world: WanderWorld, bounds: Bounds): Record<GhostId, Pose> {
  return {
    sysadmin: sysadminPose(world.sysadmin, bounds),
    compiler: compilerPose(world.compiler, bounds),
    duck: duckPose(world.duck, bounds),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** The only style the loop writes: a transform, so moving never triggers layout. */
export function poseTransform(pose: Pose): string {
  return `translate3d(${round2(pose.x)}px, ${round2(pose.y)}px, 0) scaleX(${pose.scaleX}) rotate(${round2(pose.rotateDeg)}deg)`;
}
