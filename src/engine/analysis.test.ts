import { describe, expect, it } from 'vitest';
import {
  ANNUAL_DECAY,
  HORIZON_YEARS,
  SKILL_POSITIONS,
  analyzeTeam,
  contentionProfile,
  futureScore,
  leagueContention,
  positionalStarterValue,
  retention,
} from './analysis';
import { summarizeRoster, type RosterSummary } from './rosterValue';
import type { LineupSlot, Player, PlayerValue, Position, Roster } from '../types';
import { makeLeague, makePlayer, makeRoster, makeSettings, makeValue } from './testFixtures';

const SLOTS: LineupSlot[] = ['QB', 'RB', 'WR'];
const settings = makeSettings(SLOTS);

/**
 * Four teams spanning the quadrant space: strong/weak now crossed with
 * young/old. Ages are 23 (before every cliff) and 31 (past QB, RB and WR).
 */
function world() {
  const players = new Map<string, Player>();
  const values = new Map<string, PlayerValue>();
  const rosters: Roster[] = [];

  const build = (id: number, value: number, age: number) => {
    const ids: string[] = [];
    (['QB', 'RB', 'WR'] as Position[]).forEach((position) => {
      const pid = `t${id}_${position}`;
      players.set(pid, makePlayer(pid, position, age));
      values.set(pid, makeValue(pid, value));
      ids.push(pid);
    });
    rosters.push(makeRoster(id, ids));
  };

  build(1, 3000, 23); // strong + young
  build(2, 3000, 31); // strong + old
  build(3, 2500, 23); // weaker + young
  build(4, 1000, 31); // weak + old

  const league = makeLeague(rosters, settings);
  const summaries: RosterSummary[] = rosters.map((r) =>
    summarizeRoster(r, players, values, settings),
  );

  return { league, players, values, summaries };
}

