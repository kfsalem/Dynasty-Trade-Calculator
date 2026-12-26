import { useState } from 'react';
import { PlayerName } from './PlayerName';
import { PlayerAvatar } from './PlayerAvatar';
import type { RosterSummary, ValuedPlayer } from '../engine/rosterValue';
import type { SnapShare } from '../engine/snapShare';
import type { Opportunity } from '../engine/opportunity';
import type { PlayerRole } from '../engine/role';
import type { ActivityAdjustment } from '../engine/activityFactor';
import { injuryNote } from '../engine/availability';
import type { League, Position } from '../types';
import { SnapShareCell } from './SnapShareCell';
import { UsageCell } from './UsageCell';
import { RoleMarker } from './RoleMarker';
import { ActivityMarker } from './ActivityMarker';
import {
  POSITION_ORDER,
  POSITION_STYLES,
  formatAge,
  formatInjury,
  formatSlot,
  formatValue,
} from '../lib/format';
import { UnvaluedCell } from './UnvaluedCell';

interface Props {
  summary: RosterSummary;
  league: League;
  rank: number;
  /** Starter value of the top-ranked roster, for the comparison bar. */
  topStarterValue: number;
  /** Highlights the claimed team so it's findable at a glance. */
  isMine?: boolean;
  /** Snap shares by Sleeper id. Undefined until the static file loads. */
  snaps?: Map<string, SnapShare>;
  /** Position-appropriate opportunity metrics by Sleeper id. */
  usage?: Map<string, Opportunity>;
  /** Role from snap share, cross-checked against the published chart. */
  roles?: Map<string, PlayerRole>;
  /** Season the published chart covers, for the role description. */
  chartSeason?: number | null;
  /** What a changing role did to each value, keyed by Sleeper id. */
  adjustments?: Map<string, ActivityAdjustment>;
  /** Positions the value source prices, so an unvalued player can say which. */
  priced?: Set<Position>;
  /**
   * Whether rows carry the snap, usage and activity columns (#68). Off by
   * default: the player panel holds all three in full, so the columns are for
   * scanning a roster, not a cost every row pays.
   */
  showUsage?: boolean;
}

function PlayerLine({
  entry,
  scale,
  snaps,
  usage,
  roles,
  chartSeason,
  adjustments,
  priced,
  showUsage = false,
}: {
  entry: ValuedPlayer;
  /**
   * Which number to show. The lineup is a win-now question and the bench is an
   * asset one, so each list shows the figure its own heading totals — a row
   * that did not add up to the number above it would read as a bug.
   */
  scale: 'winNow' | 'dynasty';
  snaps?: Map<string, SnapShare>;
  usage?: Map<string, Opportunity>;
  roles?: Map<string, PlayerRole>;
  chartSeason?: number | null;
  adjustments?: Map<string, ActivityAdjustment>;
  priced?: Set<Position>;
  showUsage?: boolean;
}) {
  const role = roles?.get(entry.player.id);
  const style = POSITION_STYLES[entry.player.position];
  return (
    <>
      <PlayerAvatar player={entry.player} size="sm" />
      <span
        className={`inline-flex w-11 shrink-0 justify-center rounded px-1.5 py-0.5 text-xs font-semibold ${style.chip}`}
      >
        {style.label}
      </span>
      {/* Four columns of numbers leave a long name truncating, so the full one
          stays available on hover rather than being lost. */}
      <span className="min-w-0 flex-1 truncate">
        <PlayerName player={entry.player} />
        {entry.player.team ? (
          <span className="ml-1.5 text-xs text-subtle">{entry.player.team}</span>
        ) : (
          <span className="ml-1.5 text-xs text-subtle">FA</span>
        )}
        {/* Season-ending statuses carry the badge in solid red and week-to-week
            ones in a lighter weight, because after R9 the two mean different
            things to the numbers on the same row: one player has been left out
            of the lineup entirely and the other has not been touched. The
            tooltip says which, in as many words. */}
        {entry.player.injury ? (
          <span
            className={`ml-1.5 text-xs font-semibold ${
              entry.available ? 'text-caution' : 'text-negative'
            }`}
            title={injuryNote(entry.player.injury)}
          >
            {formatInjury(entry.player.injury)}
          </span>
        ) : null}
      </span>
      {/* Outside the name span on purpose: inside it, a long name truncated
          the badge away entirely. */}
      <RoleMarker role={role} chartSeason={chartSeason ?? null} />
      {showUsage && (
        <>
          <SnapShareCell share={snaps?.get(entry.player.id)} role={role} chartSeason={chartSeason} />
          <UsageCell usage={usage?.get(entry.player.id)} />
          <ActivityMarker adjustment={adjustments?.get(entry.player.id)} />
        </>
      )}
      {entry.valued ? (
        /* Both scales wherever they fit, with the one this list totals in the
           darker weight. Showing only the list's own scale meant the same player read
           417 on the bench and 5 in the lineup two inches away, with nothing on
           the row to say those were different questions. The gap between them
           is the most interesting thing about a player, not a detail to hide
           behind a hover. A phone has room for one beside the name, so it gets
           the one the heading adds up; the player panel has both. */
        <span
          className="shrink-0 tabular-nums"
          title={`Dynasty ${formatValue(entry.value)} — what he is worth to hold. Win-now ${formatValue(entry.winNowValue)} — what he does for this lineup this season.`}
        >
          <span className={scale === 'dynasty' ? 'text-muted' : 'hidden text-subtle sm:inline'}>
            {formatValue(entry.value)}
          </span>
          <span className="hidden text-subtle sm:inline"> · </span>
          <span className={scale === 'winNow' ? 'text-muted' : 'hidden text-subtle sm:inline'}>
            {formatValue(entry.winNowValue)}
          </span>
        </span>
      ) : (
        <UnvaluedCell
          position={entry.player.position}
          priced={priced}
          className="shrink-0 text-right tabular-nums text-subtle"
        />
      )}
    </>
  );
}

