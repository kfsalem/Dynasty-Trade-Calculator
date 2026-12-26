import type {
  LeagueHistory,
  LeagueTransaction,
  SeasonHistory,
  WeekLineup,
} from '../platforms/types';
import { benchIsUsable, benchPoints } from './benchPoints';
import { finalStandings, fixtures, type ManagerKey, type StandingsMode } from './leagueHistory';
import { slotEligibility } from './rosterValue';
import type { HindsightAsset, HindsightTrade, TradeHindsight } from './tradeHindsight';

/**
 * A finished season, written up for each manager in it (#227).
 *
 * The weekly post's rule (#169) applies to every line: it is a fact the
 * manager could check, against Sleeper or against the trade hindsight card
 * beside it, and nothing here is a projection or a grade.
 *
 * Two lines needed a definition, because the obvious one is not checkable:
 *
 * - **The best pickup** is measured in points scored in his new team's
 *   starting lineup, not in points scored. A man claimed and left on the bench
 *   did nothing for anybody, and one started elsewhere later did it for
 *   somebody else.
 * - **The best call** is starting a man over one who had been scoring more. A
 *   lineup says who started, not who was in doubt, and most starts are not
 *   decisions at all: nobody deserves credit for playing his best back. So a
 *   call counts only where a benched man who could have had the slot carried
 *   the better average into the week, and the one started outscored him. The
 *   averages are the league's own points, so no projection is needed. A call
 *   that decided a win comes before a bigger one that did not.
 *
 * Everything but the finish is the regular season, the rule the League tab's
 * records and table follow.
 */

export interface RecapSchedule {
  games: number;
  /** Wins, counting a tie as half. */
  won: number;
  /** The wins those scores were worth against a schedule of everybody: all-play, per game. */
  expected: number;
}

export interface RecapWeek {
  week: number;
  points: number;
  /** Where the score ranks among every regular-season score in the league that year. */
  rank: number;
  opponent: string;
  opponentPoints: number;
}

export interface RecapBench {
  total: number;
  /** 1 left the fewest points on the bench. */
  rank: number;
  of: number;
  worst: { week: number; gap: number; player: string | null; playerPoints: number } | null;
}

export interface RecapPickup {
  player: string;
  /** The week it was filed under. Week 1 holds the whole offseason. */
  week: number;
  /** What was paid. Null for a free agent, or in a league with no bidding. */
  bid: number | null;
  starts: number;
  points: number;
}

export interface RecapCall {
  week: number;
  started: { name: string; average: number; points: number };
  benched: { name: string; average: number; points: number };
  /** The winning margin, when the call was worth more than it. */
  decidedBy: number | null;
}

export interface RecapTrade {
  /** Milliseconds, when it was proposed. */
  created: number;
  got: HindsightAsset[];
  gave: HindsightAsset[];
  /** Totals for each side at the market's price, on the day and now. */
  then: { got: number; gave: number };
  now: { got: number; gave: number };
}

export interface SeasonRecap {
  season: string;
  rosterId: number;
  key: ManagerKey;
  teamName: string;
  /** Null for a team the platform lists no owner for. */
  managerName: string | null;
  teams: number;
  finish: number;
  madePlayoffs: boolean;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsRank: number;
  schedule: RecapSchedule | null;
  bestWeek: RecapWeek | null;
  bench: RecapBench | null;
  pickup: RecapPickup | null;
  call: RecapCall | null;
  /** The trades that moved furthest for and against the team since they were made. */
  bestTrade: RecapTrade | null;
  worstTrade: RecapTrade | null;
  /**
   * The day prices began, when the team made trades this season before it that
   * could not be priced. Null when every one of its trades was in the running.
   */
  tradesSince: string | null;
}

export interface SeasonRecapInput {
  history: LeagueHistory;
  season: string;
  /** How the finish is decided: the League tab's own switch. */
  mode: StandingsMode;
  /** Every season's moves, or undefined when they were not loaded. */
  transactions: LeagueTransaction[] | undefined;
  /** Trade hindsight's report, or null when prices or moves were not loaded. */
  hindsight: Pick<TradeHindsight, 'trades' | 'since'> | null;
}

/** Scoring weeks a man needs behind him before an average means anything. */
export const MIN_AVERAGE_WEEKS = 3;

