import type { LeagueTransaction, SeasonHistory } from '../platforms/types';
import type { ValueHistoryFile } from '../values/valueHistory';
import { fixtures } from './leagueHistory';
import type { KnownDraftOrder } from './picks';

/**
 * Trade hindsight, on the League tab (#158): what each side of a trade got, at
 * the market's price on the day and at its price now.
 *
 * Only possible since the app began keeping FantasyCalc's values
 * (`valueHistory`), on 2026-09-29. FantasyCalc publishes today's prices and
 * nothing earlier, so a trade before the first point has no price "at the
 * time" and is counted, not shown. In the test league that leaves 10 of the
 * season's 42 trades on 2026-12-12; the other 32 were made from March to
 * September.
 *
 * **The market's raw price, not the league's.** The history keeps FantasyCalc's
 * figure at 10 teams and PPR for the league's QB setting. The league-adjusted
 * value shown everywhere else depends on every roster on the day, which the
 * history cannot replay, so the figures here are the market's and say so.
 *
 * **"At the time" is the newest point on or before the day it was proposed.**
 * That is the price the two managers could have seen. Proposed rather than
 * accepted because that is the date the feed keeps, and it barely matters:
 * 41 of the test league's 42 trades this season were accepted within a day,
 * and none took more than three.
 *
 * **A player FantasyCalc stopped listing counts as nothing.** It lists about
 * 400 players a format, down to values near 10. Of the 150 players that fell
 * off the 1QB history between 2026-09-29 and 12-08, none was worth more than
 * 320 at the point before (297 in superflex). A player it began listing after
 * the trade counts as nothing at the time, for the same reason. Kickers and
 * defences are never listed, and neither is FAAB, so those are shown and left
 * out.
 *
 * **A pick is priced by where it is likely to fall.** FantasyCalc prices the
 * next draft's picks as early, middle or late in their round, and the gap is
 * far bigger than a typical player's move: on 2026-12-08 an early 2027 second
 * was worth 2,082 in 1QB and a late one 1,471 (2,180 and 1,541 in superflex),
 * against a median four-week move of 143 in superflex to 2026-11-24
 * (`valueTrend`). Pricing every pick at the round's average would miss the
 * pick that got better because the team it came from got worse. So a pick is
 * placed by its original team's standing at each end: the record going into
 * the week of the trade, and the record now, worst first, as a rookie draft
 * runs. An order the platform already publishes wins at the "now" end. Later
 * seasons, and the next draft before a game is played, take the round's
 * average at both ends, so a pick never moves because of how it was priced.
 *
 * **A pick that has been drafted is left out of both totals.** FantasyCalc
 * lists no picks for a draft already held: every point since 2026-09-29 has
 * 2027 to 2029 and nothing for 2026. When the 2027 picks are dropped has not
 * been seen yet. Following a pick into the player taken with it is not done
 * here, and counting it as nothing would invent a loss, so the trade is marked
 * as partial instead.
 */

export type PickTier = 'early' | 'mid' | 'late';

/**
 * Early, middle or late in a round of `teams` picks: the first third, the
 * last third, or between. A 10-team round splits 3, 3 and 4, and a 12-team
 * round 4, 4 and 4.
 */
export function pickTier(slot: number, teams: number): PickTier {
  if (slot <= teams / 3) return 'early';
  if (slot > (2 * teams) / 3) return 'late';
  return 'mid';
}

/** FantasyCalc's id for a pick: `FP_2027_2` for a 2027 second, `FP_2027_early_1` for an early one. */
export const pickKey = (season: string, round: number, tier: PickTier | null): string =>
  tier ? `FP_${season}_${tier}_${round - 1}` : `FP_${season}_${round}`;

/** Index of the newest point on or before `date`, or −1 when the history starts later. */
export function pointOnOrBefore(dates: string[], date: string): number {
  let found = -1;
  for (let i = 0; i < dates.length && dates[i] <= date; i++) found = i;
  return found;
}

/** Where a pick is placed: its slot in a round of `teams`, and what said so. */
export interface DraftPosition {
  slot: number;
  teams: number;
  from: 'standings' | 'order';
}