describe('contention quadrant', () => {
  /**
   * Four teams whose *absolute* future scores fall in the same order as their
   * present ones, because the value spread between rosters is wider than the
   * age spread. Judging the future axis on absolute score collapses this league
   * into juggernauts and danger-zone teams with nothing in between — which is
   * exactly what happened on a real 10-team league.
   */
  function skewed() {
    const players = new Map<string, Player>();
    const values = new Map<string, PlayerValue>();
    const rosters: Roster[] = [];
    const slots: LineupSlot[] = ['WR', 'WR', 'WR'];
    const wrSettings = makeSettings(slots, { teamCount: 4 });

    // Age 23 survives the horizon intact; age 28 is three years past the WR
    // cliff by then and keeps about 55%.
    const build = (id: number, total: number, age: number) => {
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const pid = `s${id}_${i}`;
        players.set(pid, makePlayer(pid, 'WR', age));
        values.set(pid, makeValue(pid, total / 3));
        ids.push(pid);
      }
      rosters.push(makeRoster(id, ids));
    };

    build(1, 10000, 23); // strong, young
    build(2, 8000, 28); // strong, old
    build(3, 3000, 23); // weak, young
    build(4, 2500, 28); // weak, old

    const summaries = rosters.map((r) => summarizeRoster(r, players, values, wrSettings));
    return { summaries, settings: wrSettings };
  }

  it('separates young from old rather than ranking strength twice', () => {
    const { summaries, settings: wrSettings } = skewed();
    const quadrant = (rosterId: number) =>
      contentionProfile(
        summaries.find((s) => s.rosterId === rosterId) as RosterSummary,
        summaries,
        wrSettings,
      ).quadrant;

    expect(quadrant(1)).toBe('juggernaut');
    expect(quadrant(2)).toBe('win_now');
    expect(quadrant(3)).toBe('rebuilding');
    expect(quadrant(4)).toBe('danger');
  });

  it('reports the share of value that survives the horizon', () => {
    const { summaries, settings: wrSettings } = skewed();
    const young = contentionProfile(
      summaries.find((s) => s.rosterId === 1) as RosterSummary,
      summaries,
      wrSettings,
    );
    const old = contentionProfile(
      summaries.find((s) => s.rosterId === 2) as RosterSummary,
      summaries,
      wrSettings,
    );

    // Projected values are rounded to whole points, so the ratio is only
    // meaningful to about three decimals.
    expect(young.retainedShare).toBeCloseTo(1, 3);
    expect(old.retainedShare).toBeCloseTo(0.82 ** 3, 3);
  });

  /**
   * Two rosters the dynasty scale cannot tell apart, and the win-now scale
   * calls opposites.
   *
   * Identical dynasty value at every slot — 3,000 a man, so their asset totals
   * match to the point. One roster is aging starters whose redraft price is
   * *above* their dynasty price; the other is prospects whose redraft price is
   * near zero. This is the real league's Mike Evans and Travis Hunter, reduced
   * until nothing else can explain a difference in the answer.
   */
  function horizons() {
    const players = new Map<string, Player>();
    const values = new Map<string, PlayerValue>();
    const rosters: Roster[] = [];
    const twoTeams = makeSettings(SLOTS, { teamCount: 2 });

    const build = (id: number, age: number, redraft: number) => {
      const ids: string[] = [];
      (['QB', 'RB', 'WR'] as Position[]).forEach((position) => {
        const pid = `h${id}_${position}`;
        players.set(pid, makePlayer(pid, position, age));
        values.set(pid, makeValue(pid, 3000, position, 3000, redraft));
        ids.push(pid);
      });
      rosters.push(makeRoster(id, ids));
    };

    build(1, 31, 5000); // aging starters — better this year than their price says
    build(2, 23, 200); // prospects — all of it still ahead of them

    const summaries = rosters.map((r) => summarizeRoster(r, players, values, twoTeams));
    return { summaries, settings: twoTeams };
  }

  it('calls a roster of prospects rebuilding, where dynasty called it a juggernaut', () => {
    const { summaries, settings: twoTeams } = horizons();
    const profile = (rosterId: number) =>
      contentionProfile(
        summaries.find((s) => s.rosterId === rosterId) as RosterSummary,
        summaries,
        twoTeams,
      );

    // Identical as assets, which is precisely why the old model had nothing to
    // say: both lineups summed to 9,000 dynasty points, so the median split put
    // both on the strong side and the prospects came out a *juggernaut*.
    expect(summaries[0].starterAssetValue).toBe(summaries[1].starterAssetValue);

    expect(profile(1).quadrant).toBe('win_now');
    expect(profile(2).quadrant).toBe('rebuilding');

    // And the axis that moved is the present one, not the future one.
    expect(profile(1).nowScore).toBeGreaterThan(profile(2).nowScore * 10);
  });

  it('keeps the future axis on dynasty, so prospects have a future at all', () => {
    // The trap in moving everything to win-now at once. Redraft value prices
    // this season, so a prospect enters at nothing and decays to nothing — a
    // team built of them would project to no future whatsoever, in the one
    // calculation whose entire subject is the future.
    const { summaries, settings: twoTeams } = horizons();
    const prospects = contentionProfile(summaries[1], summaries, twoTeams);

    expect(prospects.futureScore).toBe(9000);
    expect(prospects.futureScore).toBeGreaterThan(prospects.nowScore);
    // No longer bounded by 1: a rebuild can hold more future than present.
    expect(prospects.retainedShare).toBeGreaterThan(1);
  });
});