/**
 * How much more the benched man had to be averaging, in points. Under a point
 * the two were level, and starting either was nobody's call.
 */
export const MIN_AVERAGE_EDGE = 1;

/**
 * The season to recap: the newest one with a champion, until the next one has
 * played a game. Null while a season is being played.
 */
export function recapSeason(history: LeagueHistory): string | null {
  const played = history.seasons.filter((s) => s.results.length > 0);
  if (played.length === 0) return null;
  const newest = played.reduce((a, b) => (Number(b.season) > Number(a.season) ? b : a));
  return finalStandings(newest, 'points').length > 0 ? newest.season : null;
}

const rankOf = (value: number, all: number[]) => 1 + all.filter((v) => v > value).length;

/** One entry per team in the season, in finishing order. Empty for one with no champion. */
export function seasonRecaps(input: SeasonRecapInput): SeasonRecap[] {
  const { history, mode, transactions, hindsight } = input;
  const season = history.seasons.find((s) => s.season === input.season);
  if (!season) return [];
  const standings = finalStandings(season, mode);
  if (standings.length === 0) return [];

  const nameOf = (id: string) => history.players.get(id)?.name ?? null;
  const schedules = schedulesOf(season);
  const weeks = bestWeeks(season);
  const bench = benchOf(
    history,
    season,
    standings.map((s) => s.rosterId),
  );
  const moves = (transactions ?? []).filter((t) => t.season === season.season && t.succeeded);
  const pickups = bestPickups(season, moves, nameOf);
  const trades = (hindsight?.trades ?? []).filter((t) => t.season === season.season);
  const calls = bestCalls(season, history);
  const scores = standings.map((s) => s.pointsFor);

  return standings.map((s) => {
    const manager = season.managers.get(s.rosterId);
    const { best, worst } = tradesOf(s.rosterId, trades);
    const priced = new Set(trades.map((t) => t.id));
    const unpriced = moves.some(
      (t) => t.type === 'trade' && t.rosterIds.includes(s.rosterId) && !priced.has(t.id),
    );
    return {
      season: season.season,
      rosterId: s.rosterId,
      key: s.key,
      teamName: s.teamName,
      managerName: manager?.userId ? manager.name : null,
      teams: standings.length,
      finish: s.finish,
      madePlayoffs: s.madePlayoffs,
      wins: s.wins,
      losses: s.losses,
      ties: s.ties,
      pointsFor: s.pointsFor,
      pointsRank: rankOf(s.pointsFor, scores),
      schedule: schedules.get(s.rosterId) ?? null,
      bestWeek: weeks.get(s.rosterId) ?? null,
      bench: bench.get(s.rosterId) ?? null,
      pickup: pickups.get(s.rosterId) ?? null,
      call: calls.get(s.rosterId) ?? null,
      bestTrade: best,
      worstTrade: worst,
      tradesSince: hindsight && unpriced ? hindsight.since : null,
    };
  });
}

/** Real wins against the wins the same scores would have earned playing everybody. */
function schedulesOf(season: SeasonHistory): Map<number, RecapSchedule> {
  const byWeek = new Map<number, { rosterId: number; points: number }[]>();
  for (const r of season.results) {
    if (r.week >= season.playoffs.weekStart) continue;
    byWeek.set(r.week, [...(byWeek.get(r.week) ?? []), r]);
  }
  const share = (mine: number, theirs: number) => (mine > theirs ? 1 : mine === theirs ? 0.5 : 0);

  const out = new Map<number, RecapSchedule>();
  for (const [a, b] of fixtures(season)) {
    for (const [mine, theirs] of [
      [a, b],
      [b, a],
    ]) {
      const others = (byWeek.get(mine.week) ?? []).filter((r) => r.rosterId !== mine.rosterId);
      const line = out.get(mine.rosterId) ?? { games: 0, won: 0, expected: 0 };
      line.games += 1;
      line.won += share(mine.points, theirs.points);
      line.expected += others.reduce((sum, o) => sum + share(mine.points, o.points), 0) / others.length;
      out.set(mine.rosterId, line);
    }
  }
  return out;
}