/** A point in a league's calendar: a season and a week of it. */
export interface AsOf {
  season: string;
  week: number;
}

/**
 * Worst-first slots from a season's regular-season record through a week:
 * fewest wins first, fewest points for breaking a tie, as a rookie draft
 * order runs. Null when no game had been played by then.
 */
export function standingsSlots(season: SeasonHistory, throughWeek: number): Map<number, number> | null {
  const lines = new Map<number, { wins: number; games: number; pointsFor: number }>();
  for (const [a, b] of fixtures(season)) {
    if (a.week > throughWeek) continue;
    for (const [mine, theirs] of [
      [a, b],
      [b, a],
    ]) {
      const line = lines.get(mine.rosterId) ?? { wins: 0, games: 0, pointsFor: 0 };
      line.games += 1;
      line.pointsFor += mine.points;
      line.wins += mine.points > theirs.points ? 1 : mine.points === theirs.points ? 0.5 : 0;
      lines.set(mine.rosterId, line);
    }
  }
  if (lines.size === 0) return null;
  const pct = (l: { wins: number; games: number }) => l.wins / l.games;
  const order = [...lines]
    .sort(([ra, a], [rb, b]) => pct(a) - pct(b) || a.pointsFor - b.pointsFor || ra - rb)
    .map(([rosterId]) => rosterId);
  return new Map(order.map((rosterId, i) => [rosterId, i + 1]));
}

/**
 * Where a pick from `originalRosterId` falls in `draftSeason`'s draft, as the
 * league stood at a point, or null when nothing placed it yet.
 *
 * A draft is ordered by the season before it. Asked at a week of that season,
 * the record going into the week places it; asked after that season, its
 * whole regular season does; asked before it, nothing does. `now` adds the
 * platform's published order, which beats any record — a league can run a
 * lottery, or seed its playoff teams by finish.
 */
export function draftPosition(
  seasons: SeasonHistory[],
  orders: KnownDraftOrder[],
  draftSeason: string,
  originalRosterId: number,
  asOf: AsOf,
  now: boolean,
): DraftPosition | null {
  if (now) {
    const order = orders.find((o) => o.season === draftSeason);
    const slot = order?.slots.get(originalRosterId);
    if (order && slot !== undefined) return { slot, teams: order.slots.size, from: 'order' };
  }
  const base = String(Number(draftSeason) - 1);
  const season = seasons.find((s) => s.season === base);
  if (!season) return null;
  const regularEnd = season.playoffs.weekStart - 1;
  let through: number;
  if (asOf.season === base) through = Math.min(asOf.week - 1, regularEnd);
  else if (Number(asOf.season) > Number(base)) through = regularEnd;
  else return null;

  const slots = standingsSlots(season, through);
  const slot = slots?.get(originalRosterId);
  if (!slots || slot === undefined) return null;
  return { slot, teams: slots.size, from: 'standings' };
}

export interface HindsightPlayer {
  kind: 'player';
  playerId: string;
  /** FantasyCalc's price then and now; null where it did not list him. */
  then: number | null;
  now: number | null;
}

export interface HindsightPick {
  kind: 'pick';
  season: string;
  round: number;
  originalRosterId: number | null;
  /** Where it was placed at each end; null when priced as the round's average. */
  tierThen: PickTier | null;
  tierNow: PickTier | null;
  then: number | null;
  now: number | null;
  /** In both totals: priced at both ends. A drafted pick is not. */
  counted: boolean;
}

export interface HindsightBudget {
  kind: 'budget';
  amount: number;
}

export type HindsightAsset = HindsightPlayer | HindsightPick | HindsightBudget;

export interface HindsightSide {
  rosterId: number;
  got: HindsightAsset[];
  /** What it got, at the market's price on the day and now. */
  then: number;
  now: number;
}

export interface HindsightTrade {
  id: string;
  season: string;
  week: number;
  /** Milliseconds, when it was proposed. */
  created: number;
  /** The history's points for each end. Equal for a trade newer than the last point. */
  thenDate: string;
  nowDate: string;
  sides: HindsightSide[];
  /** A pick in it could not be priced at both ends and is left out of the totals. */
  partial: boolean;
}

