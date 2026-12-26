import type { RecapPickup, RecapTrade, SeasonRecap } from '../engine/seasonRecap';
import type { HindsightAsset } from '../engine/tradeHindsight';
import { list, points, recordOf, type ChatLines, type PostItem } from './postText';
import { shortDate } from './trendText';

/**
 * The season recap (#227) as words, for the same text, image and preview the
 * weekly post has.
 *
 * Read in a league chat, about somebody else as often as not, so it says what
 * the team did and never "you".
 */

/** A week is worth calling one of the league's best only this near the top. */
const TOP_WEEKS = 5;

const COUNT: Record<number, string> = { 2: 'two', 3: 'three', 4: 'four' };

/** Two sides of a trade within this share of each other are worth the same. */
const LEVEL = 3;

const ordinal = (n: number) =>
  n % 100 >= 11 && n % 100 <= 13 ? `${n}th` : `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** "the most", "the 2nd most": first place needs no number. */
const nth = (rank: number, what: string) => (rank === 1 ? `the ${what}` : `the ${ordinal(rank)} ${what}`);

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function headline(r: SeasonRecap): string {
  const record = recordOf(r);
  if (r.finish === 1) return `${r.season} champion, at ${record}.`;
  if (r.finish === 2 && r.madePlayoffs) return `Lost the ${r.season} final, at ${record}.`;
  if (r.madePlayoffs) return `Finished ${ordinal(r.finish)} of ${r.teams}, at ${record}.`;
  return `Missed the playoffs: ${ordinal(r.finish)} of ${r.teams}, at ${record}.`;
}

function luckText({ games, won, expected }: NonNullable<SeasonRecap['schedule']>): string {
  const off = Math.round(Math.abs(won - expected));
  if (off === 0) {
    return 'Neither good nor bad. Playing every team every week, those scores would have won about as many.';
  }
  const fair = won > expected ? won - off : won + off;
  return (
    `About ${plural(off, 'win')} ${won > expected ? 'lucky' : 'unlucky'}. ` +
    `Playing every team every week, those scores would have won about ${fair} of ${games}.`
  );
}

function pickupText(p: RecapPickup): string {
  // Sleeper files every move from February to opening week under week 1.
  const when = p.week <= 1 ? 'before week 2' : `in week ${p.week}`;
  const how = p.bid === null ? `picked up ${when}` : `claimed for $${p.bid} ${when}`;
  return `${p.player}, ${how}. ${points(p.points)} points in ${plural(p.starts, 'start')}.`;
}

/**
 * One side of a trade against the other, said two ways: before "what went
 * out", and on its own.
 */
function against(got: number, gave: number): { than: string; alone: string } {
  // Only possible now, once everything that went out has left the market's list.
  if (gave <= 0) return { than: 'far more than', alone: 'far more' };
  const share = Math.round((got / gave - 1) * 100);
  if (Math.abs(share) < LEVEL) return { than: 'about the same as', alone: 'about the same' };
  if (share >= 100) {
    const times = `${(got / gave).toFixed(1)} times`;
    return { than: times, alone: `${times} as much` };
  }
  const gap = `${Math.abs(share)}% ${share > 0 ? 'more' : 'less'}`;
  return { than: `${gap} than`, alone: gap };
}

/** Null when the trade has not moved far enough to say anything. */
function tradeText(trade: RecapTrade, nameOf: (id: string) => string | null): string | null {
  const now = against(trade.now.got, trade.now.gave);
  const then = against(trade.then.got, trade.then.gave);
  if (now.alone === then.alone) return null;
  const name = (asset: HindsightAsset) =>
    asset.kind === 'player'
      ? (nameOf(asset.playerId) ?? 'a player')
      : asset.kind === 'pick'
        ? `a ${asset.season} ${ordinal(asset.round)}`
        : `$${asset.amount} of FAAB`;
  // Two seconds from different teams are "two 2027 2nds", not the same line twice.
  const side = (assets: HindsightAsset[]) => {
    const counts = new Map<string, number>();
    for (const asset of assets) counts.set(name(asset), (counts.get(name(asset)) ?? 0) + 1);
    return list(
      [...counts].map(([what, n]) =>
        n === 1 ? what : `${COUNT[n] ?? n} ${what.replace(/^a /, '')}s`,
      ),
    );
  };
  const day = shortDate(new Date(trade.created).toISOString().slice(0, 10));
  return (
    `Got ${side(trade.got)} for ${side(trade.gave)} on ${day}. ` +
    `What came in is now worth ${now.than} what went out. On the day it was worth ${then.alone}.`
  );
}

export function recapLines(
  r: SeasonRecap,
  leagueName: string,
  nameOf: (id: string) => string | null,
): ChatLines {
  const items: PostItem[] = [
    { label: 'Points scored', text: `${points(r.pointsFor)}, ${nth(r.pointsRank, 'most')} of ${r.teams} teams.` },
  ];
  const add = (label: string, text: string | null) => {
    if (text) items.push({ label, text });
  };

  if (r.schedule) add('Luck with the schedule', luckText(r.schedule));
  if (r.bestWeek) {
    const { week, points: scored, opponent, opponentPoints, rank } = r.bestWeek;
    const result = scored > opponentPoints ? 'beat' : scored < opponentPoints ? 'still lost to' : 'tied';
    const top = rank <= TOP_WEEKS ? ` It was ${nth(rank, 'highest score')} in the league all season.` : '';
    add('Best week', `${points(scored)} in week ${week}, and ${result} ${opponent} (${points(opponentPoints)}).${top}`);
  }
  if (r.call) {
    const { week, started, benched, decidedBy } = r.call;
    const won = decidedBy === null ? '' : `, in a win by ${points(decidedBy)}`;
    add(
      'Best lineup call',
      `Started ${started.name} over ${benched.name} in week ${week}: ${points(started.points)} to ${points(benched.points)}${won}. ` +
        `${benched.name} had been averaging more, ${benched.average.toFixed(1)} to ${started.average.toFixed(1)}.`,
    );
  }
  if (r.pickup) add('Best pickup', pickupText(r.pickup));
  const since = r.tradesSince ? ` since ${shortDate(r.tradesSince)}` : '';
  if (r.bestTrade) add(`Trade that aged best${since}`, tradeText(r.bestTrade, nameOf));
  if (r.worstTrade) add(`Trade that aged worst${since}`, tradeText(r.worstTrade, nameOf));
  if (r.bench) {
    const { total, rank, of, worst } = r.bench;
    const place = rank <= of / 2 ? nth(rank, 'fewest') : nth(of - rank + 1, 'most');
    const bad = worst
      ? ` The worst week was week ${worst.week}, ${points(worst.gap)} short` +
        (worst.player ? ` with ${worst.player} benched for ${points(worst.playerPoints)}.` : '.')
      : '';
    add('Left on the bench', `${points(total)} points, ${place} of ${of} teams.${bad}`);
  }

  return {
    title: r.teamName,
    // A manager who never named the team has their own name as the title already.
    subtitle: [r.managerName === r.teamName ? null : r.managerName, leagueName, r.season]
      .filter(Boolean)
      .join(' · '),
    headline: headline(r),
    items,
  };
}