describe('retention', () => {
  it('keeps full value for a player still short of the cliff', () => {
    expect(retention('WR', 23, 3)).toBe(1);
  });

  it('decays once the horizon pushes a player past the cliff', () => {
    // RB cliff is 26; at 25 + 3 years the player is 2 years past.
    expect(retention('RB', 25, 3)).toBeCloseTo(0.72 ** 2, 5);
  });

  it('punishes running backs far harder than quarterbacks', () => {
    expect(retention('RB', 30, 3)).toBeLessThan(retention('QB', 30, 3));
  });

  it('treats unknown ages as no decay rather than guessing', () => {
    expect(retention('RB', null, 3)).toBe(1);
  });

  it('charges only the years inside the horizon, not the ones already elapsed', () => {
    // A 30-year-old back ends a three-year horizon seven years past a cliff of
    // 26, but four of those already happened and are priced into the value
    // being decayed. Only the three ahead of him belong to this question.
    expect(retention('RB', 30, 3)).toBeCloseTo(0.72 ** 3, 5);
    expect(retention('RB', 30, 3)).not.toBeCloseTo(0.72 ** 7, 5);
  });

  it('never removes more decay than the horizon is long', () => {
    // The floor the model always implied: a three-year projection cannot take
    // away more than three years. Uncapped, a 36-year-old back retained 1.4%
    // against this 37.3%.
    for (const position of SKILL_POSITIONS) {
      const floor = (1 - ANNUAL_DECAY[position]) ** HORIZON_YEARS;
      for (let age = 20; age <= 45; age++) {
        expect(retention(position, age, HORIZON_YEARS)).toBeGreaterThanOrEqual(floor - 1e-9);
      }
    }
  });

  it('still falls monotonically with age, up to the floor', () => {
    for (const position of SKILL_POSITIONS) {
      for (let age = 20; age < 45; age++) {
        expect(retention(position, age + 1, HORIZON_YEARS)).toBeLessThanOrEqual(
          retention(position, age, HORIZON_YEARS) + 1e-9,
        );
      }
    }
  });
});

describe('positionalStarterValue', () => {
  it('attributes a flex starter to the position of whoever fills it', () => {
    const players = new Map<string, Player>([
      ['wr1', makePlayer('wr1', 'WR')],
      ['wr2', makePlayer('wr2', 'WR')],
      ['rb1', makePlayer('rb1', 'RB')],
    ]);
    const values = new Map<string, PlayerValue>([
      ['wr1', makeValue('wr1', 900)],
      ['wr2', makeValue('wr2', 800)],
      ['rb1', makeValue('rb1', 100)],
    ]);
    const flexSettings = makeSettings(['WR', 'FLEX']);
    const summary = summarizeRoster(
      makeRoster(1, ['wr1', 'wr2', 'rb1']),
      players,
      values,
      flexSettings,
    );

    // wr2 occupies FLEX, so both starters count toward WR.
    expect(positionalStarterValue(summary)).toEqual({ WR: 1700 });
  });
});

describe('futureScore', () => {
  it('ranks a young roster above an identical older one', () => {
    const { summaries } = world();
    const young = futureScore(summaries[0], settings);
    const old = futureScore(summaries[1], settings);

    // Same value today...
    expect(summaries[0].starterValue).toBe(summaries[1].starterValue);
    // ...but not in three years.
    expect(young).toBeGreaterThan(old);
  });

  it('never projects growth, only decay', () => {
    const { summaries } = world();
    for (const summary of summaries) {
      expect(futureScore(summary, settings)).toBeLessThanOrEqual(summary.starterValue);
    }
  });

  it('keeps an injured player in the three-year lineup', () => {
    // A torn ACL this August is not a fact about 2029. The one calculation
    // whose whole subject is the future must not let one hamstring erase a
    // player from a team's outlook — and this season's lineup, right beside it,
    // must.
    const players = new Map<string, Player>([
      ['hurt', makePlayer('hurt', 'WR', 24, { status: 'ir' })],
    ]);
    const values = new Map<string, PlayerValue>([['hurt', makeValue('hurt', 5000)]]);
    const wrOnly = makeSettings(['WR']);
    const summary = summarizeRoster(makeRoster(1, ['hurt']), players, values, wrOnly);

    expect(summary.starterValue).toBe(0);
    expect(futureScore(summary, wrOnly)).toBe(5000);
  });
});

