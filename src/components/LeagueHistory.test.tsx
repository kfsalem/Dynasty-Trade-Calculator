import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LeagueHistory } from './LeagueHistory';
import type { LeagueHistory as History, SeasonHistory } from '../platforms/types';
import type { Roster } from '../types';
import { renderWithClient as render } from '../test/harness';

/*
  Four teams, one regular-season week, a four-team bracket. Roster 4 is an
  orphan: it has no manager, and it wins the title.
*/
const season: SeasonHistory = {
  leagueId: 'L2024',
  season: '2024',
  startingSlots: [],
  managers: new Map([
    [1, { userId: 'u1', name: 'Ann', teamName: 'Ann FC' }],
    [2, { userId: 'u2', name: 'Bo', teamName: 'Bo FC' }],
    [3, { userId: 'u3', name: 'Cy', teamName: 'Cy FC' }],
    [4, { userId: null, name: 'Orphan team', teamName: 'Nine' }],
  ]),
  weeks: [],
  claimed: new Map(),
  results: [
    { week: 1, rosterId: 1, matchupId: 1, points: 150 },
    { week: 1, rosterId: 2, matchupId: 1, points: 90 },
    { week: 1, rosterId: 3, matchupId: 2, points: 100 },
    { week: 1, rosterId: 4, matchupId: 2, points: 110 },
    { week: 2, rosterId: 1, matchupId: 1, points: 100 },
    { week: 2, rosterId: 4, matchupId: 1, points: 120 },
    { week: 2, rosterId: 2, matchupId: 2, points: 90 },
    { week: 2, rosterId: 3, matchupId: 2, points: 95 },
    { week: 3, rosterId: 4, matchupId: 1, points: 130 },
    { week: 3, rosterId: 3, matchupId: 1, points: 100 },
  ],
  playoffs: {
    weekStart: 2,
    teams: 4,
    roundType: 0,
    winners: [
      { round: 1, match: 1, teams: [1, 4], winner: 4, loser: 1, placement: null },
      { round: 1, match: 2, teams: [2, 3], winner: 3, loser: 2, placement: null },
      { round: 2, match: 3, teams: [4, 3], winner: 4, loser: 3, placement: 1 },
    ],
    losers: [],
  },
};

const history: History = { seasons: [season], players: new Map(), truncated: false };

function show(onModeChange = vi.fn()) {
  render(
    <LeagueHistory
      history={history}
      loading={false}
      failed={false}
      truncated={false}
      mode="points"
      onModeChange={onModeChange}
      myKey="u1"
      leagueName="The League"
      leagueId="L2024"
    />,
  );
  return onModeChange;
}

