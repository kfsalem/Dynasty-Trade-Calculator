import { describe, expect, it } from 'vitest';
import {
  draftPosition,
  pickKey,
  pickTier,
  pointOnOrBefore,
  standingsSlots,
  tradeHindsight,
  type HindsightInput,
  type HindsightPick,
  type HindsightPlayer,
} from './tradeHindsight';
import type { LeagueTransaction, SeasonHistory, TeamResult } from '../platforms/types';
import type { ValueHistoryFile } from '../values/valueHistory';

type Game = [rosterA: number, pointsA: number, rosterB: number, pointsB: number];

/** A season of six teams; games[i] is week i + 1. Playoffs start in week 4. */
function season(year: string, games: Game[][]): SeasonHistory {
  const results: TeamResult[] = games.flatMap((week, i) =>
    week.flatMap(([a, pa, b, pb], m) => [
      { week: i + 1, rosterId: a, matchupId: m + 1, points: pa },
      { week: i + 1, rosterId: b, matchupId: m + 1, points: pb },
    ]),
  );
  return {
    leagueId: `L${year}`,
    season: year,
    startingSlots: [],
    managers: new Map(),
    weeks: [],
    claimed: new Map(),
    results,
    playoffs: { weekStart: 4, teams: 2, roundType: 0, winners: [], losers: [] },
  };
}

// Worst first after week 1: 6, 5, 4, 1, 2, 3 (three 0-1 teams, then three 1-0).
// Week 2 leaves everyone 1-1. Week 3 sinks roster 1 and lifts roster 6, so
// after it: 1, 5, 4 at 1-2 (190, 231, 240 for), then 6, 2, 3 at 2-1. In a round
// of six, slots 1-2 are early, 3-4 middle and 5-6 late. Week 4 is a playoff week.
const GAMES: Game[][] = [
  [[1, 100, 4, 90], [2, 110, 5, 80], [3, 120, 6, 70]],
  [[1, 50, 4, 60], [2, 60, 5, 61], [3, 70, 6, 75]],
  [[1, 40, 6, 90], [2, 100, 5, 90], [3, 100, 4, 90]],
  [[1, 200, 2, 0]],
];

const DATES = ['2026-09-29', '2026-10-06', '2026-10-13'];

const history = (players: ValueHistoryFile['players']): ValueHistoryFile => ({
  generatedAt: '',
  numQbs: 1,
  source: 'test',
  dates: DATES,
  players,
});

const day = (date: string) => Date.parse(`${date}T15:00:00Z`);

function trade(over: Partial<LeagueTransaction> & { created: number }): LeagueTransaction {
  return {
    id: `t${over.created}`,
    season: '2026',
    week: 3,
    type: 'trade',
    succeeded: true,
    rosterIds: [1, 2],
    adds: new Map(),
    drops: new Map(),
    picks: [],
    budget: [],
    bid: null,
    ...over,
  };
}

function input(transactions: LeagueTransaction[], players: ValueHistoryFile['players']): HindsightInput {
  return {
    transactions,
    history: history(players),
    seasons: [season('2026', GAMES)],
    orders: [],
    now: { season: '2026', week: 4 },
  };
}

describe('pickTier', () => {
  it('splits a 10-team round 3, 3 and 4, and a 12-team round 4, 4 and 4', () => {
    const ten = Array.from({ length: 10 }, (_, i) => pickTier(i + 1, 10));
    expect(ten.join(' ')).toBe('early early early mid mid mid late late late late');
    const twelve = Array.from({ length: 12 }, (_, i) => pickTier(i + 1, 12));
    expect(twelve.filter((t) => t === 'early')).toHaveLength(4);
    expect(twelve.filter((t) => t === 'late')).toHaveLength(4);
  });
});

describe('pickKey', () => {
  it("spells FantasyCalc's ids, whose tiered rounds count from zero", () => {
    expect(pickKey('2027', 2, null)).toBe('FP_2027_2');
    expect(pickKey('2027', 2, 'early')).toBe('FP_2027_early_1');
    expect(pickKey('2027', 1, 'late')).toBe('FP_2027_late_0');
  });
});

describe('pointOnOrBefore', () => {
  it('takes the newest point not after the day, and −1 before the first', () => {
    expect(pointOnOrBefore(DATES, '2026-10-06')).toBe(1);
    expect(pointOnOrBefore(DATES, '2026-10-12')).toBe(1);
    expect(pointOnOrBefore(DATES, '2026-12-01')).toBe(2);
    expect(pointOnOrBefore(DATES, '2026-09-28')).toBe(-1);
  });
});

