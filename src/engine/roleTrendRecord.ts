/**
 * How the role-trend lists have done against the market (#164).
 *
 * Figures from `npm run grade:trends` on 2026-12-13, which replays each
 * Tuesday's lists from that Tuesday's committed files and prices, for every
 * player FantasyCalc prices in 1QB, and compares each listed player's price
 * with the median of the players not listed at the same position and in the
 * same fifth of its prices. Medians of those differences, four weeks each way.
 * Superflex gives the same answer to within a point. Rerun the script and
 * replace these when the history is longer; the next season's calls are what
 * it needs most.
 *
 * - **Before** is how far the typical listed player's price had already moved
 *   against those players over the four weeks before he was listed, over
 *   every listing with four weeks of prices behind it (from 2026-10-27).
 * - **After** is the same over the four weeks after, and **cameTrue** the
 *   share whose price then went the list's way: up for a riser, down for a
 *   faller. Only the listings with four weeks of prices ahead of them have
 *   these, and `days`, `from`, `through`, `calls` and `players` describe them.
 *
 * Rising quarterbacks are not in it, as the lists no longer carry them.
 */
export interface TrendRecordSide {
  /** Listings graded four weeks on. A player is listed week after week. */
  calls: number;
  before: number;
  after: number;
  cameTrue: number;
}

export interface TrendRecord {
  /** Tuesdays with a four-week outcome. */
  days: number;
  from: string;
  through: string;
  /** Players behind those listings, each counted once even if on both lists. */
  players: number;
  rising: TrendRecordSide;
  falling: TrendRecordSide;
}

export const TREND_RECORD: TrendRecord = {
  days: 5,
  from: '2026-10-13',
  through: '2026-11-10',
  players: 138,
  rising: { calls: 169, before: 0.13, after: -0.019, cameTrue: 0.462 },
  falling: { calls: 109, before: -0.087, after: -0.011, cameTrue: 0.523 },
};