describe('contentionProfile', () => {
  it('places each team in the right quadrant', () => {
    const { summaries } = world();
    const quadrant = (i: number) =>
      contentionProfile(summaries[i], summaries, settings).quadrant;

    expect(quadrant(0)).toBe('juggernaut');
    expect(quadrant(1)).toBe('win_now');
    expect(quadrant(2)).toBe('rebuilding');
    expect(quadrant(3)).toBe('danger');
  });

  it('carries how far a team is from each split, not just which side it fell', () => {
    /**
     * The quadrant is a median split, so half the league is "weak now" by
     * construction — on the real ten-team league that hands the danger-zone
     * verdict to a roster sitting sixth of ten, four percent under the median.
     * As a label that is merely unkind. As the *only* input to `WINDOW_WEIGHTS`
     * it scored that team on every trade as though it had given up on the
     * season, while the team a hair above it was scored as a contender.
     *
     * These shares carry the distance the label throws away, so
     * `suggest.windowWeights` can be continuous where the label cannot.
     */
    const { summaries } = world();
    const profiles = summaries.map((s) => contentionProfile(s, summaries, settings));

    const shares = profiles.map((p) => p.nowShare);
    expect(Math.min(...shares)).toBe(0);
    // The top of the range need not reach 1: teams tied on score share a place,
    // and a share that ignored ties would order them on nothing.
    expect(Math.max(...shares)).toBeGreaterThan(0.5);

    for (const profile of profiles) {
      expect(profile.nowShare).toBeGreaterThanOrEqual(0);
      expect(profile.nowShare).toBeLessThanOrEqual(1);
      expect(profile.youthShare).toBeGreaterThanOrEqual(0);
      expect(profile.youthShare).toBeLessThanOrEqual(1);
    }

    // The share must order teams the way the score does, or it is measuring
    // something other than the axis the label splits on.
    const byScore = [...profiles].sort((a, b) => a.nowScore - b.nowScore);
    for (let i = 1; i < byScore.length; i++) {
      expect(byScore[i].nowShare).toBeGreaterThanOrEqual(byScore[i - 1].nowShare);
    }
  });

  it('puts a one-team league in the middle rather than at an extreme', () => {
    // A share of 0 or 1 would say the league's only roster is its weakest or
    // its strongest — true, and useless. With nobody to contend against, no
    // window is indicated either way.
    const { summaries } = world();
    const alone = contentionProfile(summaries[0], [summaries[0]], settings);

    expect(alone.nowShare).toBe(0.5);
    expect(alone.youthShare).toBe(0.5);
  });

  it('reports rank within the league', () => {
    const { summaries } = world();
    const profile = contentionProfile(summaries[3], summaries, settings);
    expect(profile.teamCount).toBe(4);
    expect(profile.nowRank).toBe(4);
    expect(profile.futureRank).toBe(4);
  });
});

describe('leagueContention', () => {
  it('agrees with contentionProfile for every team', () => {
    /**
     * The point of the whole exercise. R16 plots the league on the two axes the
     * quadrant is a median split of, and a dot in the top-right under a banner
     * reading "Danger zone" is the scarcity panel's old bug wearing a new
     * costume — a display disagreeing with the engine it is supposed to be
     * showing. The two share `quadrantOf` and the two medians so that they
     * cannot; this is the test that says so.
     */
    const { summaries } = world();
    const league = leagueContention(summaries, settings);

    expect(league.points).toHaveLength(summaries.length);

    for (const summary of summaries) {
      const profile = contentionProfile(summary, summaries, settings);
      const point = league.points.find((p) => p.rosterId === summary.rosterId);

      expect(point).toBeDefined();
      expect(point?.quadrant).toBe(profile.quadrant);
      expect(point?.nowScore).toBe(profile.nowScore);
      expect(point?.retainedShare).toBeCloseTo(profile.retainedShare, 10);
    }
  });

  it('reports the two split lines the quadrants are drawn on', () => {
    // The scatter draws these as the crosshair that divides the plot, so they
    // have to be the same medians the verdict was decided by rather than
    // anything the chart recomputes for itself.
    const { summaries } = world();
    const { points, nowMedian, retainedMedian } = leagueContention(summaries, settings);

    for (const point of points) {
      const strongNow = point.nowScore >= nowMedian;
      const strongFuture = point.retainedShare >= retainedMedian;
      const expected =
        strongNow && strongFuture
          ? 'juggernaut'
          : strongNow
            ? 'win_now'
            : strongFuture
              ? 'rebuilding'
              : 'danger';

      expect(point.quadrant).toBe(expected);
    }
  });

  it('survives a one-team league', () => {
    const { summaries } = world();
    const league = leagueContention([summaries[0]], settings);

    expect(league.points).toHaveLength(1);
    // Its own median, so it is trivially at or above both splits.
    expect(league.points[0].quadrant).toBe('juggernaut');
    expect(Number.isFinite(league.retainedMedian)).toBe(true);
  });

  it('does not divide by zero on a roster that starts nobody', () => {
    // An empty roster scores 0 now, which is the denominator of the y axis.
    const empty = summarizeRoster(
      makeRoster(99, []),
      new Map<string, Player>(),
      new Map<string, PlayerValue>(),
      settings,
    );
    const { summaries } = world();
    const league = leagueContention([...summaries, empty], settings);

    for (const point of league.points) {
      expect(Number.isFinite(point.retainedShare)).toBe(true);
    }
  });
});