describe('standingsSlots', () => {
  it('orders worst first by record, with fewer points for breaking a tie', () => {
    // After week 1: 4, 5 and 6 are 0-1; 6 scored least.
    expect([...standingsSlots(season('2026', GAMES), 1)!]).toEqual([
      [6, 1], [5, 2], [4, 3], [1, 4], [2, 5], [3, 6],
    ]);
    // After week 2 everyone is 1-1: 5 scored 141, 6 145, and 1 and 4 both 150,
    // which the roster id settles.
    expect([...standingsSlots(season('2026', GAMES), 2)!]).toEqual([
      [5, 1], [6, 2], [1, 3], [4, 4], [2, 5], [3, 6],
    ]);
  });

  it('reads the regular season only, and nothing before a game is played', () => {
    const all = standingsSlots(season('2026', GAMES), 99)!;
    expect(all.size).toBe(6);
    // Week 4's 200-0 is a playoff game and moves nobody.
    expect(all.get(2)).toBe(standingsSlots(season('2026', GAMES), 3)!.get(2));
    expect(standingsSlots(season('2026', GAMES), 0)).toBeNull();
  });
});

describe('draftPosition', () => {
  const seasons = [season('2026', GAMES)];

  it("places a pick by the record going into the trade's week", () => {
    expect(draftPosition(seasons, [], '2027', 6, { season: '2026', week: 2 }, false)).toEqual({
      slot: 1,
      teams: 6,
      from: 'standings',
    });
  });

  it('places nothing before a game, nor a draft two seasons out', () => {
    expect(draftPosition(seasons, [], '2027', 6, { season: '2026', week: 1 }, false)).toBeNull();
    expect(draftPosition(seasons, [], '2028', 6, { season: '2026', week: 3 }, false)).toBeNull();
  });

  it('uses the whole regular season once that season is over', () => {
    const full = draftPosition(seasons, [], '2027', 6, { season: '2027', week: 1 }, false);
    expect(full?.slot).toBe(standingsSlots(seasons[0], 3)!.get(6));
  });

  it('prefers a published order, but only for now', () => {
    const orders = [{ season: '2027', slots: new Map([[6, 6]]), snake: false }];
    expect(draftPosition(seasons, orders, '2027', 6, { season: '2026', week: 4 }, true)).toEqual({
      slot: 6,
      teams: 1,
      from: 'order',
    });
    expect(draftPosition(seasons, orders, '2027', 6, { season: '2026', week: 2 }, false)?.from).toBe(
      'standings',
    );
  });
});