function bestWeeks(season: SeasonHistory): Map<number, RecapWeek> {
  const games = fixtures(season);
  const all = games.flatMap(([a, b]) => [a.points, b.points]);
  const out = new Map<number, RecapWeek>();
  for (const [a, b] of games) {
    for (const [mine, theirs] of [
      [a, b],
      [b, a],
    ]) {
      if ((out.get(mine.rosterId)?.points ?? -Infinity) >= mine.points) continue;
      out.set(mine.rosterId, {
        week: mine.week,
        points: mine.points,
        rank: rankOf(mine.points, all),
        opponent: season.managers.get(theirs.rosterId)?.teamName ?? `Team ${theirs.rosterId}`,
        opponentPoints: theirs.points,
      });
    }
  }
  return out;
}

/**
 * Points left on the bench, by roster.
 *
 * The total is Sleeper's own where it published one for every team, because
 * that is the figure a manager will check it against. This app's own count
 * runs a little low for a team that rostered a man Sleeper has since dropped
 * from its player list: 345 against 365 for one team of the test league's 2025
 * season, which was enough to move its rank. The worst week is the app's own,
 * since Sleeper publishes no weekly figure, and it is left out where the app's
 * season totals do not agree with Sleeper's.
 */
function benchOf(history: LeagueHistory, season: SeasonHistory, rosterIds: number[]) {
  const report = benchPoints({ ...history, seasons: [season] });
  const usable = benchIsUsable(report.fidelity);
  const own = new Map(report.managers.map((m) => [m.userId, m]));
  const managerOf = (rosterId: number) => {
    const userId = season.managers.get(rosterId)?.userId;
    return userId && usable ? own.get(userId) : undefined;
  };

  const published = rosterIds.every((id) => (season.claimed.get(id)?.potential ?? 0) > 0);
  const totals = new Map<number, number>();
  for (const id of rosterIds) {
    const claimed = season.claimed.get(id);
    const total = published && claimed ? claimed.potential - claimed.scored : managerOf(id)?.seasons[0].gap;
    if (total !== undefined) totals.set(id, Math.max(total, 0));
  }

  const all = [...totals.values()];
  return new Map(
    [...totals].map(([id, total]): [number, RecapBench] => {
      const worst = managerOf(id)?.worst;
      return [
        id,
        {
          total,
          rank: 1 + all.filter((t) => t < total).length,
          of: all.length,
          worst:
            worst && worst.gap > 0
              ? {
                  week: worst.week,
                  gap: worst.gap,
                  player: worst.costliest?.name ?? null,
                  playerPoints: worst.costliest?.points ?? 0,
                }
              : null,
        },
      ];
    }),
  );
}

function bestPickups(
  season: SeasonHistory,
  moves: LeagueTransaction[],
  nameOf: (id: string) => string | null,
): Map<number, RecapPickup> {
  // The first time each roster picked each man up. A second pickup after a
  // drop is the same find, so everything after the first one counts.
  const first = new Map<string, { rosterId: number; playerId: string; week: number; bid: number | null }>();
  for (const move of [...moves].sort((a, b) => a.created - b.created)) {
    if (move.type !== 'waiver' && move.type !== 'free_agent') continue;
    for (const [playerId, rosterId] of move.adds) {
      const key = `${rosterId}:${playerId}`;
      if (!first.has(key)) first.set(key, { rosterId, playerId, week: move.week, bid: move.bid });
    }
  }

  const byRoster = new Map<number, WeekLineup[]>();
  for (const week of season.weeks) byRoster.set(week.rosterId, [...(byRoster.get(week.rosterId) ?? []), week]);

  const out = new Map<number, RecapPickup>();
  for (const { rosterId, playerId, week, bid } of first.values()) {
    const player = nameOf(playerId);
    if (!player) continue;
    const started = (byRoster.get(rosterId) ?? []).filter(
      (w) => w.week >= week && w.starterIds.includes(playerId),
    );
    const points = started.reduce((sum, w) => sum + (w.points.get(playerId) ?? 0), 0);
    if (points <= (out.get(rosterId)?.points ?? 0)) continue;
    out.set(rosterId, { player, week, bid, starts: started.length, points });
  }
  return out;
}

/**
 * Each player's average going into each week, over the weeks he scored in.
 *
 * Read from every roster in the league, so a man's weeks on another team
 * count. A zero is left out: a bye, an injury and a real nothing all read the
 * same here, and two of the three say nothing about how he had been playing.
 */