describe('analyzeTeam', () => {
  it('flags positions above and below the league as strengths and weaknesses', () => {
    const { summaries } = world();
    const weakest = analyzeTeam(4, summaries, settings);
    expect(weakest).not.toBeNull();
    // Team 4 trails at every position.
    expect(weakest?.weaknesses.map((w) => w.position).sort()).toEqual(['QB', 'RB', 'WR']);
    expect(weakest?.strengths).toHaveLength(0);
  });

  it('counts a bench player as surplus whenever another team would start him', () => {
    const { players, values, summaries } = world();
    // Team 1 rosters a second WR worth 2,000. He sits behind their 3,000 WR,
    // and he is below the league's *median* starter — but he still beats what
    // team 4 starts at WR (1,000), so he is a genuine trade chip.
    players.set('t1_WR2', makePlayer('t1_WR2', 'WR', 24));
    values.set('t1_WR2', makeValue('t1_WR2', 2000));

    const boosted = summarizeRoster(
      makeRoster(1, ['t1_QB', 't1_RB', 't1_WR', 't1_WR2']),
      players,
      values,
      settings,
    );
    const all = [boosted, ...summaries.slice(1)];
    const analysis = analyzeTeam(1, all, settings);

    const chip = analysis?.surpluses.find((s) => s.player.id === 't1_WR2');
    expect(chip).toBeDefined();
    expect(chip?.wouldStartOn).toBe(1); // only team 4 starts a worse WR
  });

  it('does not report a bench player nobody else would start', () => {
    const { players, values, summaries } = world();
    // Worth less than every other team's starting WR.
    players.set('t1_scrub', makePlayer('t1_scrub', 'WR', 24));
    values.set('t1_scrub', makeValue('t1_scrub', 50));

    const boosted = summarizeRoster(
      makeRoster(1, ['t1_QB', 't1_RB', 't1_WR', 't1_scrub']),
      players,
      values,
      settings,
    );
    const analysis = analyzeTeam(1, [boosted, ...summaries.slice(1)], settings);
    expect(analysis?.surpluses.map((s) => s.player.id)).not.toContain('t1_scrub');
  });

  it('counts how many other teams a surplus player would start for', () => {
    const players = new Map<string, Player>();
    const values = new Map<string, PlayerValue>();
    const rosters: Roster[] = [];

    // Three weak teams and one loaded team with a benched star WR.
    for (const id of [1, 2, 3]) {
      const pid = `t${id}_WR`;
      players.set(pid, makePlayer(pid, 'WR', 25));
      values.set(pid, makeValue(pid, 500));
      rosters.push(makeRoster(id, [pid]));
    }
    players.set('star', makePlayer('star', 'WR', 24));
    values.set('star', makeValue('star', 9000));
    players.set('starter', makePlayer('starter', 'WR', 24));
    values.set('starter', makeValue('starter', 9500));
    rosters.push(makeRoster(4, ['starter', 'star']));

    const wrOnly = makeSettings(['WR']);
    const summaries = rosters.map((r) => summarizeRoster(r, players, values, wrOnly));
    const analysis = analyzeTeam(4, summaries, wrOnly);

    const star = analysis?.surpluses.find((s) => s.player.id === 'star');
    expect(star).toBeDefined();
    // Better than the lone starter on each of the other three teams.
    expect(star?.wouldStartOn).toBe(3);
  });

  it('does not call an expensive prospect a surplus somebody would start', () => {
    /**
     * The surplus test is a lineup question — *would they play him* — so it is
     * asked on the win-now scale. Before R8 it out-priced a weak starter on
     * dynasty and the model reported a rookie with no role as a trade chip
     * three other managers were waiting to start, which no manager in the
     * league would have done.
     */
    const { players, values, summaries } = world();

    // Same dynasty price, opposite redraft prices. Only the scale can tell them
    // apart, so the assertion is about nothing else.
    players.set('t1_rookie', makePlayer('t1_rookie', 'WR', 22));
    values.set('t1_rookie', makeValue('t1_rookie', 2000, 'WR', 2000, 40));
    players.set('t1_vet', makePlayer('t1_vet', 'WR', 32));
    values.set('t1_vet', makeValue('t1_vet', 2000, 'WR', 2000, 2600));

    const boosted = summarizeRoster(
      makeRoster(1, ['t1_QB', 't1_RB', 't1_WR', 't1_rookie', 't1_vet']),
      players,
      values,
      settings,
    );
    const analysis = analyzeTeam(1, [boosted, ...summaries.slice(1)], settings);
    const ids = analysis?.surpluses.map((s) => s.player.id) ?? [];

    expect(ids).toContain('t1_vet');
    expect(ids).not.toContain('t1_rookie');

    // Still priced as the asset he is, though — the surplus *test* is win-now,
    // the figure the trade is worth is not.
    expect(analysis?.surpluses.find((s) => s.player.id === 't1_vet')?.value).toBe(2000);
  });

  it('does not offer an injured player as a surplus somebody would start', () => {
    // R9 took injured players out of lineups, which drops them into the exact
    // bucket this list draws from. "Benched here, but would start for another
    // team" is not something to say about a man on injured reserve, and the
    // suggestion engine reads this list to decide who to shop.
    const { players, values, summaries } = world();

    players.set('t1_hurt', makePlayer('t1_hurt', 'WR', 24, { status: 'ir' }));
    values.set('t1_hurt', makeValue('t1_hurt', 2000));

    const boosted = summarizeRoster(
      makeRoster(1, ['t1_QB', 't1_RB', 't1_WR', 't1_hurt']),
      players,
      values,
      settings,
    );
    const analysis = analyzeTeam(1, [boosted, ...summaries.slice(1)], settings);

    // The identical healthy player is a chip; see the test three above.
    expect(analysis?.surpluses.map((s) => s.player.id)).not.toContain('t1_hurt');
  });

  it('measures positional weakness on the lineup, not on the asset pile', () => {
    // Three expensive rookie receivers are not a strength at receiver this
    // year, and saying otherwise sends the trade engine hunting for the wrong
    // position entirely.
    const { players, values } = world();
    const rookies = ['r1', 'r2', 'r3'];
    for (const id of rookies) {
      players.set(id, makePlayer(id, 'WR', 22));
      values.set(id, makeValue(id, 4000, 'WR', 4000, 50));
    }

    const stocked = summarizeRoster(
      makeRoster(1, ['t1_QB', 't1_RB', ...rookies]),
      players,
      values,
      settings,
    );

    expect(positionalStarterValue(stocked).WR).toBe(50);
  });

  it('returns null for a roster that is not in the league', () => {
    const { summaries } = world();
    expect(analyzeTeam(99, summaries, settings)).toBeNull();
  });

  it('leaves the contention advice to the verdict, and never repeats it in focus (#212)', () => {
    const { summaries } = world();
    const analysis = analyzeTeam(1, summaries, settings);
    expect(analysis?.contention.advice).toBeTruthy();
    expect(analysis?.focus).not.toContain(analysis?.contention.advice);
  });
});

