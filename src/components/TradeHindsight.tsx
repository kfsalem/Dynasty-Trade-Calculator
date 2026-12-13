import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchValueHistory } from '../data/load';
import type { KnownDraftOrder } from '../engine/picks';
import {
  tradeHindsight,
  type AsOf,
  type HindsightAsset,
  type HindsightSide,
  type HindsightTrade,
  type PickTier,
} from '../engine/tradeHindsight';
import type { HistoryPlayer, SeasonHistory, TransactionHistory } from '../platforms/types';
import { isPosition, type Player } from '../types';
import { POSITION_STYLES, formatValue } from '../lib/format';
import { shortDate, signedValue } from '../lib/trendText';
import type { HistoryQbs } from '../values/valueHistory';
import { PlayerName } from './PlayerName';

/**
 * Trade hindsight, on the League tab (#158): every trade since the app began
 * keeping prices, at FantasyCalc's price on the day and now.
 *
 * What is priced and how is argued in `engine/tradeHindsight`. Like Market
 * movers, it is a record and not a verdict on anyone's judgement: a month of
 * price moves says what the market did, not what the trade was worth.
 */

interface Props {
  /** The league's transaction walk, shared with the manager and bid models. */
  transactions: TransactionHistory | undefined;
  loading: boolean;
  failed: boolean;
  /** The walked seasons, to place picks by the standings. */
  seasons: SeasonHistory[];
  orders: KnownDraftOrder[];
  now: AsOf;
  numQbs: HistoryQbs;
  /** This season, and the claimed team in it, so its side reads "you". */
  currentSeason: string;
  myRosterId: number | null;
  /** Today's team names, for a season the walk has no owners for. */
  rosterNames: Map<number, string>;
  /** A player the app can open a panel for: rostered, or on the wire. */
  playerOf: (id: string) => Player | undefined;
  /** Names for the rest, from the history walk. */
  names: Map<string, HistoryPlayer>;
}

/** Shown before "Show all": enough to cover a busy fortnight. */
const FIRST = 5;

const TIER: Record<PickTier, string> = { early: 'early', mid: 'middle', late: 'late' };

const ordinal = (round: number): string =>
  ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th'][round] ?? `${round}th`;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** "Gridiron Gang's", "Basement Dwellers'": team names are often plural. */
const possessive = (name: string) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

/** The side that gained most on the other since the trade, in a two-sided one. */
function swingOf(trade: HindsightTrade) {
  if (trade.sides.length !== 2 || trade.thenDate === trade.nowDate) return null;
  const [a, b] = trade.sides;
  const swing = a.now - a.then - (b.now - b.then);
  if (swing === 0) return null;
  return swing > 0 ? { gainer: a, other: b, points: swing } : { gainer: b, other: a, points: -swing };
}

