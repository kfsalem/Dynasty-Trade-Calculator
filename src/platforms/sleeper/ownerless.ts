import type { SeasonHistory, SeasonManager } from '../types';
import type { SleeperTransaction } from './schema';

/**
 * Who ran a team Sleeper lists no owner for (#211).
 *
 * A past season can lose a team's owner even where somebody played it out: the
 * test league's 2024 champion is a roster with no owner, run all year by the
 * manager who holds the same team in 2023, 2025 and 2026. Every move is signed,
 * though, so the moves say who it was. All 121 of that roster's claims and
 * pickups carry one name. In the other 69 team-seasons of the two test leagues
 * the listed owner made at least 90% of the team's moves, so the signature is
 * good evidence and not a guess.
 *
 * Trades are left out, because the other side signs half of them, and so are a
 * commissioner's corrections.
 */

/** Fewer moves than this could be a friend covering for a week. */
export const MIN_MOVES = 10;
/** The share of a team's moves one person must have made. */
export const MIN_SHARE = 0.8;

export function whoRan(
  rosterId: number,
  rows: SleeperTransaction[],
): NonNullable<SeasonManager['ranBy']> | undefined {
  const signed = new Map<string, number>();
  let of = 0;
  for (const row of rows) {
    if (row.type !== 'waiver' && row.type !== 'free_agent') continue;
    if (!row.creator || !row.roster_ids?.includes(rosterId)) continue;
    of++;
    signed.set(row.creator, (signed.get(row.creator) ?? 0) + 1);
  }
  const [userId, moves] = [...signed].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
  return of >= MIN_MOVES && moves / of >= MIN_SHARE ? { userId, moves, of } : undefined;
}

/**
 * Give each ownerless season to the manager who ran it.
 *
 * Across the whole walk, because that season's user list has lost them too and
 * the name has to come from another one. Somebody the league has never
 * named stays uncredited, and so does anybody who already has a team that
 * season: joining two teams in one season would be worse than an unnamed one.
 */
export function creditOwnerless(seasons: SeasonHistory[]): SeasonHistory[] {
  const names = new Map<string, string>();
  // Newest first, so the name kept is the one in use now.
  for (const season of seasons) {
    for (const { userId, name } of season.managers.values()) {
      if (userId && !names.has(userId)) names.set(userId, name);
    }
  }

  return seasons.map((season) => {
    const all = [...season.managers.values()];
    if (!all.some((m) => m.ranBy)) return season;
    const teams = (id: string) => all.filter((m) => m.userId === id || m.ranBy?.userId === id).length;
    const managers = new Map(
      [...season.managers].map(([rosterId, m]): [number, SeasonManager] => {
        const id = m.ranBy?.userId;
        const name = id && names.get(id);
        return [rosterId, name && teams(id) === 1 ? { ...m, userId: id, name, teamName: name } : m];
      }),
    );
    return { ...season, managers };
  });
}
