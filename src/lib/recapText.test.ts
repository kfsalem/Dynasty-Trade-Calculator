import { describe, expect, it } from 'vitest';
import type { SeasonRecap } from '../engine/seasonRecap';
import { postText } from './postText';
import { recapLines } from './recapText';

const RECAP: SeasonRecap = {
  season: '2026',
  rosterId: 1,
  key: 'u1',
  teamName: 'Gridiron Gang',
  managerName: 'al',
  teams: 10,
  finish: 1,
  madePlayoffs: true,
  wins: 10,
  losses: 4,
  ties: 0,
  pointsFor: 1935.9,
  pointsRank: 7,
  schedule: { games: 14, won: 10, expected: 6.7 },
  bestWeek: { week: 3, points: 173.48, rank: 20, opponent: 'Cy FC', opponentPoints: 113.84 },
  bench: { total: 426.1, rank: 10, of: 10, worst: { week: 9, gap: 60.82, player: 'Jo Arm', playerPoints: 45.18 } },
  pickup: { player: 'Ann Runner', week: 3, bid: null, starts: 1, points: 26.4 },
  call: {
    week: 13,
    started: { name: 'Bo Catcher', average: 11.8, points: 37.9 },
    benched: { name: 'Di Deep', average: 12.8, points: 3.9 },
    decidedBy: 3.0999999999999943,
  },
  bestTrade: {
    created: Date.UTC(2026, 10, 25),
    got: [
      { kind: 'player', playerId: 'p1', then: 1, now: 1 },
      { kind: 'pick', season: '2027', round: 2, originalRosterId: 1, tierThen: null, tierNow: null, then: 1, now: 1, counted: true },
    ],
    gave: [{ kind: 'budget', amount: 5 }],
    then: { got: 2892, gave: 3078 },
    now: { got: 3314, gave: 2793 },
  },
  worstTrade: null,
  tradesSince: '2026-09-29',
};

const nameOf = (id: string) => (id === 'p1' ? 'Ed Swift' : null);
const lines = (over: Partial<SeasonRecap> = {}) => recapLines({ ...RECAP, ...over }, 'The League', nameOf);
const item = (label: string, over: Partial<SeasonRecap> = {}) =>
  lines(over).items.find((i) => i.label.startsWith(label))?.text;

describe('recapLines', () => {
  it('writes the whole post, with the answer first', () => {
    expect(postText(lines(), 'https://x.test/?l=9')).toBe(
      [
        'Gridiron Gang · al · The League · 2026',
        '',
        '2026 champion, at 10–4.',
        '',
        'Points scored: 1,935.90, the 7th most of 10 teams.',
        'Luck with the schedule: About 3 wins lucky. Playing every team every week, those scores would have won about 7 of 14.',
        'Best week: 173.48 in week 3, and beat Cy FC (113.84).',
        'Best lineup call: Started Bo Catcher over Di Deep in week 13: 37.90 to 3.90, in a win by 3.10. Di Deep had been averaging more, 12.8 to 11.8.',
        'Best pickup: Ann Runner, picked up in week 3. 26.40 points in 1 start.',
        'Trade that aged best since Sep 29: Got Ed Swift and a 2027 2nd for $5 of FAAB on Nov 25. What came in is now worth 19% more than what went out. On the day it was worth 6% less.',
        'Left on the bench: 426.10 points, the most of 10 teams. The worst week was week 9, 60.82 short with Jo Arm benched for 45.18.',
        '',
        'Equalace: https://x.test/?l=9',
      ].join('\n'),
    );
  });

  it('says how the season ended for everyone else', () => {
    expect(lines({ finish: 2 }).headline).toBe('Lost the 2026 final, at 10–4.');
    expect(lines({ finish: 3 }).headline).toBe('Finished 3rd of 10, at 10–4.');
    expect(lines({ finish: 8, madePlayoffs: false }).headline).toBe('Missed the playoffs: 8th of 10, at 10–4.');
  });

  it('calls bad luck bad, and level luck neither', () => {
    expect(item('Luck', { schedule: { games: 14, won: 5, expected: 7.9 } })).toBe(
      'About 3 wins unlucky. Playing every team every week, those scores would have won about 8 of 14.',
    );
    expect(item('Luck', { schedule: { games: 14, won: 7, expected: 7.4 } })).toMatch(/^Neither good nor bad/);
  });

  it('says a claim cost what it cost, and files the offseason before week 2', () => {
    const pickup = { player: 'Ann Runner', week: 1, bid: 61, starts: 13, points: 244.8 };
    expect(item('Best pickup', { pickup })).toBe(
      'Ann Runner, claimed for $61 before week 2. 244.80 points in 13 starts.',
    );
    expect(item('Best pickup', { pickup: { ...pickup, week: 4, bid: 0 } })).toMatch(/claimed for \$0 in week 4/);
  });

  it('drops a trade that has not moved, and every line with nothing behind it', () => {
    const still = { ...RECAP.bestTrade!, now: RECAP.bestTrade!.then };
    expect(item('Trade', { bestTrade: still })).toBeUndefined();
    const bare = lines({ schedule: null, bestWeek: null, bench: null, pickup: null, call: null, bestTrade: null });
    expect(bare.items.map((i) => i.label)).toEqual(['Points scored']);
  });

  it('counts picks of the same round together', () => {
    const second = RECAP.bestTrade!.got[1];
    expect(item('Trade', { bestTrade: { ...RECAP.bestTrade!, got: [second, second] } })).toMatch(
      /^Got two 2027 2nds for /,
    );
  });

  it('names a top-five week as one', () => {
    const bestWeek = { ...RECAP.bestWeek!, rank: 2, opponentPoints: 180 };
    expect(item('Best week', { bestWeek })).toBe(
      '173.48 in week 3, and still lost to Cy FC (180.00). It was the 2nd highest score in the league all season.',
    );
  });
});