export interface TradeHindsight {
  /** Newest first. */
  trades: HindsightTrade[];
  /** The history's first and newest points. */
  since: string;
  through: string;
  /** Completed trades proposed before the history began, which cannot be priced. */
  before: number;
}

export interface HindsightInput {
  transactions: LeagueTransaction[];
  history: ValueHistoryFile;
  /** The walked seasons, for placing picks by the standings. */
  seasons: SeasonHistory[];
  /** Draft orders the platform publishes, for the "now" end. */
  orders: KnownDraftOrder[];
  /**
   * The season being played and the next week whose games are not all in.
   * Standings "now" run through the week before it.
   */
  now: AsOf;
}

/** The calendar day a transaction was proposed, in UTC like the history's dates. */
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function tradeHindsight(input: HindsightInput): TradeHindsight | null {
  const { history, seasons, orders, now } = input;
  const { dates, players } = history;
  if (dates.length === 0) return null;
  const since = dates[0];
  const last = dates.length - 1;

  const value = (key: string, at: number): number | null => players[key]?.[1][at] ?? null;

  const trades: HindsightTrade[] = [];
  let before = 0;
  for (const t of input.transactions) {
    if (t.type !== 'trade' || !t.succeeded) continue;
    const at = pointOnOrBefore(dates, isoDay(t.created));
    if (at < 0) {
      before += 1;
      continue;
    }
    const asOf: AsOf = { season: t.season, week: t.week };

    const sides = new Map<number, HindsightSide>(
      t.rosterIds.map((rosterId) => [rosterId, { rosterId, got: [], then: 0, now: 0 }]),
    );
    const side = (rosterId: number) => {
      let s = sides.get(rosterId);
      if (!s) sides.set(rosterId, (s = { rosterId, got: [], then: 0, now: 0 }));
      return s;
    };
    let partial = false;

    for (const [playerId, rosterId] of t.adds) {
      const then = value(playerId, at);
      const later = value(playerId, last);
      const s = side(rosterId);
      s.got.push({ kind: 'player', playerId, then, now: later });
      s.then += then ?? 0;
      s.now += later ?? 0;
    }

    for (const pick of t.picks) {
      if (pick.toRosterId === null) continue;
      const tierAt = (when: AsOf, isNow: boolean) => {
        if (pick.originalRosterId === null) return null;
        const pos = draftPosition(seasons, orders, pick.season, pick.originalRosterId, when, isNow);
        return pos ? pickTier(pos.slot, pos.teams) : null;
      };
      let tierThen = tierAt(asOf, false);
      let tierNow = tierAt(now, true);
      let then = tierThen ? value(pickKey(pick.season, pick.round, tierThen), at) : null;
      let later = tierNow ? value(pickKey(pick.season, pick.round, tierNow), last) : null;
      // Placed at both ends and FantasyCalc lists both, or the round's average at both.
      if (then === null || later === null) {
        tierThen = null;
        tierNow = null;
        then = value(pickKey(pick.season, pick.round, null), at);
        later = value(pickKey(pick.season, pick.round, null), last);
      }
      const counted = then !== null && later !== null;
      if (!counted && (then !== null || later !== null)) partial = true;
      const s = side(pick.toRosterId);
      s.got.push({
        kind: 'pick',
        season: pick.season,
        round: pick.round,
        originalRosterId: pick.originalRosterId,
        tierThen,
        tierNow,
        then,
        now: later,
        counted,
      });
      if (counted) {
        s.then += then as number;
        s.now += later as number;
      }
    }

    for (const move of t.budget) {
      side(move.toRosterId).got.push({ kind: 'budget', amount: move.amount });
    }

    trades.push({
      id: t.id,
      season: t.season,
      week: t.week,
      created: t.created,
      thenDate: dates[at],
      nowDate: dates[last],
      sides: [...sides.values()],
      partial,
    });
  }

  trades.sort((a, b) => b.created - a.created);
  return { trades, since, through: dates[last], before };
}