export function TradeHindsight({
  transactions,
  loading,
  failed,
  seasons,
  orders,
  now,
  numQbs,
  currentSeason,
  myRosterId,
  rosterNames,
  playerOf,
  names,
}: Props) {
  // Same key as the panel's chart and Market movers: one fetch between them.
  const query = useQuery({
    queryKey: ['valueHistory', numQbs],
    queryFn: () => fetchValueHistory(numQbs),
    staleTime: Infinity,
    retry: 1,
  });
  const [showAll, setShowAll] = useState(false);

  // Keyed on primitives: the caller rebuilds `now` on every render.
  const { season: nowSeason, week: nowWeek } = now;
  const report = useMemo(
    () =>
      transactions && query.data
        ? tradeHindsight({
            transactions: transactions.transactions,
            history: query.data,
            seasons,
            orders,
            now: { season: nowSeason, week: nowWeek },
          })
        : null,
    [transactions, query.data, seasons, orders, nowSeason, nowWeek],
  );

  if (query.isPending || (loading && !transactions)) {
    return <div className="skeleton h-64 w-full rounded-card" aria-hidden="true" />;
  }
  // No price history or no trade feed: nothing else on the tab depends on it.
  if (failed || !transactions || !report) return null;

  const teamName = (season: string, rosterId: number) =>
    transactions.managers.get(season)?.get(rosterId)?.teamName ??
    rosterNames.get(rosterId) ??
    `Team ${rosterId}`;
  // The weekly post above names managers, the history below both, so each
  // side here carries both: the team in its header, the manager under it.
  const managerName = (season: string, rosterId: number) =>
    transactions.managers.get(season)?.get(rosterId)?.name ?? null;
  const isMine = (season: string, rosterId: number) =>
    season === currentSeason && rosterId === myRosterId;

  const biggest = report.trades
    .map((trade) => ({ trade, swing: swingOf(trade) }))
    .filter((s) => s.swing !== null)
    .sort((a, b) => b.swing!.points - a.swing!.points)[0];

  const shown = showAll ? report.trades : report.trades.slice(0, FIRST);

  return (
    <section className="card" aria-labelledby="trade-hindsight-heading">
      <h3 id="trade-hindsight-heading" className="font-display text-xl font-bold tracking-tight">
        Trade hindsight
      </h3>
      <p className="mt-1 text-sm text-muted">
        {report.trades.length === 0
          ? `No trades since ${shortDate(report.since)}, when the app began keeping prices.`
          : `Every trade since ${shortDate(report.since)}: what each side got, at FantasyCalc's price on the day and on ${shortDate(report.through)}.`}
      </p>

      {biggest?.swing && (
        <p className="mt-3 font-display text-lg font-bold tracking-tight">
          Biggest swing: {teamName(biggest.trade.season, biggest.swing.gainer.rosterId)} gained{' '}
          {formatValue(biggest.swing.points)} on{' '}
          {teamName(biggest.trade.season, biggest.swing.other.rosterId)} in their{' '}
          {shortDate(isoDay(biggest.trade.created))} trade.
        </p>
      )}

      {report.trades.length > 0 && (
        <ul className="mt-4 space-y-3">
          {shown.map((trade) => (
            <TradeRow
              key={trade.id}
              trade={trade}
              teamName={teamName}
              managerName={managerName}
              isMine={isMine}
              playerOf={playerOf}
              names={names}
              positions={transactions.positions}
              showSeason={trade.season !== currentSeason}
            />
          ))}
        </ul>
      )}

      {report.trades.length > FIRST && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-accent fine:min-h-8"
        >
          {showAll ? 'Show the newest five' : `Show all ${report.trades.length} trades`}
        </button>
      )}

      <details className="group mt-4 text-sm text-muted">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium text-accent fine:min-h-8 [&::-webkit-details-marker]:hidden">
          About these figures
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-4 w-4 transition-transform group-open:rotate-180"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </summary>
        <div className="mt-2 space-y-2">
          <p>
            The market&apos;s dynasty price in a 10-team PPR{' '}
            {numQbs === 2 ? 'superflex' : '1QB'} league, before this league&apos;s adjustment, so
            these figures won&apos;t match the values elsewhere in the app. &ldquo;On the day&rdquo;
            is the weekly price in force when the trade was proposed.
          </p>
          <p>
            A pick for the next draft is priced as early, middle or late in its round, from where
            the team it came from stood: its record going into the week of the trade, and its
            record now
            {orders.length > 0 ? ', or the draft order once the league has set one' : ''}. A pick
            further out, or traded before any game was played, takes the round&apos;s average at
            both ends.
          </p>
          <p>
            A player FantasyCalc stopped listing counts as nothing: it lists about 400 players,
            and the ones it drops were worth very little. Kickers, defences and FAAB aren&apos;t
            priced. A swing is one side&apos;s gain less the other&apos;s.
          </p>
          {report.before > 0 && (
            <p>
              The league&apos;s {formatValue(report.before)} earlier{' '}
              {report.before === 1 ? 'trade is' : 'trades are'} not shown. FantasyCalc publishes
              no past prices, and the app began keeping them on {shortDate(report.since)}.
            </p>
          )}
          <p>
            This is a record of what the market did, not a verdict. Over the weeks kept so far, a
            player&apos;s price moving in one span has said little about where it went next.
          </p>
        </div>
      </details>
    </section>
  );
}

