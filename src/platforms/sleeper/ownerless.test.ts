import { describe, expect, it } from 'vitest';
import type { SeasonHistory, SeasonManager } from '../types';
import type { SleeperTransaction } from './schema';
import { creditOwnerless, whoRan } from './ownerless';

const moves = (n: number, over: Partial<SleeperTransaction> = {}): SleeperTransaction[] =>
  Array.from(
    { length: n },
    () => ({ type: 'free_agent', creator: 'u1', roster_ids: [9], ...over }) as SleeperTransaction,
  );

describe('whoRan', () => {
  it('names whoever made nearly all of a team’s claims and pickups', () => {
    const rows = [...moves(9), ...moves(3, { type: 'waiver' }), ...moves(2, { creator: 'u2' })];
    expect(whoRan(9, rows)).toEqual({ userId: 'u1', moves: 12, of: 14 });
  });

  it('counts neither trades, commissioner moves nor another team', () => {
    const rows = [
      ...moves(10),
      ...moves(20, { type: 'trade', creator: 'u2' }),
      ...moves(20, { type: 'commissioner', creator: 'u2' }),
      ...moves(20, { roster_ids: [3], creator: 'u2' }),
    ];
    expect(whoRan(9, rows)).toEqual({ userId: 'u1', moves: 10, of: 10 });
  });

  it('names nobody on a split team, a handful of moves, or none', () => {
    expect(whoRan(9, [...moves(15), ...moves(5, { creator: 'u2' })])).toBeUndefined();
    expect(whoRan(9, moves(9))).toBeUndefined();
    expect(whoRan(9, [])).toBeUndefined();
  });
});

describe('creditOwnerless', () => {
  const owned = (userId: string, name: string): SeasonManager => ({ userId, name, teamName: `${name} FC` });
  const orphan = (by: string): SeasonManager => ({
    userId: null,
    name: 'Orphan team',
    teamName: 'Orphan team',
    ranBy: { userId: by, moves: 20, of: 20 },
  });
  const season = (year: string, managers: SeasonManager[]) =>
    ({ season: year, managers: new Map(managers.map((m, i) => [i + 1, m])) }) as unknown as SeasonHistory;

  it('takes the newest name another season has for them', () => {
    const [, , credited] = creditOwnerless([
      season('2026', [owned('u1', 'Ann now')]),
      season('2025', [owned('u1', 'Ann then')]),
      season('2024', [orphan('u1')]),
    ]);
    expect(credited.managers.get(1)).toMatchObject({ userId: 'u1', name: 'Ann now', teamName: 'Ann now' });
  });

  it('leaves alone somebody no season names', () => {
    const [only] = creditOwnerless([season('2024', [orphan('u7'), owned('u1', 'Ann')])]);
    expect(only.managers.get(1)!.userId).toBeNull();
  });

  it('never gives one manager two teams in a season', () => {
    const [hadOne] = creditOwnerless([season('2024', [owned('u1', 'Ann'), orphan('u1')])]);
    expect(hadOne.managers.get(2)!.userId).toBeNull();
    const [, ranTwo] = creditOwnerless([
      season('2025', [owned('u1', 'Ann')]),
      season('2024', [orphan('u1'), orphan('u1')]),
    ]);
    expect([...ranTwo.managers.values()].map((m) => m.userId)).toEqual([null, null]);
  });
});
