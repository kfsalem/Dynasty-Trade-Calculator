import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RosterList } from './RosterList';
import { summarizeRoster } from '../engine/rosterValue';
import type { LineupSlot, Player, PlayerValue } from '../types';
import { makeLeague, makePlayer, makeRoster, makeSettings, makeValue } from '../engine/testFixtures';

function renderList(slots: LineupSlot[] = ['WR'], secondRoster = ['b']) {
  const settings = makeSettings(slots);
  const players = new Map<string, Player>([
    ['a', makePlayer('a', 'WR')],
    ['b', makePlayer('b', 'WR')],
  ]);
  const values = new Map<string, PlayerValue>([
    ['a', makeValue('a', 2000, 'WR')],
    ['b', makeValue('b', 1000, 'WR')],
  ]);
  const rosters = [makeRoster(1, ['a']), makeRoster(2, secondRoster)];
  const league = makeLeague(rosters, settings);
  const summaries = rosters.map((r) => summarizeRoster(r, players, values, settings));

  return render(
    <RosterList
      league={league}
      summaries={summaries}
      myRosterId={1}
      snaps={new Map()}
      usage={new Map()}
      snapsMeta={{ season: 2026, throughWeek: 2, chartSeason: 2026 }}
    />,
  );
}

/**
 * The Rosters tab after #120 and #68: the answer before the method, and the
 * activity columns as a choice rather than a cost every row pays.
 */
describe('RosterList', () => {
  it('leads with the rankings, and keeps the method one tap away', () => {
    renderList();

    expect(screen.getByRole('heading', { name: 'Power rankings' })).toBeInTheDocument();
    const method = screen.getByText('How these rankings are built').closest('details');
    expect(method).not.toHaveAttribute('open');
    expect(method?.textContent).toMatch(/Two questions, two numbers/);
  });

  it('says what the number is once, not on every row (#212)', () => {
    renderList(['WR', 'K', 'DEF']);
    expect(
      screen.getByText(/worth right now, with kickers and defences left out/),
    ).toBeInTheDocument();
    for (const row of screen.getAllByRole('button', { name: /Team \d/ })) {
      expect(row).not.toHaveTextContent(/starters|as zero/);
    }
  });

  it('speaks up on the one row with a slot nobody priced can fill', () => {
    renderList(['WR', 'K'], []);
    expect(screen.getByRole('button', { name: /Team 1/ })).not.toHaveTextContent('as zero');
    expect(screen.getByRole('button', { name: /Team 2/ })).toHaveTextContent(
      '1 starting slot counts as zero',
    );
  });

  it('shows the position mix with its letters, and only once a card is open (#214)', async () => {
    renderList();
    expect(screen.queryByText('Dynasty value by position')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Team 1/ }));
    const mix = screen.getByText('Dynasty value by position').parentElement!;
    expect(mix).toHaveTextContent('WR100%');
  });

  it('gives a phone the one value each list adds up, not two that run off the card', async () => {
    renderList();
    await userEvent.click(screen.getByRole('button', { name: /Team 1/ }));
    const row = screen.getByTitle(/what he is worth to hold/);
    const onPhone = [...row.children].filter((c) => !c.classList.contains('hidden'));
    // The lineup totals win-now, which is the second of the pair.
    expect(onPhone).toEqual([row.lastElementChild]);
    expect(row.closest('ul')!.parentElement).toHaveClass('min-w-0');
  });

  it('leaves the snap and usage columns off until asked for', async () => {
    const user = userEvent.setup();
    renderList();

    await user.click(screen.getByRole('button', { name: /Team 1/ }));
    expect(screen.queryAllByTitle(/No snap data/)).toHaveLength(0);

    const toggle = screen.getByRole('button', { name: 'Snaps & usage' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryAllByTitle(/No snap data/).length).toBeGreaterThan(0);
  });
});