describe('tradeHindsight (#158)', () => {
  const PLAYERS: ValueHistoryFile['players'] = {
    a: ['WR', [1000, 1200, 1500], [0, 0, 0]],
    b: ['RB', [2000, 1800, 1700], [0, 0, 0]],
    gone: ['TE', [300, 250, null], [0, 0, 0]],
    FP_2027_1: ['PICK', [3000, 3000, 3000], [0, 0, 0]],
    FP_2027_early_0: ['PICK', [5000, 5000, 5100], [0, 0, 0]],
    FP_2027_mid_0: ['PICK', [3300, 3300, 3300], [0, 0, 0]],
    FP_2027_late_0: ['PICK', [2500, 2500, 2500], [0, 0, 0]],
    FP_2028_1: ['PICK', [2200, 2250, 2300], [0, 0, 0]],
  };

  it('prices each side on the day and at the newest point, newest trade first', () => {
    const report = tradeHindsight(
      input(
        [
          trade({ created: day('2026-10-01'), week: 2, adds: new Map([['a', 1], ['b', 2]]) }),
          trade({ created: day('2026-10-07'), week: 3, adds: new Map([['b', 1], ['a', 2]]) }),
        ],
        PLAYERS,
      ),
    )!;
    expect(report.trades.map((t) => t.thenDate)).toEqual(['2026-10-06', '2026-09-29']);
    const oldest = report.trades[1];
    expect(oldest.sides.map((s) => [s.rosterId, s.then, s.now])).toEqual([
      [1, 1000, 1500],
      [2, 2000, 1700],
    ]);
    expect(report.through).toBe('2026-10-13');
    expect(oldest.nowDate).toBe('2026-10-13');
  });

  it('counts trades before the history began, and skips failed ones and other moves', () => {
    const report = tradeHindsight(
      input(
        [
          trade({ created: day('2026-09-01'), week: 1 }),
          trade({ created: day('2026-08-01'), week: 1 }),
          trade({ created: day('2026-10-01'), succeeded: false }),
          trade({ created: day('2026-10-01'), type: 'waiver' }),
        ],
        PLAYERS,
      ),
    )!;
    expect(report.trades).toHaveLength(0);
    expect(report.before).toBe(2);
    expect(report.since).toBe('2026-09-29');
  });

  it('counts a player FantasyCalc stopped listing as nothing, and keeps him on the list', () => {
    const report = tradeHindsight(
      input([trade({ created: day('2026-10-01'), adds: new Map([['gone', 1]]) })], PLAYERS),
    )!;
    const [side] = report.trades[0].sides;
    expect(side.got[0]).toEqual({ kind: 'player', playerId: 'gone', then: 300, now: null });
    expect([side.then, side.now]).toEqual([300, 0]);
    expect(report.trades[0].partial).toBe(false);
  });

  it("places a next-year pick by its original team's record at each end", () => {
    // All three traded going into week 2, so placed by week 1's results.
    const pick = (originalRosterId: number) => ({
      season: '2027', round: 1, originalRosterId, fromRosterId: 2, toRosterId: 1,
    });
    const report = tradeHindsight(
      input(
        [
          trade({ created: day('2026-10-01'), week: 2, picks: [pick(3)] }),
          trade({ created: day('2026-10-02'), week: 2, picks: [pick(1)] }),
          trade({ created: day('2026-10-03'), week: 2, picks: [pick(6)] }),
        ],
        PLAYERS,
      ),
    )!;
    const [six, one, three] = report.trades.map((t) => t.sides[0].got[0] as HindsightPick);
    // Roster 3 was the best team then and is now: late both times.
    expect([three.tierThen, three.tierNow, three.then, three.now, three.counted]).toEqual([
      'late', 'late', 2500, 2500, true,
    ]);
    // Roster 1 went from fourth-worst to worst: a middle first became an early one.
    expect([one.tierThen, one.tierNow, one.then, one.now]).toEqual(['mid', 'early', 3300, 5100]);
    expect(report.trades[1].sides[0].now - report.trades[1].sides[0].then).toBe(1800);
    // Roster 6 went the other way.
    expect([six.tierThen, six.tierNow, six.then, six.now]).toEqual(['early', 'mid', 5000, 3300]);
  });

  it("prices a pick at the round's average at both ends when one end cannot place it", () => {
    const report = tradeHindsight(
      input(
        [
          // Week 1: no game played yet, so nothing placed it at the time.
          trade({
            created: day('2026-10-01'),
            week: 1,
            picks: [{ season: '2027', round: 1, originalRosterId: 6, fromRosterId: 2, toRosterId: 1 }],
          }),
          // Two drafts out: FantasyCalc has only the average.
          trade({
            created: day('2026-10-02'),
            week: 3,
            picks: [{ season: '2028', round: 1, originalRosterId: 6, fromRosterId: 2, toRosterId: 1 }],
          }),
        ],
        PLAYERS,
      ),
    )!;
    const [later, unplaced] = report.trades.map((t) => t.sides[0].got[0] as HindsightPick);
    expect([unplaced.tierThen, unplaced.tierNow, unplaced.then, unplaced.now]).toEqual([
      null, null, 3000, 3000,
    ]);
    expect([later.tierThen, later.tierNow, later.then, later.now]).toEqual([null, null, 2200, 2300]);
  });

  it('leaves a drafted pick out of both totals and marks the trade partial', () => {
    const drafted: ValueHistoryFile['players'] = {
      ...PLAYERS,
      FP_2027_1: ['PICK', [3000, 3000, null], [0, 0, null]],
      FP_2027_early_0: ['PICK', [5000, 5000, null], [0, 0, null]],
      FP_2027_mid_0: ['PICK', [3300, 3300, null], [0, 0, null]],
      FP_2027_late_0: ['PICK', [2500, 2500, null], [0, 0, null]],
    };
    const report = tradeHindsight(
      input(
        [
          trade({
            created: day('2026-10-01'),
            week: 2,
            adds: new Map([['a', 1]]),
            picks: [{ season: '2027', round: 1, originalRosterId: 6, fromRosterId: 1, toRosterId: 2 }],
          }),
        ],
        drafted,
      ),
    )!;
    const t = report.trades[0];
    expect(t.partial).toBe(true);
    const pick = t.sides[1].got[0] as HindsightPick;
    expect([pick.counted, pick.then, pick.now]).toEqual([false, 3000, null]);
    expect([t.sides[1].then, t.sides[1].now]).toEqual([0, 0]);
  });

  it('lists FAAB with the side that received it, unpriced, and keeps every side of a three-way', () => {
    const report = tradeHindsight(
      input(
        [
          trade({
            created: day('2026-10-01'),
            rosterIds: [1, 2, 3],
            adds: new Map([['a', 1], ['b', 2]]),
            budget: [{ amount: 25, fromRosterId: 1, toRosterId: 3 }],
          }),
        ],
        PLAYERS,
      ),
    )!;
    const sides = report.trades[0].sides;
    expect(sides.map((s) => s.rosterId)).toEqual([1, 2, 3]);
    expect(sides[2].got).toEqual([{ kind: 'budget', amount: 25 }]);
    expect([sides[2].then, sides[2].now]).toEqual([0, 0]);
    expect((sides[0].got[0] as HindsightPlayer).playerId).toBe('a');
  });

  it('is null for an empty history', () => {
    expect(tradeHindsight({ ...input([], {}), history: { ...history({}), dates: [] } })).toBeNull();
  });
});