function TradeRow({
  trade,
  teamName,
  managerName,
  isMine,
  playerOf,
  names,
  positions,
  showSeason,
}: {
  trade: HindsightTrade;
  teamName: (season: string, rosterId: number) => string;
  managerName: (season: string, rosterId: number) => string | null;
  isMine: (season: string, rosterId: number) => boolean;
  playerOf: (id: string) => Player | undefined;
  names: Map<string, HistoryPlayer>;
  positions: ReadonlyMap<string, string>;
  showSeason: boolean;
}) {
  const fresh = trade.thenDate === trade.nowDate;
  return (
    <li className="rounded-xl border border-line bg-raised p-3 text-sm">
      <p className="text-xs text-subtle">
        {shortDate(isoDay(trade.created))}
        {showSeason ? `, ${trade.season}` : ''} · week {trade.week}
      </p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {trade.sides.map((side) => (
          <SideBlock
            key={side.rosterId}
            side={side}
            trade={trade}
            name={teamName(trade.season, side.rosterId)}
            manager={managerName(trade.season, side.rosterId)}
            mine={isMine(trade.season, side.rosterId)}
            teamName={teamName}
            playerOf={playerOf}
            names={names}
            positions={positions}
          />
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">
        {fresh
          ? `Made after the latest weekly price, ${shortDate(trade.nowDate)}, so nothing has moved yet.`
          : comparison(trade, teamName)}
      </p>
      {trade.partial && (
        <p className="mt-1 text-xs text-subtle">
          A pick in this trade is no longer priced, most likely because it has been drafted. It is
          left out of both totals.
        </p>
      )}
    </li>
  );
}

/**
 * "Team A's side is worth 1,133 more today, against 1,241 on the day." The side
 * ahead today leads the sentence; the day's gap follows in whichever form fits.
 */
function comparison(trade: HindsightTrade, teamName: (season: string, rosterId: number) => string) {
  if (trade.sides.length !== 2) return `Priced on ${shortDate(trade.thenDate)} and ${shortDate(trade.nowDate)}.`;
  const [x, y] = trade.sides;
  const [ahead, behind] = x.now >= y.now ? [x, y] : [y, x];
  const name = (s: HindsightSide) => possessive(teamName(trade.season, s.rosterId));
  const today = ahead.now - behind.now;
  const then = ahead.then - behind.then;
  const leaderThen = then > 0 ? ahead : behind;
  const onTheDay =
    then === 0
      ? 'the two were level on the day'
      : `on the day, ${name(leaderThen)} was worth ${formatValue(Math.abs(then))} more`;
  if (today === 0) return `Both sides are worth the same today; ${onTheDay}.`;
  if (then > 0) {
    return `${name(ahead)} side is worth ${formatValue(today)} more today, against ${formatValue(then)} on the day.`;
  }
  return `${name(ahead)} side is worth ${formatValue(today)} more today; ${onTheDay}.`;
}

function SideBlock({
  side,
  trade,
  name,
  manager,
  mine,
  teamName,
  playerOf,
  names,
  positions,
}: {
  side: HindsightSide;
  trade: HindsightTrade;
  name: string;
  manager: string | null;
  mine: boolean;
  teamName: (season: string, rosterId: number) => string;
  playerOf: (id: string) => Player | undefined;
  names: Map<string, HistoryPlayer>;
  positions: ReadonlyMap<string, string>;
}) {
  const change = side.now - side.then;
  const fresh = trade.thenDate === trade.nowDate;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <p className="min-w-0 truncate font-semibold">
          {name}
          {mine && <span className="font-normal text-subtle"> · you</span>}
        </p>
        <p className="shrink-0 tabular">
          <span className="font-display text-base font-bold">{formatValue(side.now)}</span>
          {!fresh && change !== 0 && (
            <span className="ml-1.5 text-xs font-semibold">
              <span
                aria-hidden="true"
                className={`mr-0.5 ${change > 0 ? 'text-positive' : 'text-negative'}`}
              >
                {change > 0 ? '▲' : '▼'}
              </span>
              {signedValue(change)}
            </span>
          )}
        </p>
      </div>
      <p className="truncate text-xs text-subtle tabular">
        {manager && `${manager} · `}worth {formatValue(side.then)} on {shortDate(trade.thenDate)}
      </p>
      <ul className="mt-2 space-y-1.5">
        {side.got.map((asset, i) => (
          <AssetLine
            key={i}
            asset={asset}
            season={trade.season}
            teamName={teamName}
            playerOf={playerOf}
            names={names}
            positions={positions}
          />
        ))}
      </ul>
    </div>
  );
}

const CHIP = 'inline-flex w-11 shrink-0 justify-center rounded px-1.5 py-0.5 text-xs font-semibold';

function AssetLine({
  asset,
  season,
  teamName,
  playerOf,
  names,
  positions,
}: {
  asset: HindsightAsset;
  season: string;
  teamName: (season: string, rosterId: number) => string;
  playerOf: (id: string) => Player | undefined;
  names: Map<string, HistoryPlayer>;
  positions: ReadonlyMap<string, string>;
}) {
  if (asset.kind === 'budget') {
    return (
      <li className="flex items-center gap-2">
        <span className={`${CHIP} bg-line text-muted`}>FAAB</span>
        <span className="min-w-0 flex-1 truncate">${asset.amount}</span>
        <span className="shrink-0 text-xs text-subtle">not priced</span>
      </li>
    );
  }

  if (asset.kind === 'pick') {
    // Whose pick it was goes on the second line with where it falls: on a
    // phone the first line has room for "2027 2nd" and little else.
    const from =
      asset.originalRosterId === null ? null : possessive(teamName(season, asset.originalRosterId));
    const where =
      asset.tierThen && asset.tierNow
        ? asset.tierThen === asset.tierNow
          ? TIER[asset.tierNow]
          : `${TIER[asset.tierThen]} → ${TIER[asset.tierNow]}`
        : 'round average';
    return (
      <li className="flex items-center gap-2">
        <span className={`${CHIP} bg-line text-muted`}>PICK</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">
            {asset.season} {ordinal(asset.round)}
          </span>
          <span className="block text-xs break-words text-subtle">
            {from ? `${from} · ${where}` : where}
          </span>
        </span>
        <Prices then={asset.then} now={asset.now} gone="no longer priced" />
      </li>
    );
  }

  const player = playerOf(asset.playerId);
  const known = names.get(asset.playerId);
  const position = player?.position ?? known?.position ?? positions.get(asset.playerId);
  const style = isPosition(position) ? POSITION_STYLES[position] : null;
  return (
    <li className="flex items-center gap-2">
      <span className={`${CHIP} ${style ? style.chip : 'bg-line text-muted'}`}>
        {style ? style.label : '—'}
      </span>
      {player ? (
        <PlayerName player={player} className="min-w-0 flex-1 truncate" />
      ) : (
        <span className="min-w-0 flex-1 truncate">{known?.name ?? 'Unknown player'}</span>
      )}
      <Prices then={asset.then} now={asset.now} gone="unlisted" />
    </li>
  );
}

/** "1,446 → 1,351", saying which end FantasyCalc did not list. */
function Prices({ then, now, gone }: { then: number | null; now: number | null; gone: string }) {
  if (then === null && now === null) {
    return <span className="shrink-0 text-xs text-subtle">not priced</span>;
  }
  return (
    <span className="shrink-0 text-xs text-subtle tabular">
      {then === null ? 'unlisted' : formatValue(then)} → {now === null ? gone : formatValue(now)}
    </span>
  );
}
