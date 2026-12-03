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
 *
 * Task 5.11 adds a collision layer on top (stepPhysics, at the end of this file): the
 * ghosts bump into each other and into the strip's edges, react in character and kick up
 * particles, all advanced by the same single loop.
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

export interface CompilerStepOptions {
  /**
   * Stop on the last cell before a wall instead of turning there, so the collision layer
   * (stepPhysics) can see the wall contact and react to it (task 5.11).
   */
  stopAtWall?: boolean;
}

export function stepCompiler(
  state: CompilerState,
  dtMs: number,
  bounds: Bounds,
  rng: Rng,
  options: CompilerStepOptions = {},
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
      if (options.stopAtWall) break;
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

// ---------------------------------------------------------------------------
// Collisions, reactions and particles (task 5.11)
// ---------------------------------------------------------------------------
//
// stepPhysics wraps the three personality steps above. Each frame it:
//   1. ages the particles and cooldowns;
//   2. moves each ghost: a ghost in the middle of a reaction follows the reaction,
//      everyone else follows their usual rule;
//   3. detects wall contacts and ghost-ghost contacts. A contact whose cooldown has run
//      out is a collision event: a particle burst at the impact point, and a reaction for
//      each ghost involved;
//   4. pushes any ghosts that are still too close apart, every frame, so two sprites
//      never sit on top of each other (the compiler is never pushed: it stays on its grid).
//
// Coordinates are wander coordinates (the top-left of a ghost inside 0..maxX, 0..maxY).
// The component offsets the whole layer by EDGE_INSET_PX from the strip's edges, so the
// visual extras (stomp dip, rock, wobble) always have room and never get clipped.

/**
 * Gap between the strip's edges and the wander bounds. The largest visual extra (the
 * duck's 22° peck tilt, the sysadmin's 5px reaction stomp) needs under 6px, so with this
 * inset the whole sprite always stays inside the strip, above the divider line.
 */
export const EDGE_INSET_PX = 6;

/**
 * Two ghosts are in contact when their sprites, plus a 1px margin each side, overlap:
 * the centres are closer than the sprite size + 2px on both axes.
 */
export const COLLIDE_PX = FIGURE_PX + 2;

/** After a collision the same pair (or the same ghost and wall) cannot collide again for this long. */
export const COLLISION_COOLDOWN_MS = 500;

/** Most particles alive at once. When a burst would exceed it, the oldest are dropped. */
export const MAX_PARTICLES = 48;

export const BURST_MIN = 8;
export const BURST_MAX = 12;

/** Every particle element is a PARTICLE_BASE_PX square; its size is set with scale(). */
export const PARTICLE_BASE_PX = 4;

/** Size of the "!" / "?" mark above a reacting ghost's head. */
export const MARK_W_PX = 8;
export const MARK_H_PX = 12;

export const SYSADMIN_REACTION = {
  /** Sharp stomp: deeper (5px vs 2px) and quicker (40ms vs 50ms) than his marching dip. */
  stompMs: 40,
  stompPx: 5,
  /** Glares, standing still, before turning. */
  glareMs: 300,
  /** Then storms off, faster than his patrol. */
  stormMs: 1000,
  stormSpeedup: 1.2,
  markFadeInMs: 500,
  markHoldMs: 700,
  markFadeOutMs: 200,
  /** A dust puff at his feet this often while he storms off. */
  dustEveryMs: 200,
} as const;

export const COMPILER_REACTION = {
  /** Rigid recoil of exactly one grid cell, at constant speed. */
  recoilPx: COMPILER.cellPx,
  recoilMs: 100,
  /** Exactly the same pause as its regular one. */
  pauseMs: COMPILER.pauseMs,
} as const;

export const DUCK_REACTION = {
  /** Startled: a big wobble (vs its 7° waddle rock) and a quick head-bob frenzy. */
  startleMs: 350,
  wobbleDeg: 16,
  wobbleCycles: 3,
  frenzyBobs: 4,
  frenzyBobPx: 3,
  /** Dazed: rocks gently while turning away, feathers puffing. */
  dazedMs: 500,
  dazedRockDeg: 5,
  /**
   * While dazed it shuffles round on the spot, smoothly, to face away: up to 90° over the
   * pause, so after a wall bump it no longer walks straight back into the wall.
   */
  dazedTurnRate: Math.PI,
  markFadeInMs: 600,
  markHoldMs: 700,
  markFadeOutMs: 150,
  featherEveryMs: 160,
} as const;

export interface Vec {
  x: number;
  y: number;
}

export type Side = 'top' | 'right' | 'bottom' | 'left';

export interface SysadminReaction {
  phase: 'stomp' | 'glare' | 'storm';
  /** Time spent in the current phase. */
  phaseMs: number;
  /** Time since the collision. */
  elapsedMs: number;
  /** Points away from what he bumped into. */
  away: Vec;
  emitMs: number;
}

export interface CompilerReaction {
  phase: 'recoil' | 'pause';
  phaseMs: number;
  elapsedMs: number;
  /** Recoil start and end positions; the state already holds the end. */
  from: Vec;
  to: Vec;
}

export interface DuckReaction {
  phase: 'startle' | 'dazed';
  phaseMs: number;
  elapsedMs: number;
  /** Heading (radians) pointing away from what it bumped into. */
  awayAngle: number;
  emitMs: number;
}

export interface Reactions {
  sysadmin: SysadminReaction | null;
  compiler: CompilerReaction | null;
  duck: DuckReaction | null;
}

export type ParticleKind = 'dust' | 'debris' | 'pixel' | 'feather';

export interface Particle {
  id: number;
  kind: ParticleKind;
  color: string;
  /** Spawn point (the particle's centre), in wander coordinates. */
  x0: number;
  y0: number;
  /** Initial velocity, px/s. */
  vx: number;
  vy: number;
  /** Downward acceleration, px/s². 0 for the compiler's straight-line pixel bits. */
  gravity: number;
  /** Side-to-side float (feathers only). */
  swayPx: number;
  swayHz: number;
  spinDeg: number;
  /** Size in px. */
  w: number;
  h: number;
  /** How much the particle swells over its life (dust puffs spread out). */
  grow: number;
  ageMs: number;
  lifeMs: number;
}

export type CollisionEvent =
  | { kind: 'ghost'; ghosts: [GhostId, GhostId]; x: number; y: number }
  | { kind: 'wall'; ghosts: [GhostId]; side: Side; x: number; y: number };

export interface PhysicsWorld {
  wander: WanderWorld;
  reactions: Reactions;
  /** Time left on each cooldown, by pairKey / wallKey. */
  cooldowns: Readonly<Record<string, number>>;
  /** Alive particles, oldest first. */
  particles: readonly Particle[];
  nextParticleId: number;
  /** Collision events fired by the most recent step. */
  events: readonly CollisionEvent[];
}

const GHOST_IDS: readonly GhostId[] = ['sysadmin', 'compiler', 'duck'];

const PAIRS: readonly (readonly [GhostId, GhostId])[] = [
  ['compiler', 'duck'],
  ['compiler', 'sysadmin'],
  ['duck', 'sysadmin'],
];

const NO_REACTIONS: Reactions = { sysadmin: null, compiler: null, duck: null };

export function pairKey(a: GhostId, b: GhostId): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function wallKey(id: GhostId): string {
  return `wall:${id}`;
}

export function createPhysics(bounds: Bounds, rng: Rng): PhysicsWorld {
  return {
    wander: createWander(bounds, rng),
    reactions: NO_REACTIONS,
    cooldowns: {},
    particles: [],
    nextParticleId: 1,
    events: [],
  };
}

/** After a resize: pull everyone back inside, and drop reactions and particles. */
export function clampPhysics(world: PhysicsWorld, bounds: Bounds): PhysicsWorld {
  return {
    ...world,
    wander: clampWander(world.wander, bounds),
    reactions: NO_REACTIONS,
    particles: [],
    events: [],
  };
}

/** Chebyshev distance: the larger of the x and y gaps. Contact is per axis, like the sprite boxes. */
export function boxDistance(a: Vec, b: Vec): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function centreOf(p: Vec): Vec {
  return { x: p.x + FIGURE_PX / 2, y: p.y + FIGURE_PX / 2 };
}

function lerp(a: Vec, b: Vec, k: number): Vec {
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

/** Where the compiler is drawn, including mid-recoil. */
function compilerXY(state: CompilerState, reaction: CompilerReaction | null, bounds: Bounds): Vec {
  if (reaction && reaction.phase === 'recoil') {
    return lerp(reaction.from, reaction.to, clamp(reaction.phaseMs / COMPILER_REACTION.recoilMs, 0, 1));
  }
  const pose = compilerPose(state, bounds);
  return { x: pose.x, y: pose.y };
}

function positions(w: WanderWorld, reactions: Reactions, bounds: Bounds): Record<GhostId, Vec> {
  return {
    sysadmin: { x: w.sysadmin.x, y: w.sysadmin.y },
    compiler: compilerXY(w.compiler, reactions.compiler, bounds),
    duck: { x: w.duck.x, y: w.duck.y },
  };
}

/** A ghost can start a new reaction unless it is mid-reaction (storming off does not count). */
function canReact(reactions: Reactions, id: GhostId): boolean {
  switch (id) {
    case 'sysadmin':
      return reactions.sysadmin === null || reactions.sysadmin.phase === 'storm';
    case 'compiler':
      return reactions.compiler === null;
    case 'duck':
      return reactions.duck === null;
  }
}

// --- particles -------------------------------------------------------------

interface StepCtx {
  bounds: Bounds;
  rng: Rng;
  particles: Particle[];
  nextId: number;
  cooldowns: Record<string, number>;
  events: CollisionEvent[];
}

const SYSADMIN_DUST = ['#9a9083', '#b5a68c', '#c8b89c'] as const;
const DEBRIS = ['#6b5a48', '#57483a'] as const;
const PIXEL_BITS = ['#22d3ee', '#38bdf8', '#60a5fa', '#a5f3fc'] as const;
const DUCK_DUST = ['#d9cfc0', '#e6dccb'] as const;
const FEATHERS = ['#fdfaf0', '#fff4b8', '#f6eca8'] as const;

function pick<T>(rng: Rng, list: readonly T[]): T {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

function pushParticle(ctx: StepCtx, p: Omit<Particle, 'id' | 'ageMs'>): void {
  ctx.particles.push({ ...p, id: ctx.nextId, ageMs: 0 });
  ctx.nextId += 1;
  while (ctx.particles.length > MAX_PARTICLES) ctx.particles.shift();
}

/** Sysadmin: a soft grey/tan puff kicked up from the floor, short and sharp. */
function sysadminDust(ctx: StepCtx, at: Vec): void {
  const r = ctx.rng;
  const size = between(r, 3, 6);
  pushParticle(ctx, {
    kind: 'dust', color: pick(r, SYSADMIN_DUST), x0: at.x, y0: at.y,
    vx: between(r, -70, 70), vy: between(r, -60, -20), gravity: 160,
    swayPx: 0, swayHz: 0, spinDeg: 0, w: size, h: size, grow: 0.6, lifeMs: between(r, 400, 520),
  });
}

/** Sysadmin: a small bit of debris that flies out and falls. */
function sysadminDebris(ctx: StepCtx, at: Vec): void {
  const r = ctx.rng;
  pushParticle(ctx, {
    kind: 'debris', color: pick(r, DEBRIS), x0: at.x, y0: at.y,
    vx: between(r, -110, 110), vy: between(r, -100, -60), gravity: 520,
    swayPx: 0, swayHz: 0, spinDeg: 0, w: 2, h: 2, grow: 0, lifeMs: between(r, 420, 500),
  });
}

/** Compiler: a cool pixel bit flying in a straight line. No gravity, no drift, no spin. */
function pixelBit(ctx: StepCtx, at: Vec, angle: number): void {
  const r = ctx.rng;
  const speed = between(r, 70, 110);
  const size = r() < 0.5 ? 2 : 3;
  pushParticle(ctx, {
    kind: 'pixel', color: pick(r, PIXEL_BITS), x0: at.x, y0: at.y,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, gravity: 0,
    swayPx: 0, swayHz: 0, spinDeg: 0, w: size, h: size, grow: 0, lifeMs: between(r, 500, 650),
  });
}

/** Duck: a soft round dust puff. */
function duckDust(ctx: StepCtx, at: Vec): void {
  const r = ctx.rng;
  const size = between(r, 4, 7);
  pushParticle(ctx, {
    kind: 'dust', color: pick(r, DUCK_DUST), x0: at.x, y0: at.y,
    vx: between(r, -40, 40), vy: between(r, -30, -10), gravity: 60,
    swayPx: 0, swayHz: 0, spinDeg: 0, w: size, h: size, grow: 0.8, lifeMs: between(r, 450, 600),
  });
}

/** Duck: a white/pale-yellow oval feather that puffs up, then floats slowly down. */
function feather(ctx: StepCtx, at: Vec): void {
  const r = ctx.rng;
  pushParticle(ctx, {
    kind: 'feather', color: pick(r, FEATHERS), x0: at.x, y0: at.y,
    vx: between(r, -25, 25), vy: between(r, -15, 0), gravity: 40,
    swayPx: between(r, 2, 4), swayHz: between(r, 1.2, 1.8), spinDeg: (r() < 0.5 ? -1 : 1) * between(r, 20, 35),
    w: 5, h: 2.5, grow: 0, lifeMs: between(r, 600, 700),
  });
}

function spawnFor(ctx: StepCtx, ghost: GhostId, count: number, at: Vec): void {
  if (count <= 0) return;
  switch (ghost) {
    case 'sysadmin': {
      const debris = count >= 4 ? 2 : 1;
      for (let i = 0; i < count - debris; i++) sysadminDust(ctx, at);
      for (let i = 0; i < debris; i++) sysadminDebris(ctx, at);
      return;
    }
    case 'compiler': {
      const offset = ctx.rng() * 2 * Math.PI;
      for (let i = 0; i < count; i++) pixelBit(ctx, at, offset + (2 * Math.PI * i) / count);
      return;
    }
    case 'duck': {
      const feathers = Math.max(1, Math.ceil(count / 2));
      for (let i = 0; i < count - feathers; i++) duckDust(ctx, at);
      for (let i = 0; i < feathers; i++) feather(ctx, at);
      return;
    }
  }
}

/** One burst of 8-12 particles at the impact point, split between the ghosts involved. */
function spawnBurst(ctx: StepCtx, ghosts: readonly GhostId[], at: Vec): void {
  const span = BURST_MAX - BURST_MIN + 1;
  const n = BURST_MIN + Math.min(span - 1, Math.floor(ctx.rng() * span));
  if (ghosts.length === 1) {
    spawnFor(ctx, ghosts[0], n, at);
  } else {
    spawnFor(ctx, ghosts[0], Math.ceil(n / 2), at);
    spawnFor(ctx, ghosts[1], Math.floor(n / 2), at);
  }
}

function ageParticles(particles: readonly Particle[], dtMs: number): Particle[] {
  const out: Particle[] = [];
  for (const p of particles) {
    const ageMs = p.ageMs + dtMs;
    if (ageMs < p.lifeMs) out.push({ ...p, ageMs });
  }
  return out;
}

export interface ParticleView {
  id: number;
  kind: ParticleKind;
  color: string;
  /** Centre, in wander coordinates. */
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotateDeg: number;
  opacity: number;
}

export function particleView(p: Particle): ParticleView {
  const t = p.ageMs / 1000;
  const k = clamp(p.ageMs / p.lifeMs, 0, 1);
  const wave = Math.sin(2 * Math.PI * p.swayHz * t);
  const grow = 1 + p.grow * k;
  return {
    id: p.id,
    kind: p.kind,
    color: p.color,
    x: p.x0 + p.vx * t + p.swayPx * wave,
    y: p.y0 + p.vy * t + 0.5 * p.gravity * t * t,
    scaleX: (p.w * grow) / PARTICLE_BASE_PX,
    scaleY: (p.h * grow) / PARTICLE_BASE_PX,
    rotateDeg: p.spinDeg * wave,
    // Feathers hang in the air a little longer before fading.
    opacity: p.kind === 'feather' ? 1 - k * k : 1 - k,
  };
}

/** Moves and sizes a particle with a transform only (opacity is set separately). */
export function particleTransform(v: ParticleView): string {
  const half = PARTICLE_BASE_PX / 2;
  return `translate3d(${round2(v.x - half)}px, ${round2(v.y - half)}px, 0) rotate(${round2(v.rotateDeg)}deg) scale(${round2(v.scaleX)}, ${round2(v.scaleY)})`;
}

// --- reactions -------------------------------------------------------------

/** Sysadmin's sharp 90° turn away from what he hit, to a side that has room. */
function annoyedTurn(s: SysadminState, away: Vec, bounds: Bounds, rng: Rng): Dir {
  const options =
    rng() < 0.5 ? [turnLeft(s.dir), turnRight(s.dir)] : [turnRight(s.dir), turnLeft(s.dir)];
  const score = (d: Dir): number => DIR_VECTOR[d].dx * away.x + DIR_VECTOR[d].dy * away.y;
  // Stable sort: on a tie (hit head-on, or a wall) the random order stands.
  options.sort((a, b) => score(b) - score(a));
  return (
    options.find((d) => roomAhead(s.x, s.y, d, bounds) > 1) ??
    options.find((d) => roomAhead(s.x, s.y, d, bounds) > EPS) ??
    options[0]
  );
}

function startSysadmin(state: SysadminState, away: Vec): [SysadminState, SysadminReaction] {
  return [
    { ...state, pauseMs: 0 },
    { phase: 'stomp', phaseMs: 0, elapsedMs: 0, away, emitMs: 0 },
  ];
}

function advanceSysadmin(
  state: SysadminState,
  reaction: SysadminReaction | null,
  dtMs: number,
  ctx: StepCtx,
): [SysadminState, SysadminReaction | null] {
  const R = SYSADMIN_REACTION;
  let s = state;
  let r = reaction;
  let t = dtMs;
  for (let i = 0; i < 8 && r && t > EPS; i++) {
    const len = r.phase === 'stomp' ? R.stompMs : r.phase === 'glare' ? R.glareMs : R.stormMs;
    const use = Math.min(t, Math.max(0, len - r.phaseMs));
    let emitMs = r.emitMs;
    if (r.phase === 'storm' && use > 0) {
      s = stepSysadmin(s, use * R.stormSpeedup, ctx.bounds, ctx.rng);
      emitMs += use;
      while (emitMs >= R.dustEveryMs) {
        emitMs -= R.dustEveryMs;
        sysadminDust(ctx, { x: s.x + FIGURE_PX / 2, y: s.y + FIGURE_PX });
      }
    }
    r = { ...r, phaseMs: r.phaseMs + use, elapsedMs: r.elapsedMs + use, emitMs };
    t -= use;
    if (r.phaseMs >= len - EPS) {
      if (r.phase === 'stomp') {
        r = { ...r, phase: 'glare', phaseMs: 0 };
      } else if (r.phase === 'glare') {
        // Sharp 90° turn, then a long straight leg to storm off along.
        const dir = annoyedTurn(s, r.away, ctx.bounds, ctx.rng);
        const legPx = Math.max(randomLegPx(ctx.rng), 8 * SYSADMIN.stepPx);
        s = { ...s, dir, legPx, pauseMs: 0, stridePx: 0 };
        r = { ...r, phase: 'storm', phaseMs: 0, emitMs: R.dustEveryMs };
      } else {
        r = null;
      }
    }
  }
  if (!r && t > EPS) s = stepSysadmin(s, t, ctx.bounds, ctx.rng);
  return [s, r];
}

/**
 * Exactly one grid cell (16px) backward and an exact 180° about-face. Mid-cell, the
 * compiler ends up between the same two cells, heading back. Only when there is no cell
 * behind it (it just turned at an edge) does it stop short, on the cell it is leaving.
 */
export function compilerRecoil(state: CompilerState, bounds: Bounds): CompilerState {
  const grid = gridOf(bounds);
  const back = reverse(state.dir);
  const { dx, dy } = DIR_VECTOR[state.dir];
  const base = { ...state, dir: back, pauseMs: 0 };
  if (state.progress > EPS) {
    return canStep(state.col, state.row, back, grid)
      ? { ...base, progress: 1 - state.progress }
      : { ...base, progress: 0 };
  }
  return canStep(state.col, state.row, back, grid)
    ? { ...base, col: state.col - dx, row: state.row - dy, progress: 0 }
    : { ...base, progress: 0 };
}

function startCompiler(state: CompilerState, bounds: Bounds): [CompilerState, CompilerReaction] {
  const from = compilerXY(state, null, bounds);
  const next = compilerRecoil(state, bounds);
  const to = compilerXY(next, null, bounds);
  return [next, { phase: 'recoil', phaseMs: 0, elapsedMs: 0, from, to }];
}

function advanceCompiler(
  state: CompilerState,
  reaction: CompilerReaction | null,
  dtMs: number,
  ctx: StepCtx,
): [CompilerState, CompilerReaction | null] {
  const R = COMPILER_REACTION;
  let r = reaction;
  let t = dtMs;
  for (let i = 0; i < 4 && r && t > EPS; i++) {
    const len = r.phase === 'recoil' ? R.recoilMs : R.pauseMs;
    const use = Math.min(t, Math.max(0, len - r.phaseMs));
    r = { ...r, phaseMs: r.phaseMs + use, elapsedMs: r.elapsedMs + use };
    t -= use;
    if (r.phaseMs >= len - EPS) r = r.phase === 'recoil' ? { ...r, phase: 'pause', phaseMs: 0 } : null;
  }
  const s = !r && t > EPS ? stepCompiler(state, t, ctx.bounds, ctx.rng, { stopAtWall: true }) : state;
  return [s, r];
}

function startDuck(state: DuckState, away: Vec): [DuckState, DuckReaction] {
  return [
    { ...state, mode: 'walk', modeMs: 0, turnRate: 0 },
    { phase: 'startle', phaseMs: 0, elapsedMs: 0, awayAngle: Math.atan2(away.y, away.x), emitMs: 0 },
  ];
}

/** Back to waddling, still curving (never snapping) towards the away heading. */
function duckRecover(s: DuckState, awayAngle: number, rng: Rng): DuckState {
  const remaining = angleDiff(awayAngle, s.heading);
  if (Math.abs(remaining) < 0.05) {
    return {
      ...s,
      turnRate: 0,
      targetTurnRate: (rng() * 2 - 1) * DUCK.maxTurnRate,
      nextChangeMs: between(rng, DUCK.minHeadingMs, DUCK.maxHeadingMs),
    };
  }
  const rate = (remaining >= 0 ? 1 : -1) * DUCK.maxTurnRate;
  return {
    ...s,
    turnRate: rate,
    targetTurnRate: rate,
    nextChangeMs: clamp((Math.abs(remaining) / DUCK.maxTurnRate) * 1000, DUCK.minHeadingMs, DUCK.maxHeadingMs),
  };
}

function advanceDuck(
  state: DuckState,
  reaction: DuckReaction | null,
  dtMs: number,
  ctx: StepCtx,
): [DuckState, DuckReaction | null] {
  const R = DUCK_REACTION;
  let s = state;
  let r = reaction;
  let t = dtMs;
  for (let i = 0; i < 4 && r && t > EPS; i++) {
    const len = r.phase === 'startle' ? R.startleMs : R.dazedMs;
    const use = Math.min(t, Math.max(0, len - r.phaseMs));
    let emitMs = r.emitMs;
    if (r.phase === 'dazed' && use > 0) {
      // Dazed, it shuffles round to face away, smoothly and at a capped rate.
      const maxTurn = (R.dazedTurnRate * use) / 1000;
      const heading = angleDiff(s.heading + clamp(angleDiff(r.awayAngle, s.heading), -maxTurn, maxTurn), 0);
      s = { ...s, heading, facing: facingFor(heading, s.facing) };
      emitMs += use;
      while (emitMs >= R.featherEveryMs) {
        emitMs -= R.featherEveryMs;
        feather(ctx, centreOf(s));
      }
    }
    r = { ...r, phaseMs: r.phaseMs + use, elapsedMs: r.elapsedMs + use, emitMs };
    t -= use;
    if (r.phaseMs >= len - EPS) {
      if (r.phase === 'startle') {
        r = { ...r, phase: 'dazed', phaseMs: 0, emitMs: R.featherEveryMs };
      } else {
        s = duckRecover(s, r.awayAngle, ctx.rng);
        r = null;
      }
    }
  }
  if (!r && t > EPS) s = stepDuck(s, t, ctx.bounds, ctx.rng);
  return [s, r];
}

function startReaction(w: WanderWorld, reactions: Reactions, id: GhostId, away: Vec, bounds: Bounds): void {
  switch (id) {
    case 'sysadmin':
      [w.sysadmin, reactions.sysadmin] = startSysadmin(w.sysadmin, away);
      return;
    case 'compiler':
      [w.compiler, reactions.compiler] = startCompiler(w.compiler, bounds);
      return;
    case 'duck':
      [w.duck, reactions.duck] = startDuck(w.duck, away);
      return;
  }
}

// --- detection -------------------------------------------------------------

const SIDE_OF: Readonly<Record<Dir, Side>> = { up: 'top', right: 'right', down: 'bottom', left: 'left' };

const INWARD: Readonly<Record<Side, Vec>> = {
  top: { x: 0, y: 1 },
  right: { x: -1, y: 0 },
  bottom: { x: 0, y: -1 },
  left: { x: 1, y: 0 },
};

/** The point on the sprite's edge that touches the wall. */
function contactPoint(p: Vec, side: Side): Vec {
  const c = centreOf(p);
  switch (side) {
    case 'top':
      return { x: c.x, y: p.y };
    case 'bottom':
      return { x: c.x, y: p.y + FIGURE_PX };
    case 'left':
      return { x: p.x, y: c.y };
    case 'right':
      return { x: p.x + FIGURE_PX, y: c.y };
  }
}

/** Which wall, if any, this ghost's sprite is pressed against while heading into it. */
function wallSide(id: GhostId, w: WanderWorld, bounds: Bounds): Side | null {
  switch (id) {
    case 'sysadmin': {
      const s = w.sysadmin;
      return roomAhead(s.x, s.y, s.dir, bounds) <= EPS ? SIDE_OF[s.dir] : null;
    }
    case 'compiler': {
      const c = w.compiler;
      return c.progress <= EPS && !canStep(c.col, c.row, c.dir, gridOf(bounds)) ? SIDE_OF[c.dir] : null;
    }
    case 'duck': {
      const d = w.duck;
      const cos = Math.cos(d.heading);
      const sin = Math.sin(d.heading);
      if (d.x <= EPS && cos < -0.05) return 'left';
      if (d.x >= bounds.maxX - EPS && cos > 0.05) return 'right';
      if (d.y <= EPS && sin < -0.05) return 'top';
      if (d.y >= bounds.maxY - EPS && sin > 0.05) return 'bottom';
      return null;
    }
  }
}

/**
 * Pushes two ghosts apart until their sprites (plus margin) no longer overlap, along the
 * axis that needs the smaller push. The compiler is never moved. Returns true if moved.
 */
function separatePair(a: GhostId, b: GhostId, pos: Record<GhostId, Vec>, bounds: Bounds): boolean {
  const pa = pos[a];
  const pb = pos[b];
  const penX = COLLIDE_PX - Math.abs(pb.x - pa.x);
  const penY = COLLIDE_PX - Math.abs(pb.y - pa.y);
  if (penX <= 0 || penY <= 0) return false;
  const movA = a !== 'compiler';
  const movB = b !== 'compiler';
  if (!movA && !movB) return false;

  let best: { a: Vec; b: Vec; left: number } | null = null;
  const axes: ('x' | 'y')[] = penX <= penY ? ['x', 'y'] : ['y', 'x'];
  for (const axis of axes) {
    const max = axis === 'x' ? bounds.maxX : bounds.maxY;
    const need = axis === 'x' ? penX : penY;
    const d = pb[axis] - pa[axis];
    // b moves +sign, a moves -sign. Dead level: b goes to the side with more room.
    const sign = d > 0 ? 1 : d < 0 ? -1 : pb[axis] < max / 2 ? 1 : -1;
    const na = { ...pa };
    const nb = { ...pb };
    const shareB = movA && movB ? need / 2 : movB ? need : 0;
    nb[axis] = clamp(nb[axis] + sign * shareB, 0, max);
    na[axis] = clamp(na[axis] - sign * (movA ? need - shareB : 0), 0, max);
    let left = need - Math.abs(nb[axis] - pb[axis]) - Math.abs(na[axis] - pa[axis]);
    // One of them hit a wall: the other takes the rest of the push.
    if (left > EPS && movB) {
      const before = nb[axis];
      nb[axis] = clamp(nb[axis] + sign * left, 0, max);
      left -= Math.abs(nb[axis] - before);
    }
    if (left > EPS && movA) {
      const before = na[axis];
      na[axis] = clamp(na[axis] - sign * left, 0, max);
      left -= Math.abs(na[axis] - before);
    }
    if (!best || left < best.left) best = { a: na, b: nb, left };
    if (left <= EPS) break;
  }
  if (!best) return false;
  pos[a] = best.a;
  pos[b] = best.b;
  return true;
}

// --- the step --------------------------------------------------------------

/**
 * Advances the idle wander by one frame with collisions: moves, detects collisions,
 * starts reactions, spawns and ages particles. Pure: the RNG and frame time are passed in.
 */
export function stepPhysics(world: PhysicsWorld, dtMs: number, bounds: Bounds, rng: Rng): PhysicsWorld {
  const dt = clamp(Number.isFinite(dtMs) ? dtMs : 0, 0, MAX_FRAME_MS);
  if (dt === 0 || isDegenerate(bounds)) {
    return world.events.length === 0 ? world : { ...world, events: [] };
  }

  const cooldowns: Record<string, number> = {};
  for (const [key, ms] of Object.entries(world.cooldowns)) {
    if (ms - dt > EPS) cooldowns[key] = ms - dt;
  }
  const ctx: StepCtx = {
    bounds,
    rng,
    particles: ageParticles(world.particles, dt),
    nextId: world.nextParticleId,
    cooldowns,
    events: [],
  };
  const reactions: Reactions = { ...world.reactions };
  const w: WanderWorld = { ...world.wander };

  // 1. Move.
  [w.sysadmin, reactions.sysadmin] = advanceSysadmin(w.sysadmin, reactions.sysadmin, dt, ctx);
  [w.compiler, reactions.compiler] = advanceCompiler(w.compiler, reactions.compiler, dt, ctx);
  [w.duck, reactions.duck] = advanceDuck(w.duck, reactions.duck, dt, ctx);
  // A ghost that has just finished reacting gets a fresh wall cooldown, so it can walk
  // clear of the wall it bumped before that wall can startle it again.
  for (const id of GHOST_IDS) {
    if (world.reactions[id] && !reactions[id]) ctx.cooldowns[wallKey(id)] = COLLISION_COOLDOWN_MS;
  }

  // 2. Walls: the sprite's edge has reached the strip's edge and the ghost is heading on.
  for (const id of GHOST_IDS) {
    if (!canReact(reactions, id)) continue;
    const side = wallSide(id, w, bounds);
    if (!side) continue;
    const key = wallKey(id);
    if ((ctx.cooldowns[key] ?? 0) > 0) {
      // Cooling down: no event, just the ghost's own wall rule (the compiler turns 90°;
      // the sysadmin is already pausing to turn; the duck is already steering away).
      if (id === 'compiler') {
        const c = w.compiler;
        w.compiler = { ...c, dir: compilerTurn(c.col, c.row, c.dir, gridOf(bounds), rng) };
      }
      continue;
    }
    const point = contactPoint(positions(w, reactions, bounds)[id], side);
    ctx.cooldowns[key] = COLLISION_COOLDOWN_MS;
    ctx.events.push({ kind: 'wall', ghosts: [id], side, x: point.x, y: point.y });
    spawnBurst(ctx, [id], point);
    startReaction(w, reactions, id, INWARD[side], bounds);
  }

  // 3. Ghost-ghost collisions.
  for (const [a, b] of PAIRS) {
    const pos = positions(w, reactions, bounds);
    if (boxDistance(pos[a], pos[b]) >= COLLIDE_PX) continue;
    const key = pairKey(a, b);
    if ((ctx.cooldowns[key] ?? 0) > 0) continue;
    ctx.cooldowns[key] = COLLISION_COOLDOWN_MS;
    const ca = centreOf(pos[a]);
    const cb = centreOf(pos[b]);
    const mid = lerp(ca, cb, 0.5);
    ctx.events.push({ kind: 'ghost', ghosts: [a, b], x: mid.x, y: mid.y });
    spawnBurst(ctx, [a, b], mid);
    let away: Vec = { x: ca.x - cb.x, y: ca.y - cb.y };
    if (away.x === 0 && away.y === 0) {
      const angle = rng() * 2 * Math.PI;
      away = { x: Math.cos(angle), y: Math.sin(angle) };
    }
    if (canReact(reactions, a)) startReaction(w, reactions, a, away, bounds);
    if (canReact(reactions, b)) startReaction(w, reactions, b, { x: -away.x, y: -away.y }, bounds);
  }

  // 4. Separate, every frame (cooldown or not), so sprites never sit overlapped.
  for (let pass = 0; pass < 2; pass++) {
    for (const [a, b] of PAIRS) {
      const pos = positions(w, reactions, bounds);
      if (!separatePair(a, b, pos, bounds)) continue;
      w.sysadmin = { ...w.sysadmin, x: pos.sysadmin.x, y: pos.sysadmin.y };
      w.duck = { ...w.duck, x: pos.duck.x, y: pos.duck.y };
    }
  }

  return {
    wander: w,
    reactions,
    cooldowns: ctx.cooldowns,
    particles: ctx.particles,
    nextParticleId: ctx.nextId,
    events: ctx.events,
  };
}

// --- drawing ---------------------------------------------------------------

/** The sprite's on-screen box (including rotation), in wander coordinates. */
export function spriteBox(pose: Pose): { left: number; top: number; right: number; bottom: number } {
  const half = FIGURE_PX / 2;
  const rad = (pose.rotateDeg * Math.PI) / 180;
  const extent = half * (Math.abs(Math.cos(rad)) + Math.abs(Math.sin(rad)));
  const cx = pose.x + half;
  const cy = pose.y + half;
  return { left: cx - extent, top: cy - extent, right: cx + extent, bottom: cy + extent };
}

/** Nudges a pose so its whole (rotated) sprite stays inside the strip, inset included. */
export function fitPose(pose: Pose, bounds: Bounds): Pose {
  const box = spriteBox(pose);
  const lo = -EDGE_INSET_PX;
  const hiX = Math.max(0, bounds.maxX) + FIGURE_PX + EDGE_INSET_PX;
  const hiY = Math.max(0, bounds.maxY) + FIGURE_PX + EDGE_INSET_PX;
  let { x, y } = pose;
  if (box.left < lo) x += lo - box.left;
  else if (box.right > hiX) x -= box.right - hiX;
  if (box.top < lo) y += lo - box.top;
  else if (box.bottom > hiY) y -= box.bottom - hiY;
  return x === pose.x && y === pose.y ? pose : { ...pose, x, y };
}

/** The reaction stomp: one quick, deep dip. */
export function reactionStompDip(phaseMs: number): number {
  const R = SYSADMIN_REACTION;
  return phaseMs >= 0 && phaseMs < R.stompMs ? R.stompPx * Math.sin((Math.PI * phaseMs) / R.stompMs) : 0;
}

export function physicsPoses(world: PhysicsWorld, bounds: Bounds): Record<GhostId, Pose> {
  const { wander: w, reactions: r } = world;
  const poses = wanderPoses(w, bounds);

  const sr = r.sysadmin;
  if (sr && sr.phase !== 'storm') {
    const dip = sr.phase === 'stomp' ? reactionStompDip(sr.phaseMs) : 0;
    poses.sysadmin = { x: w.sysadmin.x, y: w.sysadmin.y + dip, rotateDeg: 0, scaleX: 1 };
  }

  const cr = r.compiler;
  if (cr && cr.phase === 'recoil') {
    // Rigid and linear: no easing, no rotation.
    const p = compilerXY(w.compiler, cr, bounds);
    poses.compiler = { x: p.x, y: p.y, rotateDeg: 0, scaleX: 1 };
  }

  const dr = r.duck;
  if (dr) {
    const R = DUCK_REACTION;
    let offsetY = 0;
    let rotateDeg: number;
    if (dr.phase === 'startle') {
      const k = dr.phaseMs / R.startleMs;
      rotateDeg = R.wobbleDeg * Math.sin(2 * Math.PI * R.wobbleCycles * k);
      offsetY = -R.frenzyBobPx * Math.abs(Math.sin(Math.PI * R.frenzyBobs * k));
    } else {
      rotateDeg = R.dazedRockDeg * Math.sin((2 * Math.PI * dr.phaseMs) / R.dazedMs);
    }
    poses.duck = { x: w.duck.x, y: w.duck.y + offsetY, rotateDeg, scaleX: w.duck.facing };
  }

  return {
    sysadmin: fitPose(poses.sysadmin, bounds),
    compiler: fitPose(poses.compiler, bounds),
    duck: fitPose(poses.duck, bounds),
  };
}

function markOpacity(elapsedMs: number, fadeInMs: number, holdMs: number, fadeOutMs: number): number {
  const peak = clamp(elapsedMs / fadeInMs, 0, 1);
  if (elapsedMs < holdMs) return peak;
  return clamp(holdMs / fadeInMs, 0, 1) * clamp(1 - (elapsedMs - holdMs) / fadeOutMs, 0, 1);
}

export interface MarkView {
  ghost: 'sysadmin' | 'duck';
  glyph: '!' | '?';
  /** Top-left of the mark, in wander coordinates: centred above the ghost's head. */
  x: number;
  y: number;
  opacity: number;
}

/** The "!" above an annoyed sysadmin and the "?" above a startled duck. */
export function physicsMarks(world: PhysicsWorld, poses: Record<GhostId, Pose>): MarkView[] {
  const at = (pose: Pose): Vec => ({
    x: pose.x + FIGURE_PX / 2 - MARK_W_PX / 2,
    y: Math.max(-EDGE_INSET_PX, pose.y - MARK_H_PX - 1),
  });
  const marks: MarkView[] = [];
  const sr = world.reactions.sysadmin;
  if (sr) {
    const R = SYSADMIN_REACTION;
    const opacity = markOpacity(sr.elapsedMs, R.markFadeInMs, R.markHoldMs, R.markFadeOutMs);
    if (opacity > 0) marks.push({ ghost: 'sysadmin', glyph: '!', ...at(poses.sysadmin), opacity });
  }
  const dr = world.reactions.duck;
  if (dr) {
    const R = DUCK_REACTION;
    const opacity = markOpacity(dr.elapsedMs, R.markFadeInMs, R.markHoldMs, R.markFadeOutMs);
    if (opacity > 0) marks.push({ ghost: 'duck', glyph: '?', ...at(poses.duck), opacity });
  }
  return marks;
}

/** Short label for a ghost's current reaction ('' when it is just wandering). */
export function reactionLabel(world: PhysicsWorld, id: GhostId): '' | 'annoyed' | 'recoil' | 'startled' {
  switch (id) {
    case 'sysadmin':
      return world.reactions.sysadmin ? 'annoyed' : '';
    case 'compiler':
      return world.reactions.compiler ? 'recoil' : '';
    case 'duck':
      return world.reactions.duck ? 'startled' : '';
  }
}