describe('contentionProfile — the season overruling the roster', () => {
  /** League-wide odds at a point in a 14-week regular season. */
  const at = (odds: Record<number, number>, weeksPlayed: number) => ({
    odds: new Map(Object.entries(odds).map(([id, p]) => [Number(id), p])),
    weeksPlayed,
    weeksTotal: 14,
  });

  const profileFor = (i: number, season?: ReturnType<typeof at>) => {
    const { summaries } = world();
    return contentionProfile(summaries[i], summaries, settings, season);
  };

  it('reads nothing at all without a season', () => {
    const profile = profileFor(1);
    expect(profile.season).toBeNull();
    expect(profile.advice).toContain('This is your year to go all in');
  });

  /*
    The failure in #66, in as many words. A roster in a closing window at 4% to
    make the playoffs in week 11 was told to press its advantage and spend
    future picks on a season already decided.
  */
  it('tells a contender whose season is gone to sell instead of press', () => {
    const profile = profileFor(1, at({ 2: 0.04 }, 10));

    expect(profile.quadrant).toBe('win_now');
    expect(profile.advice).not.toContain('go all in');
    expect(profile.advice).toContain('4% to make the playoffs');
    expect(profile.advice).toContain('4 weeks left');
    expect(profile.advice).toMatch(/sell/i);
  });

  it('tells a rebuilder whose season is live to spend on it', () => {
    const profile = profileFor(2, at({ 3: 0.93 }, 10));

    expect(profile.quadrant).toBe('rebuilding');
    expect(profile.advice).toContain('93% to make the playoffs');
    expect(profile.advice).toContain('This season is live');
  });

  it('leaves the roster verdict alone when the two agree', () => {
    // A danger-zone team at 3% is being told what its quadrant already said.
    // The sentence changes because it now carries evidence; the verdict does
    // not.
    const profile = profileFor(3, at({ 4: 0.03 }, 10));

    expect(profile.quadrant).toBe('danger');
    expect(profile.advice).toContain('3% to make the playoffs');
    expect(profile.advice).toMatch(/sell/i);
  });

  it('says nothing about a season that is still a coin flip', () => {
    const profile = profileFor(1, at({ 2: 0.48 }, 10));

    expect(profile.season?.playoffOdds).toBe(0.48);
    // The signal is real and simply not decisive, so the roster verdict stands.
    expect(profile.advice).toContain('This is your year to go all in');
  });

  it('stays quiet early, when the roster is the better guide', () => {
    // 20% in week 3 is nine weeks of football away from meaning anything.
    const early = profileFor(1, at({ 2: 0.2 }, 2));
    expect(early.advice).toContain('This is your year to go all in');

    // The same odds late are decisive.
    const late = profileFor(1, at({ 2: 0.2 }, 11));
    expect(late.advice).toContain('20% to make the playoffs');
  });

  it('never lets the season move the quadrant or the label', () => {
    /*
      The banner heading and the dot on the contention scatter are both roster
      quantities, and a banner reading one thing above a dot placed by another
      is the drift `quadrantOf` was extracted to prevent. Only the advice moves.
    */
    const paper = profileFor(1);
    const dead = profileFor(1, at({ 2: 0.02 }, 12));

    expect(dead.quadrant).toBe(paper.quadrant);
    expect(dead.label).toBe(paper.label);
    expect(dead.nowScore).toBe(paper.nowScore);
    expect(dead.nowShare).toBe(paper.nowShare);
    expect(dead.advice).not.toBe(paper.advice);
  });

  it('makes no claim for a roster the simulation does not know about', () => {
    // A missing entry is a bug upstream. Defaulting it to a coin flip would
    // hand the team a season it never played.
    expect(profileFor(1, at({ 99: 0.5 }, 10)).season).toBeNull();
  });

  it('carries zero weight before a game has been played', () => {
    const profile = profileFor(1, at({ 2: 0.02 }, 0));

    expect(profile.season?.weight).toBe(0);
    expect(profile.season?.conviction).toBe(0);
    expect(profile.advice).toContain('This is your year to go all in');
  });
});

