import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchValueHistory } from '../data/load';
import type { ManagerKey, StandingsMode } from '../engine/leagueHistory';
import { seasonRecaps } from '../engine/seasonRecap';
import { tradeHindsight } from '../engine/tradeHindsight';
import { recapLines } from '../lib/recapText';
import type { LeagueHistory } from '../platforms/types';
import { ChatPost } from './ChatPost';
import type { HindsightSources } from './LeagueHistory';

interface Props {
  history: LeagueHistory;
  /** The finished season to write up: `recapSeason`'s answer. */
  season: string;
  /** The Champions panel's switch, so a finish here is the finish shown there. */
  mode: StandingsMode;
  /** Moves and prices. Absent when trading is off, which costs those lines and no others. */
  hindsight: HindsightSources | null | undefined;
  leagueName: string;
  leagueId: string;
  /** The claimed team's manager, whose recap opens first. */
  myKey: ManagerKey | null;
}

/**
 * The season that just finished, a post per manager for the league chat (#227).
 *
 * Shown from the day there is a champion until the next season plays a game,
 * which is when the rest of the app has the least to say.
 */
export function SeasonRecapCard({ history, season, mode, hindsight, leagueName, leagueId, myKey }: Props) {
  const transactions = hindsight?.transactions?.transactions;
  const numQbs = hindsight?.numQbs ?? 1;
  const orders = hindsight?.orders;
  // Same key as trade hindsight below it: one fetch between them.
  const prices = useQuery({
    queryKey: ['valueHistory', numQbs],
    queryFn: () => fetchValueHistory(numQbs),
    enabled: Boolean(hindsight),
    staleTime: Infinity,
    retry: 1,
  });
  const [chosen, setChosen] = useState<number | null>(null);

  const recaps = useMemo(
    () =>
      seasonRecaps({
        history,
        season,
        mode,
        transactions,
        hindsight:
          transactions && prices.data
            ? tradeHindsight({
                transactions,
                history: prices.data,
                seasons: history.seasons,
                orders: orders ?? [],
                // The season is over, so its whole regular season places a pick.
                now: { season, week: Number.MAX_SAFE_INTEGER },
              })
            : null,
      }),
    [history, season, mode, transactions, prices.data, orders],
  );

  const recap =
    recaps.find((r) => r.rosterId === chosen) ?? recaps.find((r) => r.key === myKey) ?? recaps[0];
  const lines = useMemo(
    () => (recap ? recapLines(recap, leagueName, (id) => history.players.get(id)?.name ?? null) : null),
    [recap, leagueName, history.players],
  );

  // Held until the moves and prices settle, so nobody copies half a post.
  if (hindsight && (hindsight.loading || prices.isPending)) {
    return <div className="skeleton h-96 w-full rounded-card" aria-hidden="true" />;
  }
  if (!recap || !lines) return null;

  return (
    <ChatPost
      id="season-recap-title"
      heading={`The ${season} season, team by team`}
      note="A recap to post in the league chat. The finish counts the playoffs; everything else is the regular season."
      lines={lines}
      leagueId={leagueId}
      fileName={`${recap.teamName}-${season}`}
    >
      <label
        htmlFor="recap-team"
        className="mt-4 block text-xs font-semibold uppercase tracking-wide text-subtle"
      >
        Team
      </label>
      <select
        id="recap-team"
        value={recap.rosterId}
        onChange={(event) => setChosen(Number(event.target.value))}
        className="mt-1 block min-h-11 w-full max-w-sm rounded-xl border border-control bg-surface px-3 text-ink fine:min-h-9"
      >
        {recaps.map((r) => (
          <option key={r.rosterId} value={r.rosterId}>
            {r.managerName && r.managerName !== r.teamName
              ? `${r.teamName} · ${r.managerName}`
              : r.teamName}
          </option>
        ))}
      </select>
    </ChatPost>
  );
}