function averagesBefore(season: SeasonHistory): (playerId: string, week: number) => number | null {
  const scored = new Map<string, Map<number, number>>();
  for (const entry of season.weeks) {
    for (const [id, points] of entry.points) {
      if (points === 0) continue;
      const weeks = scored.get(id) ?? new Map<number, number>();
      weeks.set(entry.week, points);
      scored.set(id, weeks);
    }
  }
  return (playerId, week) => {
    const before = [...(scored.get(playerId) ?? [])].filter(([w]) => w < week).map(([, p]) => p);
    if (before.length < MIN_AVERAGE_WEEKS) return null;
    return before.reduce((sum, p) => sum + p, 0) / before.length;
  };
}

function bestCalls(season: SeasonHistory, history: LeagueHistory): Map<number, RecapCall> {
  const average = averagesBefore(season);
  const margin = new Map<string, number>();
  for (const [a, b] of fixtures(season)) {
    margin.set(`${a.week}:${a.rosterId}`, a.points - b.points);
    margin.set(`${b.week}:${b.rosterId}`, b.points - a.points);
  }

  const out = new Map<number, RecapCall>();
  for (const entry of season.weeks) {
    const starters = new Set(entry.starterIds);
    const bench = entry.playerIds.flatMap((id) => {
      const points = entry.points.get(id) ?? 0;
      const player = history.players.get(id);
      const avg = average(id, entry.week);
      // Scored nothing means did not play, so there was no choice to make.
      return starters.has(id) || points <= 0 || !player || avg === null
        ? []
        : [{ name: player.name, position: player.position, average: avg, points }];
    });

    entry.starterIds.forEach((id, i) => {
      const slot = season.startingSlots[i];
      const player = id ? history.players.get(id) : undefined;
      const avg = id ? average(id, entry.week) : null;
      if (!id || !slot || !player || avg === null) return;
      const eligible = slotEligibility(slot);
      // The man a manager going on form would have played instead.
      const sat = bench
        .filter((b) => eligible.includes(b.position) && b.average - avg >= MIN_AVERAGE_EDGE)
        .sort((a, b) => b.average - a.average)[0];
      if (!sat) return;
      const points = entry.points.get(id) ?? 0;
      const worth = points - sat.points;
      if (worth <= 0) return;

      const won = margin.get(`${entry.week}:${entry.rosterId}`) ?? 0;
      const decidedBy = won > 0 && won < worth ? won : null;
      const held = out.get(entry.rosterId);
      if (held) {
        const heldDecided = held.decidedBy !== null;
        if (heldDecided && decidedBy === null) return;
        const heldWorth = held.started.points - held.benched.points;
        if (heldDecided === (decidedBy !== null) && worth <= heldWorth) return;
      }
      out.set(entry.rosterId, {
        week: entry.week,
        started: { name: player.name, average: avg, points },
        benched: { name: sat.name, average: sat.average, points: sat.points },
        decidedBy,
      });
    });
  }
  return out;
}

/**
 * The trades that moved furthest for and against a team since they were made,
 * by trade hindsight's own swing: one side's gain less the other's.
 *
 * Two-sided trades only, since a third side has no single "gave". Left out
 * rather than half counted: a trade with a pick that can no longer be priced,
 * and one with a side that had no price on the day, such as a player for FAAB.
 */
function tradesOf(rosterId: number, trades: HindsightTrade[]) {
  let best: { trade: RecapTrade; swing: number } | null = null;
  let worst: { trade: RecapTrade; swing: number } | null = null;
  for (const t of trades) {
    if (t.sides.length !== 2 || t.partial || t.thenDate === t.nowDate) continue;
    const mine = t.sides.find((s) => s.rosterId === rosterId);
    const other = t.sides.find((s) => s.rosterId !== rosterId);
    if (!mine || !other || mine.then === 0 || other.then === 0) continue;
    const swing = mine.now - mine.then - (other.now - other.then);
    const trade: RecapTrade = {
      created: t.created,
      got: mine.got,
      gave: other.got,
      then: { got: mine.then, gave: other.then },
      now: { got: mine.now, gave: other.now },
    };
    if (swing > (best?.swing ?? 0)) best = { trade, swing };
    if (swing < (worst?.swing ?? 0)) worst = { trade, swing };
  }
  return { best: best?.trade ?? null, worst: worst?.trade ?? null };
}
