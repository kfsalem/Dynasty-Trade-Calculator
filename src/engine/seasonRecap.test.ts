import { describe, expect, it } from 'vitest';
import type {
  HistoryPlayer,
  LeagueHistory,
  LeagueTransaction,
  SeasonHistory,
  WeekLineup,
} from '../platforms/types';
import type { Position } from '../types';
import { recapSeason, seasonRecaps, type SeasonRecapInput } from './seasonRecap';
import type { HindsightTrade } from './tradeHindsight';

/*
  Four teams, five regular-season weeks, then a two-team final in week 6.
  Weekly scores by roster; 1 plays 2 and 3 plays 4 every week.
*/
const SCORES: Record<number, number[]> = {
  1: [100, 100, 100, 100, 100],
  2: [90, 90, 90, 90, 90],
  3: [120, 120, 120, 120, 150],
  4: [130, 110, 110, 110, 110],
};

const PLAYERS: [string, string, Position][] = [
  ['qb', 'Quinn Starter', 'QB'],
  ['rb', 'Rory Back', 'RB'],
  ['wr', 'Wes Wideout', 'WR'],
];

function season(over: Partial<SeasonHistory> = {}): SeasonHistory {
  const pairs: [number, number][] = [
    [1, 2],
    [3, 4],
  ];
  return {
    leagueId: 'L2025',
    season: '2025',
    startingSlots: ['QB', 'FLEX'],
    managers: new Map(
      [1, 2, 3, 4].map((id) => [id, { userId: `u${id}`, name: `M${id}`, teamName: `T${id}` }]),
    ),
    weeks: [],
    claimed: new Map(),
    results: [
      ...[1, 2, 3, 4, 5].flatMap((week) =>
        pairs.flatMap((pair, m) =>
          pair.map((rosterId) => ({ week, rosterId, matchupId: m + 1, points: SCORES[rosterId][week - 1] })),
        ),
      ),
      { week: 6, rosterId: 1, matchupId: 1, points: 300 },
      { week: 6, rosterId: 3, matchupId: 1, points: 100 },
    ],
    playoffs: {
      weekStart: 6,
      teams: 2,
      roundType: 0,
      winners: [{ round: 1, match: 1, teams: [1, 3], winner: 1, loser: 3, placement: 1 }],
      losers: [],
    },
    ...over,
  };
}

const history = (seasons: SeasonHistory[]): LeagueHistory => ({
  seasons,
  players: new Map<string, HistoryPlayer>(PLAYERS.map(([id, name, position]) => [id, { name, position }])),
  truncated: false,
});

const recaps = (s: SeasonHistory, over: Partial<SeasonRecapInput> = {}) =>
  seasonRecaps({
    history: history([s]),
    season: s.season,
    mode: 'points',
    transactions: [],
    hindsight: null,
    ...over,
  });
const forRoster = (rosterId: number, ...args: Parameters<typeof recaps>) =>
  recaps(...args).find((r) => r.rosterId === rosterId)!;

/** Roster 1's week: the QB and FLEX set, and what everyone on the roster scored. */
const lineup = (week: number, flex: string, points: Record<string, number>): WeekLineup => ({
  week,
  rosterId: 1,
  starterIds: ['qb', flex],
  playerIds: Object.keys(points),
  points: new Map(Object.entries(points)),
});

const move = (over: Partial<LeagueTransaction>): LeagueTransaction => ({
  id: 'm',
  season: '2025',
  week: 2,
  type: 'free_agent',
  succeeded: true,
  created: 1,
  rosterIds: [1],
  adds: new Map(),
  drops: new Map(),
  picks: [],
  budget: [],
  bid: null,
  ...over,
});

describe('recapSeason', () => {
  it('is the newest season once it has a champion', () => {
    expect(recapSeason(history([season()]))).toBe('2025');
  });

  it('is nothing while a newer season is being played, and nothing before its final', () => {
    const next = season({ season: '2026', playoffs: { ...season().playoffs, winners: [] } });
    expect(recapSeason(history([next, season()]))).toBeNull();
  });

  it('keeps last season until the next one has played', () => {
    const next = season({ season: '2026', results: [], playoffs: { ...season().playoffs, winners: [] } });
    expect(recapSeason(history([next, season()]))).toBe('2025');
  });
});

