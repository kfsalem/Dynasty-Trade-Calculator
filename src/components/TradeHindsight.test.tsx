import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TradeHindsight } from './TradeHindsight';
import { withClient } from '../test/harness';
import { makeHistory, makePlayer } from '../engine/testFixtures';
import type { LeagueTransaction, SeasonHistory, TeamResult } from '../platforms/types';
import type { Player } from '../types';
import type { ValueHistoryFile } from '../values/valueHistory';

/**
 * The trade hindsight card (#158). How each end is priced is covered in
 * `engine/tradeHindsight`; these check what the card says about it.
 */

const HISTORY: ValueHistoryFile = {
  generatedAt: '2026-10-13T00:00:00.000Z',
  numQbs: 1,
  source: 'test',
  dates: ['2026-09-29', '2026-10-06', '2026-10-13'],
  players: {
    star: ['WR', [3000, 3200, 3600], [0, 0, 0]],
    vet: ['RB', [2000, 1900, 1500], [0, 0, 0]],
    cut: ['TE', [300, 200, null], [0, 0, 0]],
    rise: ['WR', [500, 500, 2000], [0, 0, 0]],
    even: ['WR', [1000, 1200, 1500], [0, 0, 0]],
    FP_2027_1: ['PICK', [3000, 3000, 3000], [0, 0, 0]],
    FP_2027_early_0: ['PICK', [5000, 5000, 5000], [0, 0, 0]],
    FP_2027_mid_0: ['PICK', [3300, 3300, 3300], [0, 0, 0]],
    FP_2027_late_0: ['PICK', [2500, 2500, 2500], [0, 0, 0]],
  },
};

/** Three teams play: after week 1, roster 3 has lost with the fewest points. */
const SEASON: SeasonHistory = {
  leagueId: 'L',
  season: '2026',
  startingSlots: [],
  managers: new Map(),
  weeks: [],
  claimed: new Map(),
  results: [
    { week: 1, rosterId: 1, matchupId: 1, points: 120 },
    { week: 1, rosterId: 3, matchupId: 1, points: 80 },
    { week: 1, rosterId: 2, matchupId: 2, points: 110 },
    { week: 1, rosterId: 4, matchupId: 2, points: 90 },
  ] satisfies TeamResult[],
  playoffs: { weekStart: 15, teams: 2, roundType: 0, winners: [], losers: [] },
};

const day = (date: string) => Date.parse(`${date}T15:00:00Z`);

const trade = (over: Partial<LeagueTransaction> & { created: number }): LeagueTransaction => ({
  id: `t${over.created}`,
  season: '2026',
  week: 2,
  type: 'trade',
  succeeded: true,
  rosterIds: [1, 2],
  adds: new Map(),
  drops: new Map(),
  picks: [],
  budget: [],
  bid: null,
  ...over,
});

const MANAGERS = new Map([
  [
    '2026',
    new Map([
      [1, { userId: 'u1', name: 'Ann', teamName: 'Gridiron Gang' }],
      [2, { userId: 'u2', name: 'Bo', teamName: 'Waiver Wire Kings' }],
      [3, { userId: 'u3', name: 'Cy', teamName: 'Basement Dwellers' }],
    ]),
  ],
]);

const PLAYERS = new Map<string, Player>([
  ['star', { ...makePlayer('star', 'WR', 25), name: 'Sam Star' }],
  ['vet', { ...makePlayer('vet', 'RB', 30), name: 'Vic Veteran' }],
]);

const respond = (body: unknown) =>
  vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });

