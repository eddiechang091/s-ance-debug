/**
 * The three ghosts, in display order. Shared by the terminal (GhostPanel), the
 * agreement strip and the pixel figures so the order and names cannot drift apart.
 */
export type GhostId = 'sysadmin' | 'compiler' | 'duck';

export interface GhostDef {
  id: GhostId;
  /** Must match the `name` the API returns for this persona (compared case-insensitively). */
  name: string;
  /** Display title, also the accessible name of the ghost's terminal row. */
  title: string;
  /** Terminal prompt prefix, e.g. `sysadmin>`. */
  prompt: string;
  /** Short lowercase label used in the summoning log, e.g. "the old sysadmin". */
  summonLabel: string;
}

export const GHOSTS: readonly GhostDef[] = [
  {
    id: 'sysadmin',
    name: 'Old Sysadmin',
    title: 'The Old Sysadmin',
    prompt: 'sysadmin>',
    summonLabel: 'the old sysadmin',
  },
  {
    id: 'compiler',
    name: 'Compiler',
    title: 'The Compiler',
    prompt: 'compiler>',
    summonLabel: 'the compiler',
  },
  {
    id: 'duck',
    name: 'Rubber Duck',
    title: 'The Rubber Duck',
    prompt: 'duck>',
    summonLabel: 'the rubber duck',
  },
];

/** Finds the persona entry the API returned for a ghost, if any. */
export function findPersona<T extends { name: string }>(
  personas: readonly T[],
  def: GhostDef,
): T | undefined {
  return personas.find((p) => p.name.trim().toLowerCase() === def.name.toLowerCase());
}