describe('seasonRecaps', () => {
  it('lists every team in finishing order, with regular-season records only', () => {
    expect(recaps(season()).map((r) => [r.finish, r.teamName, r.wins, r.losses, r.pointsRank])).toEqual([
      [1, 'T1', 5, 0, 3],
      [2, 'T3', 4, 1, 1],
      [3, 'T4', 1, 4, 2],
      [4, 'T2', 0, 5, 4],
    ]);
  });

  it('sets the wins a team got against the ones its scores earned', () => {
    // Beats one of three others every week, so a third of a win a week.
    const { schedule } = forRoster(1, season());
    expect(schedule!.won).toBe(5);
    expect(schedule!.expected).toBeCloseTo(5 / 3);
  });

  it('takes the best week from the regular season, ranked in the league', () => {
    expect(forRoster(1, season()).bestWeek).toMatchObject({ week: 1, points: 100, opponentPoints: 90 });
    expect(forRoster(3, season()).bestWeek).toMatchObject({ week: 5, points: 150, rank: 1, opponent: 'T4' });
  });

  describe('the best lineup call', () => {
    const early = [1, 2, 3].map((w) => lineup(w, 'wr', { qb: 20, rb: 8, wr: 15 }));

    it('is a man started over one averaging more, who outscored him', () => {
      const weeks = [...early, lineup(4, 'rb', { qb: 20, rb: 30, wr: 5 })];
      expect(forRoster(1, season({ weeks })).call).toEqual({
        week: 4,
        started: { name: 'Rory Back', average: 8, points: 30 },
        benched: { name: 'Wes Wideout', average: 15, points: 5 },
        // 25 points better in a 10-point win.
        decidedBy: 10,
      });
    });

    it('is not a start anybody would have made, nor one that failed', () => {
      const obvious = [...early, lineup(4, 'wr', { qb: 20, rb: 5, wr: 30 })];
      expect(forRoster(1, season({ weeks: obvious })).call).toBeNull();
      const failed = [...early, lineup(4, 'rb', { qb: 20, rb: 5, wr: 30 })];
      expect(forRoster(1, season({ weeks: failed })).call).toBeNull();
    });

    it('needs the benched man to have played, and a point between the averages', () => {
      const out = [...early, lineup(4, 'rb', { qb: 20, rb: 30, wr: 0 })];
      expect(forRoster(1, season({ weeks: out })).call).toBeNull();
      const level = [1, 2, 3].map((w) => lineup(w, 'wr', { qb: 20, rb: 14.5, wr: 15 }));
      const close = [...level, lineup(4, 'rb', { qb: 20, rb: 30, wr: 5 })];
      expect(forRoster(1, season({ weeks: close })).call).toBeNull();
    });

    it('puts a call that decided a win ahead of a bigger one that did not', () => {
      const results = season().results.map((r) =>
        // Week 5 becomes a loss, so nothing in it decided a win.
        r.week === 5 && r.rosterId === 2 ? { ...r, points: 200 } : r,
      );
      const weeks = [
        ...early,
        lineup(4, 'rb', { qb: 20, rb: 17, wr: 5 }),
        lineup(5, 'rb', { qb: 20, rb: 60, wr: 5 }),
      ];
      expect(forRoster(1, season({ weeks, results })).call).toMatchObject({ week: 4, decidedBy: 10 });
    });
  });

  describe('the best pickup', () => {
    const weeks = [
      lineup(1, 'wr', { qb: 20, wr: 40 }),
      lineup(2, 'wr', { qb: 20, wr: 10, rb: 30 }),
      lineup(3, 'rb', { qb: 20, wr: 10, rb: 12 }),
      lineup(4, 'rb', { qb: 20, wr: 10, rb: 14 }),
    ];

    it('counts points in the new lineup only, from the claim on', () => {
      const claim = move({ type: 'waiver', bid: 7, adds: new Map([['rb', 1]]) });
      expect(forRoster(1, season({ weeks }), { transactions: [claim] }).pickup).toEqual({
        player: 'Rory Back',
        week: 2,
        bid: 7,
        starts: 2,
        points: 26,
      });
    });

    it('ignores a losing bid, a trade and another season', () => {
      const adds = new Map([['rb', 1]]);
      const transactions = [
        move({ type: 'waiver', succeeded: false, bid: 9, adds }),
        move({ type: 'trade', adds }),
        move({ season: '2024', adds }),
      ];
      expect(forRoster(1, season({ weeks }), { transactions }).pickup).toBeNull();
    });
  });

  describe('points left on the bench', () => {
    const weeks = [
      lineup(1, 'wr', { qb: 20, rb: 30, wr: 10 }),
      lineup(2, 'wr', { qb: 20, rb: 12, wr: 10 }),
    ];

    it("is Sleeper's own total and rank, with this app's worst week", () => {
      const claimed = new Map([
        [1, { scored: 60, potential: 82 }],
        [2, { scored: 60, potential: 100 }],
        [3, { scored: 60, potential: 70 }],
        [4, { scored: 60, potential: 70 }],
      ]);
      const bench = (id: number) => forRoster(id, season({ weeks, claimed })).bench;
      expect(bench(1)).toEqual({
        total: 22,
        rank: 3,
        of: 4,
        worst: { week: 1, gap: 20, player: 'Rory Back', playerPoints: 30 },
      });
      expect(bench(2)).toEqual({ total: 40, rank: 4, of: 4, worst: null });
    });

    it('is counted here when Sleeper published none', () => {
      expect(forRoster(1, season({ weeks })).bench).toMatchObject({ total: 22, rank: 1, of: 1 });
      expect(forRoster(2, season({ weeks })).bench).toBeNull();
    });
  });

  describe('trades', () => {
    const trade = (id: string, [a, b]: [[number, number], [number, number]], over = {}): HindsightTrade => ({
      id,
      season: '2025',
      week: 4,
      created: 1,
      thenDate: '2025-10-01',
      nowDate: '2025-12-30',
      sides: [
        { rosterId: 1, got: [{ kind: 'player', playerId: id, then: a[0], now: a[1] }], then: a[0], now: a[1] },
        { rosterId: 2, got: [], then: b[0], now: b[1] },
      ],
      partial: false,
      ...over,
    });

    it('names the one that moved furthest each way, from each side', () => {
      const hindsight = {
        since: '2025-09-29',
        trades: [
          trade('small', [[100, 120], [100, 100]]),
          trade('good', [[100, 200], [100, 90]]),
          trade('bad', [[100, 50], [100, 100]]),
        ],
      };
      const mine = forRoster(1, season(), { hindsight });
      expect(mine.bestTrade!.now).toEqual({ got: 200, gave: 90 });
      expect(mine.worstTrade!.now).toEqual({ got: 50, gave: 100 });
      const theirs = forRoster(2, season(), { hindsight });
      expect(theirs.bestTrade!.now).toEqual({ got: 100, gave: 50 });
      expect(theirs.worstTrade!.now).toEqual({ got: 90, gave: 200 });
      expect(forRoster(3, season(), { hindsight }).bestTrade).toBeNull();
    });

    it('leaves out one it cannot price on both sides', () => {
      const hindsight = {
        since: '2025-09-29',
        trades: [
          trade('drafted', [[100, 200], [100, 90]], { partial: true }),
          trade('for FAAB', [[100, 200], [0, 0]]),
        ],
      };
      expect(forRoster(1, season(), { hindsight }).bestTrade).toBeNull();
    });

    it('says since when, only for a team with trades from before', () => {
      const hindsight = { since: '2025-09-29', trades: [] };
      const transactions = [move({ type: 'trade', rosterIds: [1, 2] })];
      expect(forRoster(1, season(), { hindsight, transactions }).tradesSince).toBe('2025-09-29');
      expect(forRoster(3, season(), { hindsight, transactions }).tradesSince).toBeNull();
    });
  });
});