function show(transactions: LeagueTransaction[], extra: { before?: number } = {}) {
  const old = Array.from({ length: extra.before ?? 0 }, (_, i) =>
    trade({ created: day('2026-08-01') + i, week: 1 }),
  );
  return render(
    <TradeHindsight
      transactions={makeHistory({
        transactions: [...transactions, ...old],
        managers: MANAGERS,
        seasons: ['2026'],
      })}
      loading={false}
      failed={false}
      seasons={[SEASON]}
      orders={[]}
      now={{ season: '2026', week: 2 }}
      numQbs={1}
      currentSeason="2026"
      myRosterId={1}
      rosterNames={new Map([[1, 'Today One'], [2, 'Today Two']])}
      playerOf={(id) => PLAYERS.get(id)}
      names={new Map([['cut', { position: 'TE', name: 'Carl Cut' }]])}
    />,
    { wrapper: withClient() },
  );
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('TradeHindsight (#158)', () => {
  it('prices each side on the day and now, and says who is ahead today', async () => {
    vi.stubGlobal('fetch', respond(HISTORY));
    show([trade({ created: day('2026-10-01'), adds: new Map([['star', 1], ['vet', 2]]) })]);

    const row = within((await screen.findByText('Sam Star')).closest('li[class*="rounded-xl"]') as HTMLElement);
    expect(row.getByText('Gridiron Gang')).toBeInTheDocument();
    expect(row.getByText('· you')).toBeInTheDocument();
    expect(row.getByText('Ann · worth 3,000 on Sep 29')).toBeInTheDocument();
    expect(row.getByText('3,000 → 3,600')).toBeInTheDocument();
    expect(row.getByText('2,000 → 1,500')).toBeInTheDocument();
    expect(row.getByText('+600')).toBeInTheDocument();
    expect(row.getByText('−500')).toBeInTheDocument();
    expect(row.getByText(/Gridiron Gang's side is worth 2,100 more today, against 1,000 on the day/)).toBeInTheDocument();
    expect(screen.getByText(/Biggest swing: Gridiron Gang gained 1,100 on Waiver Wire Kings/)).toBeInTheDocument();
  });

  it('says so when the side behind on the day is ahead today, or level', async () => {
    vi.stubGlobal('fetch', respond(HISTORY));
    show([
      trade({ created: day('2026-10-01'), adds: new Map([['vet', 1], ['rise', 2]]) }),
      trade({ created: day('2026-10-02'), adds: new Map([['vet', 1], ['even', 2]]) }),
    ]);

    expect(
      await screen.findByText(
        "Waiver Wire Kings' side is worth 500 more today; on the day, Gridiron Gang's was worth 1,500 more.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Both sides are worth the same today; on the day, Gridiron Gang's was worth 1,000 more."),
    ).toBeInTheDocument();
  });

  it("names a pick by its original team and where it is expected to fall", async () => {
    vi.stubGlobal('fetch', respond(HISTORY));
    show([
      trade({
        created: day('2026-10-01'),
        adds: new Map([['vet', 1]]),
        picks: [{ season: '2027', round: 1, originalRosterId: 3, fromRosterId: 1, toRosterId: 2 }],
      }),
    ]);

    expect(await screen.findByText('2027 1st')).toBeInTheDocument();
    expect(screen.getByText("Basement Dwellers' · early")).toBeInTheDocument();
    expect(screen.getByText('5,000 → 5,000')).toBeInTheDocument();
  });

  it('says when a player is no longer listed, and lists FAAB unpriced', async () => {
    vi.stubGlobal('fetch', respond(HISTORY));
    show([
      trade({
        created: day('2026-10-01'),
        adds: new Map([['cut', 1]]),
        budget: [{ amount: 25, fromRosterId: 1, toRosterId: 2 }],
      }),
    ]);

    expect(await screen.findByText('Carl Cut')).toBeInTheDocument();
    expect(screen.getByText('300 → unlisted')).toBeInTheDocument();
    expect(screen.getByText('$25')).toBeInTheDocument();
    expect(screen.getByText('not priced')).toBeInTheDocument();
  });

  it('shows the newest five, then all on request', async () => {
    vi.stubGlobal('fetch', respond(HISTORY));
    const trades = Array.from({ length: 7 }, (_, i) =>
      trade({ created: day('2026-10-01') + i * 1000, adds: new Map([['star', 1]]) }),
    );
    show(trades);

    await screen.findByText(/Every trade since Sep 29/);
    expect(screen.getAllByText('Sam Star')).toHaveLength(5);
    await userEvent.click(screen.getByRole('button', { name: 'Show all 7 trades' }));
    expect(screen.getAllByText('Sam Star')).toHaveLength(7);
  });

  it('says when no trade has been made since prices began, and counts the earlier ones', async () => {
    vi.stubGlobal('fetch', respond(HISTORY));
    show([], { before: 3 });

    expect(await screen.findByText(/No trades since Sep 29/)).toBeInTheDocument();
    expect(screen.getByText(/league's 3 earlier trades are not shown/)).toBeInTheDocument();
  });

  it('renders nothing when the price history is missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => null }));
    const { container } = show([trade({ created: day('2026-10-01') })]);

    await vi.waitFor(() => expect(container.querySelector('.skeleton')).toBeNull());
    expect(container).toBeEmptyDOMElement();
  });
});
