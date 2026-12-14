import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RoleTrendPanel, TrendRecordNote } from './RoleTrendPanel';
import type { RoleTrend, RoleTrends } from '../engine/roleTrend';
import type { TrendRecord } from '../engine/roleTrendRecord';
import { makeLeague, makePlayer, makeRoster, makeSettings } from '../engine/testFixtures';

const trend = (id: string, gap: number): RoleTrend => ({
  player: makePlayer(id, 'RB'),
  rosterId: 1,
  gap,
  base: 3000,
  factor: 1 + gap / 3000,
  games: 4,
  reasons: [{ label: 'snaps', from: gap > 0 ? 0.3 : 0.7, to: gap > 0 ? 0.7 : 0.3 }],
  thin: false,
  pricing: { role: 0.8, price: 0.4, headroom: 0.4 },
});

const RECORD: TrendRecord = {
  days: 5,
  from: '2026-10-13',
  through: '2026-11-10',
  players: 138,
  rising: { calls: 169, before: 0.13, after: -0.019, cameTrue: 0.462 },
  falling: { calls: 109, before: -0.087, after: -0.011, cameTrue: 0.523 },
};

describe('RoleTrendPanel (#164)', () => {
  it('names the lists by the role change, not by a trade the market has yet to price', () => {
    const trends: RoleTrends = {
      buyLow: [trend('up', 400)],
      sellHigh: [trend('down', -300)],
      applied: true,
    };
    const league = makeLeague([makeRoster(1, ['up', 'down'])], makeSettings(['RB']));

    render(<RoleTrendPanel trends={trends} league={league} />);

    expect(screen.getByRole('heading', { name: 'Role rising' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Role falling' })).toBeInTheDocument();
    expect(screen.queryByText(/buy low|sell high/i)).not.toBeInTheDocument();
    expect(screen.getByText(/not a forecast/)).toBeInTheDocument();
    expect(screen.getByText('How these have done')).toBeInTheDocument();
  });

  it('states the record: how far the market had moved before, and how often it moved on after', () => {
    render(<TrendRecordNote record={RECORD} />);

    const rising = screen.getByText('Role rising:').parentElement!;
    expect(rising).toHaveTextContent('already gained 13%');
    expect(rising).toHaveTextContent('46% gained on them again');
    const falling = screen.getByText('Role falling:').parentElement!;
    expect(falling).toHaveTextContent('already lost 9%');
    expect(falling).toHaveTextContent('52% lost ground again');
    // Players once each, though seven were on both lists; and the four weeks
    // after cover only the Tuesdays that have them.
    expect(screen.getByText(/278 listings of 138 players/)).toHaveTextContent(
      'on 5 Tuesdays from Oct 13 to Nov 10',
    );
  });
});