describe('LeagueHistory', () => {
  it('names the champion by team, and an orphan as having no manager', () => {
    show();
    expect(screen.getByRole('heading', { name: 'League history' })).toBeInTheDocument();
    const champion = screen.getByText('Champion').parentElement!;
    expect(champion.textContent).toContain('Nine');
    expect(champion.textContent).toContain('no manager');
  });

  it('switches how standings are decided from the champions panel', async () => {
    const onModeChange = show();
    await userEvent.click(screen.getByRole('radio', { name: 'Official bracket' }));
    expect(onModeChange).toHaveBeenCalledWith('bracket');
  });

  it('shows records from the regular season only', () => {
    show();
    const highest = screen.getByText('Highest week').parentElement!;
    // Week 1's 150 is the top regular-season score; the 130 is a playoff game.
    expect(within(highest).getByText('150.00')).toBeInTheDocument();
  });

  it('headlines a blowout by its margin, with both scores underneath (#211)', () => {
    show();
    const blowout = screen.getByText('Biggest blowout').parentElement!;
    expect(within(blowout).getByText('60.00')).toBeInTheDocument();
    expect(blowout).toHaveTextContent('Ann (150.00) vs Bo (90.00) · 2024 week 1');
    expect(screen.getByText('Highest week').parentElement).toHaveTextContent('Ann vs Bo (90.00)');
  });

  it('gives a title to whoever ran an ownerless team, and says why (#211)', () => {
    const managers = new Map(season.managers).set(4, {
      userId: 'u9',
      name: 'Di',
      teamName: 'Di',
      ranBy: { userId: 'u9', moves: 121, of: 121 },
    });
    render(
      <LeagueHistory
        history={{ ...history, seasons: [{ ...season, managers }] }}
        loading={false}
        failed={false}
        truncated={false}
        mode="points"
        onModeChange={() => {}}
        myKey="u1"
        leagueName="The League"
        leagueId="L2024"
      />,
    );
    expect(screen.getByText('Champion').parentElement).toHaveTextContent('Champion Di · Sleeper lists no owner');
    expect(screen.getByText(/2024 season is counted here/)).toHaveTextContent(
      'Di made all 121 of its pickups and waiver claims that year.',
    );
    const row = screen.getByRole('rowheader', { name: 'Di' }).closest('tr')!;
    expect(within(row).getAllByRole('cell')[2]).toHaveTextContent('1');
  });

  it('opens the rivalries on the claimed manager', () => {
    show();
    expect(screen.getByLabelText('Manager')).toHaveValue('u1');
  });

  it('says so when the history could not be read, rather than showing an empty table', () => {
    render(
      <LeagueHistory
        history={undefined}
        loading={false}
        failed
        truncated={false}
        mode="points"
        onModeChange={() => {}}
        myKey={null}
        leagueName="The League"
        leagueId="L2024"
      />,
    );
    expect(screen.getByText(/history didn't load/)).toBeInTheDocument();
  });

  it("writes up the last finished week for the league chat from the post's input (#169)", () => {
    const rosters = [1, 2, 3, 4].map((rosterId) => ({
      rosterId,
      ownerId: rosterId === 4 ? null : `u${rosterId}`,
      teamName: ['Ann FC', 'Bo FC', 'Cy FC', 'Nine'][rosterId - 1],
      ownerName: ['Ann', 'Bo', 'Cy', ''][rosterId - 1],
    })) as unknown as Roster[];
    render(
      <LeagueHistory
        history={history}
        loading={false}
        failed={false}
        truncated={false}
        mode="points"
        onModeChange={vi.fn()}
        myKey="u1"
        weekly={{
          history,
          season: '2024',
          week: 1,
          rosters,
          summaries: rosters.map((r) => ({ rosterId: r.rosterId, starterValue: 1000 * r.rosterId })),
          moves: null,
          playerName: () => null,
        }}
        leagueName="The League"
        leagueId="L2024"
      />,
    );
    expect(screen.getByRole('heading', { name: 'Week 1, for the league chat' })).toBeInTheDocument();
    expect(screen.getByText('Ann, 150.00.')).toBeInTheDocument();
    const rows = within(screen.getByRole('list', { name: 'Power rankings' })).getAllByRole('listitem');
    expect(rows[0].textContent).toBe('1Nine1–0100');
  });

  it("recaps the finished season for the claimed team, and for any other on request (#227)", async () => {
    show();
    const recap = screen.getByRole('region', { name: 'The 2024 season, team by team' });
    expect(recap).toHaveTextContent('Finished 3rd of 4, at 1–0.');
    await userEvent.selectOptions(within(recap).getByRole('combobox', { name: 'Team' }), 'Nine');
    expect(recap).toHaveTextContent('2024 champion, at 1–0.');
  });

  it('has no recap once the next season has played a game', () => {
    const next: SeasonHistory = {
      ...season,
      season: '2025',
      results: season.results.filter((r) => r.week === 1),
      playoffs: { ...season.playoffs, winners: [] },
    };
    render(
      <LeagueHistory
        history={{ ...history, seasons: [next, season] }}
        current={{ season: '2025', lastCompleteWeek: 1 }}
        loading={false}
        failed={false}
        truncated={false}
        mode="points"
        onModeChange={() => {}}
        myKey="u1"
        leagueName="The League"
        leagueId="L2025"
      />,
    );
    expect(screen.queryByText(/season, team by team/)).not.toBeInTheDocument();
  });
});