/**
 * How a roster's dynasty value splits across the positions.
 *
 * It was a 6px strip on every closed card, coloured by position and saying
 * nothing else (#214). It cannot be labelled there: a 1% share is three pixels
 * wide on a phone. So it is part of the opened card, with its letters.
 *
 * `gap-0.5` is load-bearing, not styling. On a dark surface WR's amber and RB's
 * emerald sit at dE 7.9 under protanopia — inside the 6-8 band the palette
 * validator permits *only* with secondary encoding. The 2px gap in the surface
 * colour, and the letters below, are that encoding. See DESIGN-SYSTEM.md §4.3.
 */
function PositionMix({ mix }: { mix: { position: Position; share: number }[] }) {
  return (
    <div className="mb-6">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-subtle">
        Dynasty value by position
      </h4>
      <div className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {mix.map(({ position, share }) => (
          <div
            key={position}
            className={POSITION_STYLES[position].bar}
            style={{ width: `${share}%` }}
          />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {mix.map(({ position, share }) => (
          <li key={position} className="flex items-center gap-1.5">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-sm ${POSITION_STYLES[position].bar}`}
              aria-hidden="true"
            />
            <span className="font-semibold">{POSITION_STYLES[position].label}</span>
            <span className="tabular text-muted">
              {share < 1 ? 'under 1%' : `${Math.round(share)}%`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TeamCard({
  summary,
  league,
  rank,
  topStarterValue,
  isMine,
  snaps,
  usage,
  roles,
  chartSeason,
  adjustments,
  priced,
  showUsage = false,
}: Props) {
  const [open, setOpen] = useState(false);

  const roster = league.rosters.find((r) => r.rosterId === summary.rosterId);
  if (!roster) return null;

  const bench = summary.players.filter((p) => !summary.starterIds.has(p.player.id));
  // Named under the lineup rather than left to be inferred from a badge in the
  // bench column. A good player missing from a lineup with no explanation is
  // indistinguishable from a bug, and these are the rosters' best players often
  // enough that somebody would have reported it as one.
  const heldOut = summary.players.flatMap((entry) =>
    !entry.available && entry.player.injury
      ? [{ player: entry.player, injury: entry.player.injury }]
      : [],
  );
  const positionTotal = POSITION_ORDER.reduce(
    (sum, pos) => sum + (summary.byPosition[pos] ?? 0),
    0,
  );
  const mix = POSITION_ORDER.map((position) => ({
    position,
    share: positionTotal > 0 ? ((summary.byPosition[position] ?? 0) / positionTotal) * 100 : 0,
  })).filter(({ share }) => share > 0);
  // Starting slots, kicker and defence aside, with nobody the market prices.
  const gaps = summary.lineup.filter(
    ({ slot, entry }) => slot !== 'K' && slot !== 'DEF' && !entry?.valued,
  ).length;
  const barWidth = topStarterValue > 0 ? (summary.starterValue / topStarterValue) * 100 : 0;

  return (
    <div
      className={`card !p-0 overflow-hidden ${
        isMine ? 'ring-2 ring-accent ring-offset-2' : ''
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        /*
          Wraps below `sm`, and the value block is what wraps.

          At 375px this row was rank + avatar + name + a 150px value block +
          chevron inside 343px of card, which left the team name 45px and
          rendered the whole standings table as "S…", "Ic…", "P…" — ten rosters
          nobody could tell apart. Sending the value to its own line gives the
          name ~223px, which fits every team name in the test league.

          `order-last` rather than DOM reordering, so the desktop row keeps
          value-then-chevron and the markup stays in reading order.
        */
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 p-4 text-left transition-colors hover:bg-page sm:flex-nowrap sm:gap-x-4 sm:p-5"
      >
        <span className="w-7 shrink-0 font-display text-2xl font-extrabold tabular-nums text-subtle">
          {rank}
        </span>

        {roster.avatar ? (
          <img
            src={roster.avatar}
            alt=""
            loading="lazy"
            className="h-10 w-10 shrink-0 rounded-full bg-page object-cover"
          />
        ) : (
          <span className="h-10 w-10 shrink-0 rounded-full bg-line" aria-hidden="true" />
        )}

        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">
            {roster.teamName}
            {isMine && (
              <span className="ml-2 rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent">
                You
              </span>
            )}
          </span>
          <span className="block truncate text-sm text-subtle">
            {roster.ownerName} · {roster.wins}-{roster.losses}
            {roster.ties > 0 ? `-${roster.ties}` : ''} · avg {formatAge(summary.weightedAge)}
          </span>
        </span>

        {/*
          One line of its own on a phone, laid out as figure-then-caption rather
          than stacked: a right-aligned two-line block under the name wastes the
          width it just took, and the caption reads as a footnote to the number
          when it sits beside it.
        */}
        <span className="order-last flex w-full items-baseline justify-between gap-2 pl-9 sm:order-none sm:block sm:w-auto sm:shrink-0 sm:pl-0 sm:text-right">
          <span className="block font-display text-xl font-bold tabular-nums">
            {formatValue(summary.starterValue)}
          </span>
          <span className="sr-only">win-now value of the best lineup</span>
          {/*
            Only the exception. What the figure is, and that kickers and
            defences are not in it, is said once above the list (#212). A slot
            this roster cannot fill with anyone the market prices is about this
            roster alone, and it is why the figure is low.
          */}
          {gaps > 0 && (
            <span className="block text-xs text-subtle">
              {gaps} starting {gaps === 1 ? 'slot counts' : 'slots count'} as zero
            </span>
          )}
        </span>

        <svg
          className={`h-5 w-5 shrink-0 text-subtle transition-transform ${open ? 'rotate-180' : ''}`}
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {/* Starter strength relative to the strongest roster in the league. */}
      <div className="h-1 w-full bg-page">
        <div className="h-full bg-accent" style={{ width: `${barWidth}%` }} />
      </div>

      {open && (
        <div className="border-t border-line bg-page p-4 sm:p-5">
          {mix.length > 0 && <PositionMix mix={mix} />}
          <div className="grid gap-6 sm:grid-cols-2">
            {/* `min-w-0`, or the rows push past the card and lose their values. */}
            <div className="min-w-0">
              <h4
                className="flex items-baseline justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-subtle"
                title="What this lineup does for you this season. Aging starters are worth more here than their dynasty price says; prospects are worth less."
              >
                <span>Best lineup · win-now {formatValue(summary.starterValue)}</span>
                <span className="hidden shrink-0 font-normal normal-case tracking-normal text-subtle sm:inline">
                  dyn · <span className="text-muted">now</span>
                </span>
              </h4>
              <ul className="mt-3 space-y-1.5 text-sm">
                {summary.lineup.map((assignment, i) => (
                  <li key={`${assignment.slot}-${i}`} className="flex items-center gap-2">
                    <span className="w-10 shrink-0 text-xs font-medium text-subtle sm:w-12">
                      {formatSlot(assignment.slot)}
                    </span>
                    {assignment.entry ? (
                      <PlayerLine
                        entry={assignment.entry}
                        scale="winNow"
                        snaps={snaps}
                        usage={usage}
                        roles={roles}
                        chartSeason={chartSeason}
                        adjustments={adjustments}
                        priced={priced}
                        showUsage={showUsage}
                      />
                    ) : (
                      <span className="flex-1 italic text-subtle">empty</span>
                    )}
                  </li>
                ))}
              </ul>
              {heldOut.length > 0 && (
                <p className="mt-3 text-xs text-subtle">
                  Held out of this lineup:{' '}
                  {heldOut.map(({ player, injury }, i) => (
                    <span key={player.id}>
                      {i > 0 && ', '}
                      <span title={injuryNote(injury)}>
                        {player.name} ({formatInjury(injury)})
                      </span>
                    </span>
                  ))}
                  . Out for the season, so the best lineup is built without them — nothing
                  about what they are worth as assets has changed.
                </p>
              )}
            </div>

            <div className="min-w-0">
              <h4
                className="flex items-baseline justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-subtle"
                title="What the bench is worth as assets, on the dynasty scale — a prospect who cannot start yet is still something you can trade."
              >
                <span>
                  Bench · dynasty {formatValue(summary.benchValue)} ({bench.length})
                </span>
                <span className="hidden shrink-0 font-normal normal-case tracking-normal text-subtle sm:inline">
                  <span className="text-muted">dyn</span> · now
                </span>
              </h4>
              <ul className="mt-3 space-y-1.5 text-sm">
                {bench.length === 0 && <li className="text-subtle">No bench players.</li>}
                {bench.slice(0, 15).map((entry) => (
                  <li key={entry.player.id} className="flex items-center gap-2">
                    <PlayerLine
                      entry={entry}
                      scale="dynasty"
                      snaps={snaps}
                      usage={usage}
                      roles={roles}
                      chartSeason={chartSeason}
                      adjustments={adjustments}
                      priced={priced}
                      showUsage={showUsage}
                    />
                  </li>
                ))}
                {bench.length > 15 && (
                  <li className="pt-1 text-xs text-subtle">
                    + {bench.length - 15} more
                  </li>
                )}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