describe('contentionProfile — the deadline bounding the advice', () => {
  const at = (odds: Record<number, number>, weeksPlayed: number) => ({
    odds: new Map(Object.entries(odds).map(([id, p]) => [Number(id), p])),
    weeksPlayed,
    weeksTotal: 14,
  });

  const profileFor = (
    i: number,
    tradeDeadline: number | null,
    season?: ReturnType<typeof at>,
  ) => {
    const { summaries } = world();
    return contentionProfile(
      summaries[i],
      summaries,
      makeSettings(SLOTS, { tradeDeadline }),
      season,
    );
  };

  /*
    Every sentence this app offers as advice recommends a trade. Telling a
    contender to press its advantage in week 13 of a league that closed trading
    in week 11 is worse than saying nothing: confident, specific, and impossible
    to act on.
  */
  it('stops recommending trades once the deadline has passed', () => {
    const profile = profileFor(1, 11, at({ 2: 0.93 }, 12));

    expect(profile.advice).toContain('deadline passed in week 11');
    expect(profile.advice).not.toContain('go all in');
    expect(profile.advice).not.toMatch(/spend the picks/i);
  });

  it('still reads the season after the deadline, and points at the lineup', () => {
    const live = profileFor(1, 11, at({ 2: 0.93 }, 12));
    expect(live).toMatchObject({ quadrant: 'win_now' });
    expect(live.advice).toContain('93% to make the playoffs');
    expect(live.advice).toContain('weekly lineup');

    const gone = profileFor(1, 11, at({ 2: 0.04 }, 12));
    expect(gone.advice).toContain('4% to make the playoffs');
    expect(gone.advice).toContain('offseason');
  });

  it('leaves the roster verdict alone, exactly as the season does', () => {
    // The label heads the banner and colours the dot on the contention scatter,
    // both of which plot roster quantities. A closed trade window changes what
    // the app advises, never where it says the roster stands.
    const profile = profileFor(1, 11, at({ 2: 0.93 }, 12));

    expect(profile.label).toBe('Window closing');
    expect(profile.quadrant).toBe('win_now');
  });

  it('warns while the deadline is close but still open', () => {
    // Eight weeks played, so week 9 is in progress and three remain including it.
    const profile = profileFor(1, 11, at({ 2: 0.93 }, 8));

    expect(profile.advice).toContain('Trades close after week 11');
    expect(profile.advice).toContain('3 weeks left');
  });

  it('says nothing about a deadline that is months away', () => {
    const profile = profileFor(1, 11, at({ 2: 0.93 }, 2));

    expect(profile.advice).not.toContain('Trades close');
  });

  it('is unchanged for a league with no deadline at all', () => {
    const withNone = profileFor(1, null, at({ 2: 0.93 }, 12));
    const far = profileFor(1, 18, at({ 2: 0.93 }, 12));

    expect(withNone.advice).not.toContain('deadline');
    expect(far.advice).toEqual(withNone.advice);
  });

  it('holds the focus list to the same deadline as the verdict', () => {
    // An aging starting pair, with a young back behind them who starts elsewhere.
    const players = new Map<string, Player>();
    const values = new Map<string, PlayerValue>();
    const add = (id: string, position: Position, value: number, age: number) => {
      players.set(id, makePlayer(id, position, age));
      values.set(id, makeValue(id, value, position));
      return id;
    };
    const mine = [add('q1', 'QB', 3000, 25), add('r1', 'RB', 3000, 30), add('w1', 'WR', 3000, 30)];
    mine.push(add('spare', 'RB', 2000, 23));
    const theirs = [add('q2', 'QB', 900, 25), add('r2', 'RB', 900, 25), add('w2', 'WR', 900, 25)];
    const closing = makeSettings(SLOTS, { tradeDeadline: 11 });
    const summaries = [makeRoster(1, mine), makeRoster(2, theirs)].map((r) =>
      summarizeRoster(r, players, values, closing),
    );
    const focusAfter = (weeksPlayed: number) =>
      analyzeTeam(1, summaries, closing, at({ 1: 0.9 }, weeksPlayed))!.focus.join(' ');

    // Week 11 itself is still open; week 12 is not.
    expect(focusAfter(10)).toContain('Player spare is your most tradeable surplus');
    expect(focusAfter(10)).toContain('Sell before the market notices');

    expect(focusAfter(11)).toContain('Player spare is your best trade chip for the offseason');
    expect(focusAfter(11)).toContain('past the age cliff');
    expect(focusAfter(11)).toContain('look at selling when they reopen');
    expect(focusAfter(11)).not.toMatch(/Sell before|most tradeable/);
  });
});
