import type { DraftPick, Player, Position, TradeAnalysis, TradeSideResult } from '../types';
import {
  AGE_CLIFF,
  HORIZON_YEARS,
  SKILL_POSITIONS,
  analyzeTeam,
  retention,
  type ContentionProfile,
  type Quadrant,
  type SeasonOdds,
  type TeamAnalysis,
} from './analysis';
import { blend, type Learned } from './learned';
import { countPhrase, type Countable } from '../lib/learnedText';
import { appetiteFor, managerFor, partnership, type ManagerModel } from './managers';
import type { FreeAgent } from './freeAgents';
import { picksForRoster } from './picks';
import { CLEAR_MARGIN, relativeMargin } from './startSit';
import { tradeWindow } from './tradeWindow';
import {
  bestLineup,
  byValue,
  slotEligibility,
  valuePlayers,
  type RosterSummary,
} from './rosterValue';
import type { SlotStrength } from './rosterDepth';
import { evaluateTrade, rosterCap, type TradeContext } from './trade';
import type { RoleTrend, RoleTrends } from './roleTrend';

/**
 * Trade suggestions: search the league for offers that help both sides.
 *
 * The hard part is not finding trades that help *you* — that is one line of
 * arithmetic. It is finding ones the other manager would actually accept. An
 * offer nobody takes is worth nothing, so every candidate here must clear a
 * two-sided bar, and every suggestion ships with the reason the other side says
 * yes, stated in their terms.
 */

/**
 * `value` is league-adjusted — what the asset is worth to the team holding it.
 * `marketValue` is what the other manager will quote. Packages are balanced on
 * the market figure, so an offer looks fair in the terms it will be judged in,
 * while whether it helps is decided on the league-adjusted one.
 */
export type TradeAsset =
  | {
      kind: 'player';
      id: string;
      label: string;
      value: number;
      marketValue: number;
      player: Player;
    }
  | {
      kind: 'pick';
      id: string;
      label: string;
      value: number;
      marketValue: number;
      pick: DraftPick;
    };

export interface SideBenefit {
  /** Change in the best lineup this team could field today, in win-now units. */
  now: number;
  /**
   * Change in the age-decayed lineup three years out, plus pick value moved.
   * Dynasty units — picks and prospects have no win-now value to move.
   */
  future: number;
  /**
   * `now` and `future` weighted by this team's contention window.
   *
   * A weighted blend of two scales, and honestly so: the weights are a
   * statement about how much a manager cares about each question, not a claim
   * that the units are the same. It exists to be compared against other
   * packages for the same team, which is the only comparison it is used for.
   */
  total: number;
  quadrant: Quadrant;
}

export interface SuggestedTrade {
  /** Stable key from the asset ids on both sides. Identity, and the final dedupe. */
  id: string;
  /**
   * The players this package actually moves into or out of a lineup, as a key.
   *
   * What makes two offers to the same partner *the same idea*, which is a
   * coarser question than whether they are the same package. Picks and
   * makeweights are omitted: both exist to balance the arithmetic, and a card
   * that differs only in which of them is attached prints the same four numbers
   * as the one above it. See `buildSuggestion`.
   */
  shape: string;
  partnerRosterId: number;
  partnerName: string;
  /** Assets leaving your roster. */
  give: TradeAsset[];
  /** Assets coming back. */
  get: TradeAsset[];
  analysis: TradeAnalysis;
  myBenefit: SideBenefit;
  theirBenefit: SideBenefit;
  score: number;
  /**
   * How much more, or less, than average this partner trades — the factor in
   * `score`. Null when the league has published no transaction history, where
   * the ranking is exactly what it was before this existed.
   */
  acceptance: Learned<number> | null;
  /** Why this is worth doing for you. */
  rationale: string[];
  /** Why the other manager accepts. The half no major calculator shows. */
  whyTheySayYes: string[];
  /**
   * Players a side has to release to make room, when the package brings back
   * more bodies than a full roster holds (#138). Empty for most offers.
   */
  drops: RosterDrop[];
}

/** One player released to make room for a trade. See `chooseDrops`. */
export interface RosterDrop {
  rosterId: number;
  player: Player;
  /** His dynasty value — what releasing him gives up as an asset. */
  value: number;
}

/**
 * Why the packages that did not become offers failed, counted.
 *
 * Measured on a live league for #133, the engine's one-line excuse for an
 * empty result — "they leave the other team worse off, or the gain is too
 * small" — named the two smallest reasons and missed the largest: about half
 * of all packages cannot be made even at all. An empty list is an answer, and
 * the reader deserves the actual breakdown behind it.
 *
 * Each rejected package is counted once, under the first test it failed, in the
 * order the tests run.
 */
export interface Rejections {
  /** Could not be brought within tolerance, even with a draft pick added. */
  unbalanced: number;
  /** Would leave one side over its roster limit. */
  overRoster: number;
  /** Would leave you, them, or both worse off. */
  someoneWorse: number;
  /** Helps both sides, but by less than the floor worth negotiating over. */
  tooSmall: number;
}

const noRejections = (): Rejections => ({
  unbalanced: 0,
  overRoster: 0,
  someoneWorse: 0,
  tooSmall: 0,
});

export interface SuggestionResult {
  trades: SuggestedTrade[];
  /** How many packages were built and evaluated, for an honest "searched N". */
  considered: number;
  /** Why the ones that did not become offers failed. */
  rejections: Rejections;
  /** Set when nothing cleared the bar, explaining what blocked it. */
  note: string | null;
}

export interface SuggestContext extends TradeContext {
  summaries: RosterSummary[];
  /**
   * Free agents this manager could claim instead of trading, when known.
   *
   * Already narrowed by `claimableFreeAgents`, so the engine can take the list
   * at face value: priced, and not an undrafted rookie class masquerading as
   * the waiver wire. Optional in the same way as `trends` and `managers` — the
   * board is allowed to fail to load, and the engine has to keep suggesting
   * trades without it.
   *
   * Free agents are priced through the same `applyReplacement` against the same
   * converged levels as every rostered player, so `winNowValue` compares
   * directly with no conversion. That is what makes the check honest rather
   * than a second opinion; see `engine/freeAgents`.
   */
  claimable?: FreeAgent[];
  /**
   * League-wide playoff odds, when a season is being played.
   *
   * Reaches every team's `ContentionProfile` through `analyzeTeam`, so both
   * sides of a proposed trade are weighted on the same evidence. Absent out of
   * season, and the engine is then exactly what it was.
   */
  season?: SeasonOdds;
  /**
   * Role trends, when activity data is available.
   *
   * Optional because the engine has to keep working without it — the static
   * activity files are allowed to fail to load, and a league that cannot value
   * a role change must still be able to suggest a trade.
   */
  trends?: RoleTrends;
  /**
   * What this league's managers actually do, from its own transaction feed.
   *
   * Optional in the same way and for the same reason as `trends`: the walk that
   * builds it is seventy requests and nothing renders on it, so the engine has
   * to produce the same suggestions without it — and does, since an absent
   * model shrinks every acceptance factor to exactly 1.0.
   */
  managers?: ManagerModel;
}

export interface SuggestOptions {
  maxResults?: number;
  /** Cap per partner so the list spans the league instead of one team's variations. */
  perPartner?: number;
  /** Largest raw-value gap, as a share of the bigger side, that still reads as fair. */
  tolerance?: number;
  /** Movable assets considered per team. Bounds the search at teams × k². */
  candidatesPerTeam?: number;
  /**
   * Smallest benefit worth proposing, as a share of that side's starting value.
   *
   * Without a floor the engine happily suggests a swap worth +172 to a roster
   * with 36,704 of starting value — arithmetically positive, but nobody opens
   * a trade negotiation over 0.5%. Both sides must clear it.
   */
  minBenefitShare?: number;
}

/**
 * How much each contention window cares about now versus later.
 *
 * This is what makes two-sided trades possible at all. Requiring both teams to
 * gain *starting-lineup strength* would rule out the single most common dynasty
 * trade — a rebuilder sending a veteran to a contender for picks — because
 * picks never start. A rebuilder is not trying to win now, so measuring their
 * gain in win-now units answers a question they did not ask.
 *
 * No weight drops below 0.35 on the present, deliberately. A model that scores
 * a bottom team purely on the future will happily recommend stripping it to the
 * studs, and a league where two teams have given up on the season is less fun
 * for the other eight — which is the actual product being built here. Rebuilds
 * are supposed to trade away the pieces that will not be there for the next
 * good team, not every piece that can be sold.
 */
export const WINDOW_WEIGHTS: Record<Quadrant, { now: number; future: number }> = {
  juggernaut: { now: 0.65, future: 0.35 },
  win_now: { now: 0.9, future: 0.1 },
  rebuilding: { now: 0.4, future: 0.6 },
  danger: { now: 0.35, future: 0.65 },
};

/**
 * The same four weights, read continuously instead of as a switch.
 *
 * The quadrant is a median split on each axis, so the table above jumps from
 * 0.9 to 0.35 between two teams that may be a percent apart in strength. On the
 * real ten-team league the sixth-placed roster sits four percent under the
 * median and was scored on every trade as though it had given up on the season,
 * while fifth was scored as a contender. Nothing about those two teams justifies
 * a two-and-a-half-fold difference in how much winning this year is worth to
 * them.
 *
 * Bilinear interpolation across the four corners fixes it without inventing a
 * new model: the corner values are exactly the table above, so an unambiguous
 * juggernaut and an unambiguous danger-zone team are scored precisely as before,
 * and a team in the middle of the league lands in the middle of the weights —
 * 0.575 now, which is the balance a mid-table dynasty roster actually wants.
 */
export function windowWeights(contention: ContentionProfile): {
  now: number;
  future: number;
} {
  const strong = contention.nowShare;
  const young = contention.youthShare;

  const roster =
    (1 - strong) * (1 - young) * WINDOW_WEIGHTS.danger.now +
    (1 - strong) * young * WINDOW_WEIGHTS.rebuilding.now +
    strong * (1 - young) * WINDOW_WEIGHTS.win_now.now +
    strong * young * WINDOW_WEIGHTS.juggernaut.now;

  /**
   * The roster's projection of this season, corrected by the season itself.
   *
   * Everything above is a claim about a roster and contains no information
   * about results, so a contender whose season is mathematically gone is still
   * scored as though winning this year were worth 0.9 to it — and the engine
   * will cheerfully recommend it buy. That is the same defect as #66's advice
   * bug, one layer down, and it has to be fixed in the same place or the two
   * surfaces contradict each other.
   *
   * Mapped onto the table's own corners rather than a new scale: a team certain
   * to miss the playoffs is weighted like the danger zone, one certain to make
   * them like a closing window, and everything between interpolates. Reusing
   * the constants is the point — this is not a second opinion about how much
   * winning is worth, it is the same opinion informed by the standings.
   *
   * `weight` is zero before a game is played, so the preseason answer is
   * exactly the pre-#66 answer.
   */
  const season = contention.season;
  if (!season) return { now: roster, future: 1 - roster };

  const fromOdds =
    WINDOW_WEIGHTS.danger.now +
    season.playoffOdds * (WINDOW_WEIGHTS.win_now.now - WINDOW_WEIGHTS.danger.now);

  /*
    The roster projection is the prior and the standings are the estimate, which
    is what `engine/learned` exists to express. `blend` rather than `learn`
    because the evidence here has a known denominator: a season is fourteen
    weeks long, so six of them played is a proportion and not a sample size to
    be shrunk against a half-life. See `SeasonOutlook.weight`.

    Note what is *not* routed through it: the bilinear interpolation above.
    That reads four design constants continuously instead of as a switch, and
    there is no prior in it and nothing accumulating — a team in the middle of
    the league is not a team we know less about, it is a team that genuinely
    wants a middling answer. Putting it behind the same helper would say the two
    are the same idea when only one of them is about evidence.
  */
  const now = blend(fromOdds, roster, season.weight, season.weeksPlayed).value;

  return { now, future: 1 - now };
}

const CONTENDING: Quadrant[] = ['juggernaut', 'win_now'];

/**
 * The quadrant as it reads mid-sentence. `ContentionProfile.label` is a heading
 * ("Danger zone"), which turns into "Team 6 is danger zone" if reused here.
 */
const WINDOW_PHRASE: Record<Quadrant, string> = {
  juggernaut: 'a juggernaut',
  win_now: 'in a closing window',
  rebuilding: 'rebuilding on schedule',
  danger: 'in the danger zone',
};

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

const playerAsset = (player: Player, value: number, marketValue: number): TradeAsset => ({
  kind: 'player',
  id: player.id,
  label: player.name,
  value,
  marketValue,
  player,
});

const pickAsset = (pick: DraftPick): TradeAsset => ({
  kind: 'pick',
  id: pick.id,
  label: pick.label,
  value: pick.value,
  marketValue: pick.marketValue,
  pick,
});

/**
 * The lineup a roster could field in three years, after age decay.
 *
 * Same model as `analysis.futureScore`, but taking a raw id list so it can be
 * run against a hypothetical post-trade roster.
 */
function futureLineupValue(playerIds: string[], ctx: SuggestContext): number {
  // All three figures decay together; see the matching note in
  // `analysis.futureScore`, including why this stays on the dynasty scale when
  // the rest of the lineup maths moved to win-now.
  const entries = valuePlayers(playerIds, ctx.players, ctx.values).map((entry) => {
    const factor = retention(entry.player.position, entry.player.age, HORIZON_YEARS);
    return {
      ...entry,
      value: entry.value * factor,
      marketValue: entry.marketValue * factor,
      winNowValue: entry.winNowValue * factor,
    };
  });
  return bestLineup(entries, ctx.league.settings.startingSlots, {
    compare: byValue,
    includeUnavailable: true,
  }).reduce((total, slot) => total + (slot.entry?.value ?? 0), 0);
}

/** Ids a roster would start today, given the players it would hold after a trade. */
function lineupIds(
  playerIds: string[],
  ctx: SuggestContext,
  taxiIds: string[] = [],
): Set<string> {
  const entries = valuePlayers(playerIds, ctx.players, ctx.values, taxiIds);
  return new Set(
    bestLineup(entries, ctx.league.settings.startingSlots)
      .map((slot) => slot.entry?.player.id)
      .filter((id): id is string => Boolean(id)),
  );
}

/**
 * What a team is plausibly willing to move.
 *
 * Nobody trades their best players for fair value, so the candidate pool is
 * limited to assets a manager has an actual reason to sell:
 *
 * - **Surplus** — bench players who would start elsewhere. Always movable.
 * - **Sell-high** — anyone whose price is outliving his role. The reason to
 *   move him is the whole definition of the category.
 * - **Buy-low on the bench** — a player whose role has outgrown his price but
 *   who is still benched here. His owner is sitting him, so he is genuinely
 *   available. Restricted to the bench on purpose: a riser already in the
 *   lineup is not something his manager sells.
 * - **Contenders** additionally spend **picks**, which are the currency of a
 *   team trying to win before its window shuts.
 * - **Rebuilders** additionally sell **aging starters**, whose value is highest
 *   today and falls every year they are held.
 *
 * Drawing from anywhere else produces offers that get declined on sight.
 *
 * The trend categories matter because the surplus test is a *value* test — it
 * asks who would out-rank a weakest starter elsewhere. A player whose role has
 * moved past his price is exactly the player that test misses. Neither trend
 * category is a forecast that the price will move: graded in 2026 it had
 * usually moved already (#164). They are here because a role change is a
 * reason a manager would talk, which is what this pool is for.
 */
export function movableAssets(
  analysis: TeamAnalysis,
  summary: RosterSummary,
  ctx: SuggestContext,
  limit: number,
): TradeAsset[] {
  const assets = new Map<string, TradeAsset>();
  const market = (id: string, fallback: number) =>
    ctx.values.get(id)?.marketValue ?? fallback;

  for (const surplus of analysis.surpluses) {
    assets.set(
      surplus.player.id,
      playerAsset(surplus.player, surplus.value, market(surplus.player.id, surplus.value)),
    );
  }

  for (const trend of rosterTrends(ctx.trends, summary.rosterId)) {
    if (trend.gap > 0 && summary.starterIds.has(trend.player.id)) continue;
    const entry = summary.players.find((p) => p.player.id === trend.player.id);
    if (!entry || entry.value <= 0) continue;
    assets.set(
      trend.player.id,
      playerAsset(trend.player, entry.value, market(trend.player.id, entry.value)),
    );
  }

  const contending = CONTENDING.includes(analysis.contention.quadrant);

  // Picks are the contender's currency — but only in a league that lets them be
  // spent. With `pick_trading` off every package built from one is illegal, and
  // an illegal suggestion is worse than no suggestion: to anyone who knows
  // their own league's rules it reads as a bug in the app.
  //
  // A contender in such a league therefore adds nothing here, which is the
  // honest answer rather than a gap — its spare players are already in the pool
  // above, and the aging-starters branch belongs to rebuilders on purpose.
  if (contending && ctx.league.settings.pickTrading) {
    for (const pick of picksForRoster(ctx.picks, summary.rosterId)) {
      if (pick.value > 0) assets.set(pick.id, pickAsset(pick));
    }
  } else if (!contending) {
    for (const slot of summary.lineup) {
      const entry = slot.entry;
      if (!entry || entry.value <= 0) continue;
      const { age, position } = entry.player;
      if (age === null || age < (AGE_CLIFF[position] ?? 99)) continue;
      assets.set(
        entry.player.id,
        playerAsset(entry.player, entry.value, market(entry.player.id, entry.value)),
      );
    }
  }

  return [...assets.values()].sort((a, b) => b.value - a.value).slice(0, limit);
}

/**
 * Close a raw-value gap with a draft pick from the lighter side.
 *
 * Only ever adds a pick that moves the package *closer* to even — a sweetener
 * that overshoots is worse than none. Returns null when the gap cannot be
 * brought inside tolerance, which is the honest answer: those two assets do not
 * make a trade.
 */
function balancePackage(
  give: TradeAsset[],
  get: TradeAsset[],
  myRosterId: number,
  partnerRosterId: number,
  ctx: SuggestContext,
  tolerance: number,
): { give: TradeAsset[]; get: TradeAsset[] } | null {
  // Balanced on market value: an offer has to look fair in the terms the other
  // manager will check it in, not in our own adjusted units.
  const gapOf = (a: TradeAsset[], b: TradeAsset[]) =>
    sum(b.map((x) => x.marketValue)) - sum(a.map((x) => x.marketValue));
  const largerOf = (a: TradeAsset[], b: TradeAsset[]) =>
    Math.max(sum(a.map((x) => x.marketValue)), sum(b.map((x) => x.marketValue)));

  const larger = largerOf(give, get);
  if (larger <= 0) return null;

  const gap = gapOf(give, get);
  if (Math.abs(gap) / larger <= tolerance) return { give, get };

  // The only currency this function spends is a draft pick, so where the league
  // forbids trading them there is nothing to close the gap with. Returning null
  // rather than shipping the unbalanced package is the same answer this
  // function already gives when no pick fits: those two assets do not make a
  // trade *here*, whatever they would make somewhere else.
  if (!ctx.league.settings.pickTrading) return null;

  // Positive gap means we are receiving more, so our side is the light one.
  const shortRosterId = gap > 0 ? myRosterId : partnerRosterId;
  const used = new Set([...give, ...get].map((asset) => asset.id));
  const target = Math.abs(gap);

  let best: DraftPick | null = null;
  let bestResidual = target;
  for (const pick of picksForRoster(ctx.picks, shortRosterId)) {
    if (pick.marketValue <= 0 || used.has(pick.id)) continue;
    const residual = Math.abs(target - pick.marketValue);
    if (residual < bestResidual) {
      best = pick;
      bestResidual = residual;
    }
  }
  if (!best) return null;

  const balancedGive = gap > 0 ? [...give, pickAsset(best)] : give;
  const balancedGet = gap > 0 ? get : [...get, pickAsset(best)];

  const finalLarger = largerOf(balancedGive, balancedGet);
  if (finalLarger <= 0) return null;
  if (Math.abs(gapOf(balancedGive, balancedGet)) / finalLarger > tolerance) return null;

  return { give: balancedGive, get: balancedGet };
}

/**
 * Score one side of a trade in the currency that side actually cares about.
 *
 * `future` counts pick value at face, because three years out a rookie pick has
 * become a player — the pick's market value already prices that expectation in.
 */
function sideBenefit(
  side: TradeSideResult,
  contention: ContentionProfile,
  ctx: SuggestContext,
  /** Bodies over the roster limit this trade leaves the side, to be released. */
  overBy = 0,
): {
  benefit: SideBenefit;
  afterIds: string[];
  afterStarters: Set<string>;
  drops: RosterDrop[];
} | null {
  const roster = ctx.league.rosters.find((r) => r.rosterId === side.rosterId);
  if (!roster) throw new Error(`Unknown roster ${side.rosterId}`);

  const outgoing = new Set(side.outgoingPlayers.map((p) => p.id));
  const traded = [
    ...roster.playerIds.filter((id) => !outgoing.has(id)),
    ...side.incomingPlayers.map((p) => p.id),
  ];

  // The lineup the trade leaves, decided before anyone is released: a drop is
  // only ever chosen from outside it, which is what keeps `now` — computed by
  // `evaluateTrade` without any drop — exact.
  const afterStarters = lineupIds(traded, ctx, roster.taxiIds);
  const drops = overBy > 0 ? chooseDrops(side, traded, afterStarters, overBy, ctx) : [];
  if (drops === null) return null;

  const released = new Set(drops.map((d) => d.player.id));
  const afterIds = traded.filter((id) => !released.has(id));

  const pickDelta =
    sum(side.incomingPicks.map((p) => p.value)) - sum(side.outgoingPicks.map((p) => p.value));

  const now = side.vorsDelta;
  const future =
    futureLineupValue(afterIds, ctx) - futureLineupValue(roster.playerIds, ctx) + pickDelta;

  const weights = windowWeights(contention);

  return {
    benefit: {
      now,
      future,
      total: weights.now * now + weights.future * future,
      quadrant: contention.quadrant,
    },
    afterIds,
    afterStarters,
    drops,
  };
}

/** How many drops a side may be asked to make before an offer stops being one. */
const MAX_DROPS = 2;

/**
 * Who to release so a full roster can take a trade that brings back more bodies
 * than it sends (#138).
 *
 * A manager at the limit makes these trades all the time by cutting his least
 * valuable player; the waiver advice already reasons the same way. The rule is
 * the one a manager would use, with the three exclusions that keep it honest:
 *
 * - **Active roster only.** A taxi or IR player frees a taxi or IR spot, which
 *   an incoming player cannot use, so releasing him makes no room.
 * - **Never a player in the package.** Receiving a man to cut him is not a trade.
 * - **Never a starter after the trade.** That keeps the lineup figure exact —
 *   it was computed without the drop — and a trade that only works by cutting a
 *   starter is not one to propose.
 *
 * Lowest dynasty value first. Null when there are not enough such players.
 */
function chooseDrops(
  side: TradeSideResult,
  afterIds: string[],
  afterStarters: Set<string>,
  count: number,
  ctx: SuggestContext,
): RosterDrop[] | null {
  const roster = ctx.league.rosters.find((r) => r.rosterId === side.rosterId);
  if (!roster) return null;

  const held = new Set([...roster.taxiIds, ...roster.reserveIds]);
  const incoming = new Set(side.incomingPlayers.map((p) => p.id));
  const candidates = afterIds
    .filter((id) => !held.has(id) && !incoming.has(id) && !afterStarters.has(id))
    .flatMap((id) => {
      const player = ctx.players.get(id);
      return player ? [{ rosterId: side.rosterId, player, value: ctx.values.get(id)?.value ?? 0 }] : [];
    })
    .sort((a, b) => a.value - b.value || a.player.id.localeCompare(b.player.id));

  return candidates.length >= count ? candidates.slice(0, count) : null;
}

const round = (n: number): string => Math.round(n).toLocaleString('en-US');

const pct = (share: number): string => `${Math.round(share * 100)}%`;

/** Every trend on one roster, both directions, in one list. */
function rosterTrends(trends: RoleTrends | undefined, rosterId: number): RoleTrend[] {
  if (!trends) return [];
  return [...trends.buyLow, ...trends.sellHigh].filter((t) => t.rosterId === rosterId);
}

function findTrend(trends: RoleTrends | undefined, playerId: string): RoleTrend | undefined {
  if (!trends) return undefined;
  return [...trends.buyLow, ...trends.sellHigh].find((t) => t.player.id === playerId);
}

/**
 * The evidence behind a trend, in the sentence a manager would say it in.
 *
 * The games count is not decoration. It is the difference between a role change
 * and a game script, and a claim about someone's usage that does not say how
 * much of it was measured is not a claim anyone should act on.
 */
function trendEvidence(trend: RoleTrend): string {
  const lead = trend.reasons[0];
  if (!lead) return `${trend.games} games of usage data`;

  const direction = lead.to > lead.from ? 'up from' : 'down from';
  const window = `over ${trend.games} ${trend.games === 1 ? 'game' : 'games'}`;
  const caveat = trend.thin ? ', a short window' : '';

  return `${pct(lead.to)} ${lead.label}, ${direction} ${pct(lead.from)} ${window}${caveat}`;
}

/** Bullets explaining a trade from one team's point of view. */
function explain(
  side: TradeSideResult,
  benefit: SideBenefit,
  afterStarters: Set<string>,
  analysis: TeamAnalysis,
  summary: RosterSummary,
  perspective: 'mine' | 'theirs',
  trends?: RoleTrends,
  social: string[] = [],
  /**
   * What the waiver wire says about this offer.
   *
   * Separate from `social` rather than folded into it because the two are
   * different kinds of claim — one is about the manager across the table, the
   * other about the player pool — and a reader should be able to tell which
   * sentence is evidence about a person and which is arithmetic.
   */
  wire: string[] = [],
): string[] {
  const they = perspective === 'mine' ? 'You' : side.teamName;
  const their = perspective === 'mine' ? 'your' : 'their';
  const is = perspective === 'mine' ? 'are' : 'is';
  const lines: string[] = [];

  const incomingPickValue = sum(side.incomingPicks.map((p) => p.value));
  const contending = CONTENDING.includes(benefit.quadrant);
  const window = WINDOW_PHRASE[benefit.quadrant];

  const meanAge = (players: Player[]): number | null => {
    const ages = players.map((p) => p.age).filter((a): a is number => a !== null);
    return ages.length > 0 ? sum(ages) / ages.length : null;
  };
  const incomingAge = meanAge(side.incomingPlayers);
  const outgoingAge = meanAge(side.outgoingPlayers);

  if (incomingPickValue > 0 && !contending) {
    lines.push(
      `${they} ${is} ${window} at #${analysis.contention.nowRank} of ${analysis.contention.teamCount} — picks are exactly what ${their} team should be collecting instead of wins it can't use.`,
    );
  } else if (contending && benefit.now > 0) {
    lines.push(
      `${they} ${is} ${window} — this buys starting-lineup strength while ${their} window is open.`,
    );
  } else if (contending && benefit.future > 0) {
    /*
      A contender who is not buying this year's lineup.

      The branch above used to fire on the *shape* of the package — receiving
      any player at all was enough — so a juggernaut taking on pure future value
      was told the trade bought starting-lineup strength, four lines above a
      `Net:` line that declined to report any. The card contradicted its own
      arithmetic, on the panel whose whole job is to be the reason the other
      manager says yes.

      Gating on the benefit leaves the case still needing a sentence: buying the
      future while contending is a perfectly good trade, it is simply a
      different argument, and an offer that arrives with no argument at all is
      the failure this function exists to prevent.
    */
    /*
      "Without costing" is only true at zero. Until picks could lead a package
      nothing reached this branch with a lineup loss, so the sentence was never
      wrong; since #97 a contender selling a starter for two firsts arrives here
      at -459, and has to be told what it is giving up.
    */
    lines.push(
      Math.round(benefit.now) < 0
        ? `${they} ${is} ${window}, and this trades some of ${their} lineup this year for more of ${their} future.`
        : `${they} ${is} ${window}, and this adds to ${their} future without costing ${their} lineup this year.`,
    );
  } else if (
    !contending &&
    incomingAge !== null &&
    outgoingAge !== null &&
    incomingAge < outgoingAge - 0.5
  ) {
    // A rebuilder can also be paid in youth rather than picks, and that case
    // deserves the same framing — otherwise the offer arrives unexplained.
    lines.push(
      `${they} ${is} ${window}, and this gets ${their} core ${(outgoingAge - incomingAge).toFixed(0)} ${outgoingAge - incomingAge < 1.5 ? 'year' : 'years'} younger at the same value.`,
    );
  }

  /*
    Weak slots already spoken for, because a slot holds one man.

    `slotWeaknesses` is sorted worst first, so `find` returns the same slot for
    every eligible player — and a consolidation sends two. Both were told they
    land on it, which is false of whichever one does not, and doubles the
    strongest claim the card makes: "fixes your worst hole" printed twice for
    one hole. `depthPairs` deliberately pairs same-position players, so the two
    are eligible for exactly the same slots by construction and the collision is
    the rule rather than the exception.
  */
  const claimed = new Set<string>();

  for (const player of side.incomingPlayers) {
    // Stated before the lineup and positional reasons, because a role ahead of
    // his price is the first thing a manager will ask about. It is stated as
    // what the app counts, not as a forecast: graded in 2026, the market had
    // usually priced the change already (#164, `engine/roleTrendRecord`).
    const rising = findTrend(trends, player.id);
    if (rising && rising.gap > 0) {
      // Only claim the gap is money when the model actually banked it. Through
      // the offseason `applied` is false — the role change happened, but the
      // market has had months to price it, so no value on the page includes it
      // and neither does `benefit`. Asserting it here regardless put the card in
      // direct contradiction with the Role trends panel three feet above it,
      // which says in as many words that none of it is applied.
      lines.push(
        trends?.applied
          ? `${player.name} is playing more than his price says: ${trendEvidence(rising)}. The app values him about ${round(rising.gap)} higher for it than his market price does.`
          : `${player.name} finished last season playing more than his price says: ${trendEvidence(rising)}. Not counted in any number here — the market has had all offseason to price it — but it is the shape of a player worth asking about.`,
      );
    }

    /*
      The weakest *slot* he could fill, not the weakest position.

      The search now targets a slot — that is what makes a consolidation
      reachable at all — so explaining the result at the position would describe
      a different trade from the one the engine chose. The two genuinely
      disagree: a roster with two elite receivers and a hole at WR3 has the most
      receiver value in the league, so the summed measure reports a *strength*
      there and this line would fall silent on the very package it was aiming
      at. See `engine/rosterDepth`.

      `slotWeaknesses` is sorted worst first, so the first *unclaimed* slot he
      is eligible for is the worst one he fixes. It is already filtered to slots
      that clear the weakness bar, which keeps the same "only when it is
      genuinely weak" gate this line has always had.

      Starting is the precondition rather than the fallback, and that ordering
      is the whole of #112. `slotWeaknesses` is a measure of the roster *before*
      the trade, so eligibility for a hole is not evidence of filling it — a man
      who cracks no lineup leaves the hole exactly where it was. Asking
      `afterStarters` first also stops him consuming a slot from `claimed` that
      a team-mate who does start could have used, and lets him fall through to
      saying nothing, which is the honest line about him.
    */
    const weak = afterStarters.has(player.id)
      ? analysis.slotWeaknesses.find(
          (slot) =>
            !claimed.has(slot.label) && slotEligibility(slot.slot).includes(player.position),
        )
      : undefined;
    if (weak) {
      claimed.add(weak.label);
      lines.push(
        `${player.name} lands on ${their} weakest slot: ${their} ${weak.label} is worth ${round(weak.value)} against a league median of ${round(weak.leagueMedian)}.`,
      );
    } else if (afterStarters.has(player.id)) {
      lines.push(`${player.name} walks straight into ${their} starting lineup.`);
    }
  }

  for (const player of side.outgoingPlayers) {
    const falling = findTrend(trends, player.id);
    if (falling && falling.gap < 0) {
      lines.push(
        trends?.applied
          ? `${player.name} is priced above what his current role supports: ${trendEvidence(falling)}. The app values him about ${round(Math.abs(falling.gap))} lower for it than his market price does.`
          : `${player.name} finished last season at a price his role no longer supported: ${trendEvidence(falling)}. Not counted in any number here, but it is why he is on the block.`,
      );
      continue;
    }

    const surplus = analysis.surpluses.find((s) => s.player.id === player.id);
    if (surplus) {
      /*
        Two different reasons a surplus man is not in the lineup, and only one of
        them is about how good he is.

        A benched player is behind somebody. A taxi player is *ineligible* —
        #103 took him out of the pool, so "doesn't crack the best lineup" is
        true of him in a way that says nothing about his quality, and calling a
        taxi slot "the bench" now describes a distinction the app can draw and
        is choosing not to. It also happens to be the better argument: a rookie
        his owner cannot start is a cleaner thing to ask for than one he has
        merely benched.
      */
      const onTaxi = summary.players.find((e) => e.player.id === player.id)?.onTaxi;
      lines.push(
        onTaxi
          ? `${player.name} is on ${their} taxi squad — ${they === 'You' ? 'you' : 'they'} cannot start him at all without promoting him, and ${their} depth at ${player.position} is deep enough that ${they === 'You' ? 'you' : 'they'} never have.`
          : `${player.name} doesn't crack ${their} best lineup today — ${their} depth at ${player.position} is going to waste on the bench.`,
      );
    } else if (
      player.age !== null &&
      player.age >= (AGE_CLIFF[player.position] ?? 99) &&
      !contending
    ) {
      lines.push(
        `${player.name} is ${player.age.toFixed(0)} and past the ${player.position} age cliff. On a team that isn't winning this year, his value only falls from here.`,
      );
    }
  }

  /*
    Last before the arithmetic, because it is the only claim on the card that is
    about a person rather than a roster. Everything above argues that the trade
    fits their team; this says what they have actually done with offers before,
    which is the question a manager asks after he is satisfied it fits.
  */
  lines.push(...social);
  lines.push(...wire);

  const parts: string[] = [];
  if (benefit.now > 0) parts.push(`+${round(benefit.now)} to ${their} starting lineup`);
  if (benefit.future > 0) parts.push(`+${round(benefit.future)} to ${their} three-year outlook`);
  if (parts.length > 0) {
    const share = summary.starterValue > 0 ? benefit.now / summary.starterValue : 0;
    const pct = benefit.now > 0 && share >= 0.01 ? ` (${(share * 100).toFixed(1)}% stronger)` : '';
    lines.push(`Net: ${parts.join(', ')}${pct}.`);
  }

  return lines;
}

/**
 * How far a factor has to sit from 1.0 before it is worth a sentence.
 *
 * A display cut and nothing else: `score` always multiplies by the full value,
 * continuously, so nothing a league does jumps as it crosses this. It exists
 * because "this manager trades 1.03 times as often as the rest" is noise
 * dressed as a finding, and a card that says it about every partner teaches a
 * reader to skip the line that matters.
 *
 * Read against the rooted factor in `engine/managers`, so 0.15 is a manager who
 * completes about a third more trades than his league's average, or a quarter
 * fewer. Measured over the two test leagues it names three managers of eleven
 * and three of seven — the clear ends of each roll, and nobody in the middle.
 */
const WORTH_SAYING = 0.15;

const TRADES: Countable = { one: 'trade', many: 'trades' };
const TIMES: Countable = { one: 'time', many: 'times' };
const SEASONS: Countable = { one: 'season', many: 'seasons' };

/**
 * A league rate, to one decimal.
 *
 * `round` is for values — points, and the odd trade count — where a decimal is
 * noise. A per-season rate is not one of those: a thin league can average 0.3
 * trades a manager a season, and rounding that to a whole number prints "a
 * league average of 0" beside a manager who has completed three.
 */
const rate = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 1 });

/**
 * What the league's own record says about the manager on the other side.
 *
 * Two sentences at most, and they are careful about different things. The
 * appetite line explains a ranking the reader can otherwise only infer, and
 * says "acted on" rather than "accepted" — the feed publishes completed trades
 * and never a declined one, so a quiet manager may be asking constantly and
 * being turned down. The partnership line makes no claim at all beyond a count,
 * because that signal did not survive the measurement in `engine/managers` and
 * has no business implying a probability.
 *
 * A roster nobody owns gets one line of its own instead of both, since there is
 * no manager to have a record or a history with.
 */
function socialLines(
  model: ManagerModel | undefined,
  myRosterId: number,
  partnerRosterId: number,
  acceptance: Learned<number> | null,
): string[] {
  if (!model || !acceptance) return [];

  const them = managerFor(model, partnerRosterId);
  if (!them) {
    /*
      A team nobody owns, and the one thing the league's own table does say
      about it. Saying nothing here left the largest demotion in the list with
      a blank explanation beside it.

      Behind the same display cut as the line below, and for the same reason.
      In a thin league an orphan is demoted by four percent, and this is the
      strongest claim any card makes — printing it for an effect that small is
      the noise `WORTH_SAYING` exists to keep off the card.
    */
    return model.orphans.has(partnerRosterId) &&
      Math.abs(acceptance.value - 1) >= WORTH_SAYING
      ? ['No manager holds this roster in the league table, so there may be nobody to answer an offer.']
      : [];
  }

  const me = managerFor(model, myRosterId);
  const lines: string[] = [];

  /*
    Gated on `weight` and never on `observations`. The evidence behind this
    factor is the league's exposure rather than the manager's own count — that
    is the whole argument in `engine/managers` for the form it takes — so
    gating on his count silenced the sentence for precisely the manager it was
    written for: the one who has never traded, who carries the largest demotion
    of anybody and had the only unexplained one.
  */
  if (Math.abs(acceptance.value - 1) >= WORTH_SAYING && acceptance.weight > 0) {
    const average = `against a league average of ${rate(model.tradesPerSeason)} per manager per season`;
    const tenure = countPhrase(them.seasons, SEASONS);
    const record =
      them.trades > 0
        ? `${them.name} has completed ${countPhrase(them.trades, TRADES)} in ${tenure} here, ${average}`
        : `${them.name} has not traded in ${tenure} here, ${average}`;
    // Both branches are claims about the manager rather than about our own
    // ordering, which is what the heading over them promises the reader.
    lines.push(
      acceptance.value > 1
        ? `${record}, so an offer here is likelier to be acted on than most.`
        : `${record}, so an offer here is less likely to be acted on than most.`,
    );
  }

  const pair = partnership(model, me?.userId ?? null, them.userId);
  // One shared trade is a coincidence; two is a habit worth mentioning.
  if (pair && pair.trades >= 2) {
    // `since` is the pair's own first season, carried on the pair record rather
    // than derived from when each of them started trading with anybody.
    const record = `You and ${them.name} have traded ${countPhrase(pair.trades, TIMES)} since ${pair.since}`;
    lines.push(
      pair.strongest
        ? `${record} — more than any other pair in this league.`
        : `${record}.`,
    );
  }

  return lines;
}

/**
 * Incoming players a free agent already beats, for nothing, this season.
 *
 * The check the engine could not make until now. `movableAssets` asks who a
 * manager would part with and `sideBenefit` asks what the lineup gains, and
 * neither has ever asked the prior question a manager asks first: is this
 * player available cheaper? `engine/wire` has made exactly this comparison for
 * the weekly lineup since #46 — the cheap question was guarded and the
 * expensive one was not.
 *
 * Win-now only, deliberately. A free agent and a traded player are directly
 * comparable on that scale because both ran through the same replacement
 * levels, and it is the scale on which "you could just claim him" is a true
 * statement. It is emphatically not true on the dynasty scale: a 30-year-old on
 * waivers who outscores a rookie this season is not the same asset, and a
 * version of this that suppressed the trade on that basis would be arguing
 * against the whole two-scale model.
 *
 * So this states the fact and stops. It does not veto the trade and does not
 * touch `score` — a contender buying the future over the wire's this-year
 * production is making a defensible choice, and the app's job here is to make
 * sure it is a choice rather than an oversight.
 *
 * Held to `CLEAR_MARGIN`, the same bar `startSit` and `wire` use, so the app
 * applies one standard to "is this actually an upgrade" everywhere.
 */
function wireAlternatives(side: TradeSideResult, ctx: SuggestContext): string[] {
  if (!ctx.claimable?.length) return [];

  const best = new Map<Position, FreeAgent>();
  for (const agent of ctx.claimable) {
    const held = best.get(agent.player.position);
    if (!held || (agent.value?.winNowValue ?? 0) > (held.value?.winNowValue ?? 0)) {
      best.set(agent.player.position, agent);
    }
  }

  const lines: string[] = [];
  for (const player of side.incomingPlayers) {
    const agent = best.get(player.position);
    if (!agent) continue;

    const free = agent.value?.winNowValue ?? 0;
    const cost = ctx.values.get(player.id)?.winNowValue ?? 0;
    if (relativeMargin(free, cost) <= CLEAR_MARGIN) continue;

    lines.push(
      `${player.name} is not the best ${player.position} available: ${agent.player.name} is unrostered and worth ${round(free)} to a lineup this season against his ${round(cost)}. Claiming him costs a roster spot and nothing else.`,
    );
  }
  return lines;
}

const playersIn = (assets: TradeAsset[]): number =>
  assets.filter((a) => a.kind === 'player').length;

/**
 * Whether a roster still fits its league after giving and receiving.
 *
 * Picks are ignored because they occupy no roster spot. Only a package that
 * actually adds bodies can push a team over, which is the same allowance
 * `evaluateTrade` makes when it warns about the cap — a roster already over the
 * limit is not made illegal by a trade that leaves it the same size or smaller.
 */
function overRoster(
  rosterId: number,
  out: TradeAsset[],
  incoming: TradeAsset[],
  ctx: SuggestContext,
): number {
  const roster = ctx.league.rosters.find((r) => r.rosterId === rosterId);
  if (!roster) return Infinity;

  const before = roster.playerIds.length;
  const after = before - playersIn(out) + playersIn(incoming);
  return Math.max(0, after - Math.max(rosterCap(ctx.league.settings), before));
}

/**
 * The slot this roster is furthest behind the league at.
 *
 * Whatever its verdict, not only the ones that clear the weakness bar. A team
 * with no slot weak enough to be worth a sentence on the team page still has a
 * weakest slot, and that is the one a consolidation should aim at — the whole
 * move is turning depth you do not need into a man at the spot you are thinnest.
 *
 * Kicker and defence slots are excluded. They are unvalued (#10), so every
 * roster ties at zero there and a tie would otherwise be indistinguishable from
 * a hole.
 */
function weakestSlot(analysis: TeamAnalysis): SlotStrength | null {
  const real = analysis.slots.filter((slot) =>
    slotEligibility(slot.slot).some((position) => SKILL_POSITIONS.includes(position)),
  );
  if (real.length === 0) return null;
  return [...real].sort((a, b) => a.z - b.z)[0];
}

/**
 * Pairs of same-position players to give up together.
 *
 * Same position on purpose: this is the consolidation the issue describes —
 * surplus *depth* turned into one better man — and two players a roster is deep
 * in is a reason the resulting card can state. Two unrelated players bundled
 * because the arithmetic happened to balance is a package with no story, and
 * the search cannot afford to enumerate those anyway.
 *
 * Drawn from the top three at each position, so a roster five deep at receiver
 * offers its best combinations rather than all ten of them.
 */
function depthPairs(assets: TradeAsset[], limit: number): TradeAsset[][] {
  const byPosition = new Map<Position, TradeAsset[]>();
  for (const asset of assets) {
    if (asset.kind !== 'player') continue;
    const group = byPosition.get(asset.player.position);
    if (group) group.push(asset);
    else byPosition.set(asset.player.position, [asset]);
  }

  const pairs: TradeAsset[][] = [];
  for (const group of byPosition.values()) {
    if (group.length < 2) continue;
    const top = [...group].sort((a, b) => b.value - a.value).slice(0, 3);
    for (let i = 0; i < top.length; i++) {
      for (let j = i + 1; j < top.length; j++) pairs.push([top[i], top[j]]);
    }
  }

  // Best combined value first, so the cap keeps the packages worth proposing.
  return pairs
    .sort((a, b) => b[0].value + b[1].value - (a[0].value + a[1].value))
    .slice(0, limit);
}

/**
 * Pairs of draft picks to spend together (#97).
 *
 * `balancePackage` adds at most one pick, and only as change, so until this
 * existed a pick could never be the point of a package — "two firsts for your
 * receiver" was unreachable however good a trade it was, and in the test
 * league's own history 82% of completed trades move a pick.
 *
 * Drawn from the same pool as everything else a side will move, so only a
 * contender in a league that allows pick trading has any: `movableAssets` is
 * already where both of those rules live, and restating them here would let the
 * two drift. Top three by value and their three pairs, as `depthPairs` does for
 * players, so a team holding eight picks offers its best combinations rather
 * than all twenty-eight.
 */
function pickPairs(assets: TradeAsset[], limit: number): TradeAsset[][] {
  const top = assets
    .filter((asset) => asset.kind === 'pick')
    .sort((a, b) => b.value - a.value)
    .slice(0, 3);

  const pairs: TradeAsset[][] = [];
  for (let i = 0; i < top.length; i++) {
    for (let j = i + 1; j < top.length; j++) pairs.push([top[i], top[j]]);
  }
  return pairs.slice(0, limit);
}

/**
 * The best men a roster holds who could fill a given slot, best first.
 *
 * Drawn from the whole roster rather than from `movableAssets`, and that is the
 * point rather than an oversight. `movableAssets` is a list of *spares* — the
 * bench players somebody else would start, the picks a contender can spend —
 * and the man on the receiving end of a consolidation is by definition not
 * spare. He is the other team's starter. Two good players for one great one is
 * unreachable if the great one was never a candidate.
 *
 * Widening the pool is safe because nothing here decides a trade. The two-sided
 * benefit floor in `buildSuggestion` is what rules out an offer the other
 * manager would refuse, and a team asked to give up its starter has to come out
 * ahead on its own contention window before the package survives at all.
 *
 * A man out for the season is not a candidate, and that exclusion is the one
 * place this pool is *narrower* than the roster. The whole premise of the shape
 * is turning depth into a body at the slot you are thinnest — and a player on
 * injured reserve fills no slot this year, so an offer built on him proposes to
 * fix a hole it would leave exactly where it was. He is still a fine asset and
 * a fine buy-low; he is simply not the answer to *this* question, which is the
 * same distinction `analyzeTeam` draws when it keeps injured players out of the
 * surplus list.
 */
function slotCandidates(
  summary: RosterSummary,
  slot: SlotStrength | null,
  ctx: SuggestContext,
  limit: number,
): TradeAsset[] {
  if (!slot) return [];
  const eligible = slotEligibility(slot.slot);

  return summary.players
    .filter(
      (entry) =>
        entry.value > 0 && entry.available && eligible.includes(entry.player.position),
    )
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
    .map((entry) =>
      playerAsset(
        entry.player,
        entry.value,
        ctx.values.get(entry.player.id)?.marketValue ?? entry.value,
      ),
    );
}

function buildSuggestion(
  give: TradeAsset[],
  get: TradeAsset[],
  myRosterId: number,
  partner: { summary: RosterSummary; analysis: TeamAnalysis },
  mine: { summary: RosterSummary; analysis: TeamAnalysis },
  ctx: SuggestContext,
  tolerance: number,
  minBenefitShare: number,
  /** Where each rejection is counted. See `Rejections`. */
  rejections: Rejections = noRejections(),
): SuggestedTrade | null {
  const balanced = balancePackage(
    give,
    get,
    myRosterId,
    partner.summary.rosterId,
    ctx,
    tolerance,
  );
  if (!balanced) {
    rejections.unbalanced++;
    return null;
  }

  /*
    Roster-size legality, and it is checked here rather than read off the
    warnings `evaluateTrade` already produces — for two reasons.

    The first is what the two mean. A manager who builds an over-cap trade
    himself is told about it and may still want it; an over-cap trade the *app*
    proposes is not a trade at all, and shipping one reads as a bug to anyone
    who knows their own league's rules.

    The second is cost. Until packages could be uneven this could not happen —
    one for one leaves every roster exactly the size it was — so nothing had to
    look. A consolidation shrinks one roster and grows the other, which makes
    this load-bearing for the first time, and it is counting on numbers already
    in hand where `evaluateTrade` is two lineup rebuilds.
  */
  /*
    Since #138 a side that would end over the limit is asked to release its
    least valuable players rather than the package being thrown away — up to
    `MAX_DROPS`, and only from players who make room; see `chooseDrops`.
  */
  const myOver = overRoster(myRosterId, balanced.give, balanced.get, ctx);
  const theirOver = overRoster(partner.summary.rosterId, balanced.get, balanced.give, ctx);
  if (myOver > MAX_DROPS || theirOver > MAX_DROPS) {
    rejections.overRoster++;
    return null;
  }

  const split = (assets: TradeAsset[]) => ({
    playerIds: assets.filter((a) => a.kind === 'player').map((a) => a.id),
    pickIds: assets.filter((a) => a.kind === 'pick').map((a) => a.id),
  });

  const analysis = evaluateTrade(
    { rosterId: myRosterId, ...split(balanced.give) },
    { rosterId: partner.summary.rosterId, ...split(balanced.get) },
    ctx,
  );

  const [mySide, theirSide] = analysis.sides;
  const my = sideBenefit(mySide, mine.analysis.contention, ctx, myOver);
  const their = sideBenefit(theirSide, partner.analysis.contention, ctx, theirOver);
  // Over the limit with nobody who could be released to make room.
  if (!my || !their) {
    rejections.overRoster++;
    return null;
  }

  // The guard against the obvious failure mode. An engine that optimizes only
  // your side generates offers nobody accepts, which is the same as generating
  // nothing at all. The floor rules out the other failure mode: offers that are
  // mutually positive but far too small to be worth anyone's time.
  const floor = (side: TradeSideResult) =>
    Math.max(1, side.starterValueBefore * minBenefitShare);
  if (my.benefit.total < floor(mySide) || their.benefit.total < floor(theirSide)) {
    if (my.benefit.total <= 0 || their.benefit.total <= 0) rejections.someoneWorse++;
    else rejections.tooSmall++;
    return null;
  }

  // Even trades rank above lopsided ones, and the geometric mean rewards
  // packages that are good for both rather than great for one.
  const balanceFactor = Math.max(0, 1 - analysis.valueDifferencePct);

  /*
    And how much the manager on the other side trades at all.

    This turns the score from "how good is this offer" into "how much good does
    this offer do", which is the quantity a list of suggestions should be sorted
    by — an offer nobody acts on is worth nothing however well it fits. The
    engine weighted every partner identically until now, so a sixth of its
    output went to the manager who trades twice a year, ranked no lower for it.

    Deliberately *not* a filter. A manager who trades rarely still trades, and
    the two-sided benefit test above remains the only bar an offer has to clear
    — this decides ordering among offers that already clear it, which is where a
    behavioural prior is worth something and a value model is not.

    Shrunk in `engine/managers` against a constant measured on two real leagues,
    so a league with no history multiplies by exactly 1.0 and is ranked today
    the way it was yesterday.

    By roster and not by manager, because a roster the league gives no owner is
    a third case and not the same as an unknown one: `appetiteFor` is where the
    three are told apart.
  */
  const acceptance = ctx.managers
    ? appetiteFor(ctx.managers, partner.summary.rosterId)
    : null;

  const score =
    Math.sqrt(my.benefit.total * their.benefit.total) *
    balanceFactor *
    (acceptance?.value ?? 1);

  /*
    Which men this package actually moves, for the dedupe in `suggestTrades`.

    Keyed on players rather than assets so the same swap balanced with a 1st, a
    2nd, or a pair of picks stays one idea — that much the old key already did.
    What it missed is that not every *player* in a package is part of the idea
    either. A makeweight who starts for nobody on either side is there to make
    the arithmetic balance, exactly as a pick is, and swapping him for an
    equivalent body produces a second card identical to the first in every
    number it prints. On the real league both of one roster's two suggestions
    were the same trade with a different spare running back attached.

    Material means his presence or absence changes a lineup: he starts for the
    side sending him, or he starts for the side receiving him. Anyone else is
    ballast.

    Two immaterial players can only stand in for each other inside the same
    package if their market values are close — that is what `tolerance` enforces
    — so collapsing them cannot hide a meaningfully different offer. Where
    everything on both sides is immaterial the key is empty, and those packages
    genuinely are one idea: none of them changes a lineup anywhere.
  */
  const material = (assets: TradeAsset[], from: Set<string>, to: Set<string>): string =>
    assets
      .filter((asset) => asset.kind === 'player' && (from.has(asset.id) || to.has(asset.id)))
      .map((asset) => asset.id)
      .sort()
      .join(',');

  const shape = [
    material(balanced.give, mine.summary.starterIds, their.afterStarters),
    material(balanced.get, partner.summary.starterIds, my.afterStarters),
  ].join('>');

  return {
    shape,
    id: [...balanced.give, ...balanced.get].map((a) => a.id).sort().join('|'),
    partnerRosterId: partner.summary.rosterId,
    partnerName: theirSide.teamName,
    give: balanced.give,
    get: balanced.get,
    analysis,
    myBenefit: my.benefit,
    theirBenefit: their.benefit,
    score,
    acceptance,
    rationale: explain(
      mySide,
      my.benefit,
      my.afterStarters,
      mine.analysis,
      mine.summary,
      'mine',
      ctx.trends,
      [],
      // Only on our own card. A waiver claim is something the reader can make
      // for himself; telling him the other manager could have claimed somebody
      // is an argument for a trade he is not being offered.
      wireAlternatives(mySide, ctx),
    ),
    whyTheySayYes: explain(
      theirSide,
      their.benefit,
      their.afterStarters,
      partner.analysis,
      partner.summary,
      'theirs',
      ctx.trends,
      socialLines(ctx.managers, myRosterId, partner.summary.rosterId, acceptance),
    ),
    drops: [...my.drops, ...their.drops],
  };
}

/**
 * What every search checks before it builds a single package: the league's
 * trading rules, and an analysis of every roster. Shared by `suggestTrades` and
 * `tradesForPlayer` so the two can never disagree about whether a trade is
 * possible at all.
 */
function prepareSearch(
  myRosterId: number,
  ctx: SuggestContext,
):
  | { early: SuggestionResult }
  | {
      analyses: Map<number, TeamAnalysis>;
      mine: { summary: RosterSummary; analysis: TeamAnalysis };
    } {
  const { tradesDisabled } = ctx.league.settings;

  /*
    Two league rules that end the search before it starts, checked here rather
    than inside the loop because neither depends on a roster: no amount of
    searching turns up a legal trade in a league that has switched trading off,
    and none of it can be acted on after the deadline. Running the search anyway
    and reporting "found none worth proposing" would blame the rosters for a
    constraint that has nothing to do with them.
  */
  if (tradesDisabled) {
    return {
      early: {
        trades: [],
        considered: 0,
        rejections: noRejections(),
        note: 'This league has trading switched off, so there are no offers to make. Everything else in the app still works — the rosters, the values and the weekly lineup do not depend on being able to trade.',
      },
    };
  }

  const window = tradeWindow(ctx.league.settings, ctx.season);
  if (!window.open) {
    return {
      early: {
        trades: [],
        considered: 0,
        rejections: noRejections(),
        note: `This league's trade deadline passed in week ${window.deadline}, so the roster you have is the one you finish the season with. Suggestions come back in the offseason, when they can be acted on again.`,
      },
    };
  }

  const analyses = new Map<number, TeamAnalysis>();
  for (const summary of ctx.summaries) {
    const analysis = analyzeTeam(
      summary.rosterId,
      ctx.summaries,
      ctx.league.settings,
      ctx.season,
    );
    if (analysis) analyses.set(summary.rosterId, analysis);
  }

  const mySummary = ctx.summaries.find((s) => s.rosterId === myRosterId);
  const myAnalysis = analyses.get(myRosterId);
  if (!mySummary || !myAnalysis) {
    return {
      early: {
        trades: [],
        considered: 0,
        rejections: noRejections(),
        note: 'That team is no longer in this league.',
      },
    };
  }

  return { analyses, mine: { summary: mySummary, analysis: myAnalysis } };
}

export function suggestTrades(
  myRosterId: number,
  ctx: SuggestContext,
  options: SuggestOptions = {},
): SuggestionResult {
  const {
    maxResults = 6,
    perPartner = 2,
    tolerance = 0.1,
    candidatesPerTeam = 5,
    minBenefitShare = 0.005,
  } = options;

  const { pickTrading } = ctx.league.settings;

  const prepared = prepareSearch(myRosterId, ctx);
  if ('early' in prepared) return prepared.early;
  const { analyses, mine } = prepared;
  const { summary: mySummary, analysis: myAnalysis } = mine;
  const myAssets = movableAssets(myAnalysis, mySummary, ctx, candidatesPerTeam);

  if (myAssets.length === 0) {
    return {
      trades: [],
      considered: 0,
      rejections: noRejections(),
      // Two different reasons the pool is empty, and only one of them is about
      // what you own. Telling a manager who holds four firsts that he has "no
      // picks to spend" is a false statement about his own roster.
      note: pickTrading
        ? 'Nothing on your roster is spare. Every player good enough to start somewhere is already in your lineup, and you hold no picks to spend.'
        : 'Nothing on your roster is spare. Every player good enough to start somewhere is already in your lineup, and this league does not allow pick trading, so your picks cannot be moved either.',
    };
  }

  const trades: SuggestedTrade[] = [];
  let considered = 0;
  const rejections = noRejections();

  // Mine do not change from partner to partner, so they are built once.
  const myWeakest = weakestSlot(myAnalysis);
  const myDepthPairs = depthPairs(myAssets, candidatesPerTeam);
  const myPickPairs = pickPairs(myAssets, candidatesPerTeam);
  const myIds = new Set(myAssets.map((asset) => asset.id));

  for (const summary of ctx.summaries) {
    if (summary.rosterId === myRosterId) continue;
    const analysis = analyses.get(summary.rosterId);
    if (!analysis) continue;

    const partner = { summary, analysis };
    const theirAssets = movableAssets(analysis, summary, ctx, candidatesPerTeam);

    // Keyed on the players alone. The same swap balanced with a 1st, a 2nd, or
    // a pair of picks is one idea presented three ways, and filling a partner's
    // slots with those variants crowds out genuinely different offers.
    // Keyed on the men the package actually moves in or out of a lineup. The
    // same swap balanced three different ways is one idea presented three
    // times, and so is the same swap with a different spare attached.
    const byShape = new Map<string, SuggestedTrade>();

    const offer = (give: TradeAsset[], get: TradeAsset[]) => {
      considered++;
      const trade = buildSuggestion(
        give,
        get,
        myRosterId,
        partner,
        mine,
        ctx,
        tolerance,
        minBenefitShare,
        rejections,
      );
      if (!trade) return;

      const seen = byShape.get(trade.shape);
      if (!seen || trade.score > seen.score) byShape.set(trade.shape, trade);
    };

    for (const give of myAssets) {
      for (const get of theirAssets) offer([give], [get]);
    }

    /*
      The uneven shapes, generated by *shape* rather than enumerated.

      Naive two-a-side turns a `teams × k²` search into `teams × k³`, and the
      per-package cost is two lineup rebuilds — so the packages have to be
      targeted. Both directions below describe a trade with a reason attached
      before any arithmetic runs, which is also what makes the resulting card
      explainable: the give side is depth this roster does not need, and the get
      side is the slot it is thinnest at.

      Measured against this league's own history, these are not a long tail:
      53% of completed trades are uneven and one-for-two alone is 26%, the
      single most common shape the engine could not previously express.
    */
    const theirIds = new Set(theirAssets.map((asset) => asset.id));
    const theirPickPairs = pickPairs(theirAssets, candidatesPerTeam);

    /*
      What pays for a man at the slot a roster is thinnest at.

      Until #97 only a pair of same-position players could, so the two shapes
      that most often buy a starter in a real league were unreachable: picks
      spent as the point of the offer, and one spare plus a pick. A single
      movable asset covers the second — `balancePackage` adds the pick — and a
      single pick covers "two picks" the same way. Pick pairs are the deliberate
      version, for a man one pick and its change cannot reach.

      A single already in the other side's movable pool was offered by the
      one-for-one loop above, so it is skipped here rather than counted twice.
    */
    const theirTargets = slotCandidates(summary, myWeakest, ctx, candidatesPerTeam);
    for (const give of [...myDepthPairs, ...myPickPairs, ...myAssets.map((a) => [a])]) {
      for (const get of theirTargets) {
        if (give.length === 1 && theirIds.has(get.id)) continue;
        offer(give, [get]);
      }
    }

    const theirWeakest = weakestSlot(analysis);
    const myTargets = slotCandidates(mySummary, theirWeakest, ctx, candidatesPerTeam);
    const theirDepthPairs = depthPairs(theirAssets, candidatesPerTeam);
    for (const give of myTargets) {
      for (const get of [...theirDepthPairs, ...theirPickPairs, ...theirAssets.map((a) => [a])]) {
        if (get.length === 1 && myIds.has(give.id)) continue;
        offer([give], get);
      }
    }

    /*
      And picks for the men a team is already selling: the rebuilder's aging
      starter, the contender's spare. The one-for-one loop reaches one pick plus
      the balancer's one more; a pair here reaches the player worth two picks
      *before* the change, which is the shape of a veteran sold for two firsts.
    */
    for (const pair of myPickPairs) {
      for (const get of theirAssets) if (get.kind === 'player') offer(pair, [get]);
    }
    for (const give of myAssets) {
      if (give.kind !== 'player') continue;
      for (const pair of theirPickPairs) offer([give], pair);
    }

    /*
      And a second pass on what the card actually reports.

      `shape` collapses packages that move the same men, which covers ballast
      and balancing picks. It cannot cover the case where *different* men
      produce the same trade — two of three interchangeable receivers sent for
      one back is a different pair each time and the same offer every time. The
      reader's test is the honest one: if all four figures agree, and they are
      going to the same manager, there is nothing on the second card that was
      not on the first.

      Rounded to the integers the card prints, so the test is exactly the one a
      reader would apply. Two genuinely different packages agreeing on all four
      to the unit is possible and vanishingly unlikely; if it happens, the
      better-scoring one is the one worth showing anyway.
    */
    const byOutcome = new Map<string, SuggestedTrade>();
    for (const trade of byShape.values()) {
      const outcome = [
        Math.round(trade.myBenefit.now),
        Math.round(trade.myBenefit.future),
        Math.round(trade.theirBenefit.now),
        Math.round(trade.theirBenefit.future),
      ].join('|');
      const seen = byOutcome.get(outcome);
      if (!seen || trade.score > seen.score) byOutcome.set(outcome, trade);
    }

    const forPartner = [...byOutcome.values()].sort((a, b) => b.score - a.score);
    trades.push(...forPartner.slice(0, perPartner));
  }

  const seen = new Set<string>();
  const ranked = trades
    .sort((a, b) => b.score - a.score)
    .filter((trade) => !seen.has(trade.id) && seen.add(trade.id))
    .slice(0, maxResults);

  /*
    Why the search came back empty, and — separately — what it was working
    under.

    The pick ban is deliberately *appended* rather than given as the cause. It
    is a real constraint and worth knowing, but a league that forbids picks and
    also contains no mutually good trade has two independent facts about it, and
    naming the rule as the reason would tell a reader that allowing picks would
    have found something. Often it would not. The app states its evidence; it
    should not volunteer a counterfactual it has not tested.

    The pick-values outage is a genuine alternative cause and stays exclusive —
    but only where picks were going to be used at all, since "pick values didn't
    load" is noise in a league that could not have spent them.
  */
  const searched = `Searched ${considered} packages and found none worth proposing.`;
  const because =
    pickTrading && ctx.picks.length === 0
      ? " Draft-pick values didn't load, which removes the usual way to balance an uneven offer — try again in a moment."
      : // The reasons are counted in `rejections` and shown as a breakdown,
        // rather than guessed at here. See `Rejections`.
        '';
  const alsoUnder = pickTrading
    ? ''
    : ' This league also has pick trading switched off, so an uneven offer here cannot be levelled with a draft pick.';

  const note = ranked.length > 0 ? null : `${searched}${because}${alsoUnder}`;

  return { trades: ranked, considered, rejections, note };
}

/** Which way a player-first search runs: buying his, or selling yours (#165). */
export type PinnedDirection = 'buy' | 'sell';

export interface PinnedResult extends SuggestionResult {
  direction: PinnedDirection;
}

/**
 * Packages built around one player, the way a manager usually starts (#165):
 * "I want him, what does he cost?" or "I'm done with him, who wants him?"
 *
 * The same search as `suggestTrades` with one asset pinned. Every package still
 * goes through `buildSuggestion`, so the bar a trade has to clear — balanced on
 * market value, legal for both rosters, and good for both teams in the terms
 * each cares about — and the reasons on the card are exactly the ones Trade
 * ideas uses. Only the pools widen, because the question is narrower:
 *
 * - **Buy** (his roster is not yours): his manager receives packages from your
 *   spare players and your picks, singly and in pairs. Ranked cheapest first,
 *   since that is the question — what is the least he will take.
 * - **Sell** (he is yours): every other roster is offered him for what it could
 *   send back — nothing but a balancing pick, one spare, or a pair — and keeps
 *   its best offer. Rosters are ranked by how much he does for them.
 *
 * Picks are the currency here whatever a roster's window, unlike the open
 * search, which spends them only for contenders: a manager who asks what a
 * player costs is asking in every currency he has.
 */
export function tradesForPlayer(
  myRosterId: number,
  playerId: string,
  ctx: SuggestContext,
  options: SuggestOptions = {},
): PinnedResult {
  const {
    maxResults = 5,
    tolerance = 0.1,
    candidatesPerTeam = 8,
    minBenefitShare = 0.005,
  } = options;

  const owner = ctx.league.rosters.find((r) => r.playerIds.includes(playerId));
  const direction: PinnedDirection = owner?.rosterId === myRosterId ? 'sell' : 'buy';
  const empty = (note: string): PinnedResult => ({
    trades: [],
    considered: 0,
    rejections: noRejections(),
    note,
    direction,
  });

  const player = ctx.players.get(playerId);
  if (!owner || !player) return empty('He is not on a roster in this league, so there is no one to trade with for him.');

  const prepared = prepareSearch(myRosterId, ctx);
  if ('early' in prepared) return { ...prepared.early, direction };
  const { analyses, mine } = prepared;

  /** A roster's spare assets for this search: its movable pool, plus every pick it may trade. */
  const pool = (rosterId: number, exclude: string): TradeAsset[] => {
    const summary = ctx.summaries.find((s) => s.rosterId === rosterId);
    const analysis = analyses.get(rosterId);
    if (!summary || !analysis) return [];
    const assets = new Map(
      movableAssets(analysis, summary, ctx, candidatesPerTeam).map((a) => [a.id, a]),
    );
    if (ctx.league.settings.pickTrading) {
      for (const pick of picksForRoster(ctx.picks, rosterId)) {
        if (pick.marketValue > 0 && !assets.has(pick.id)) assets.set(pick.id, pickAsset(pick));
      }
    }
    assets.delete(exclude);
    return [...assets.values()]
      .sort((a, b) => b.value - a.value)
      .slice(0, candidatesPerTeam * 2);
  };

  /** Singles, pairs of depth, and pairs of picks — the packages the open search builds. */
  const packages = (assets: TradeAsset[]): TradeAsset[][] => [
    ...assets.map((a) => [a]),
    ...depthPairs(assets, candidatesPerTeam),
    ...pickPairs(assets, candidatesPerTeam),
  ];

  const market = ctx.values.get(playerId)?.marketValue ?? 0;
  const value = ctx.summaries
    .find((s) => s.rosterId === owner.rosterId)
    ?.players.find((p) => p.player.id === playerId)?.value ?? market;
  const pinned = playerAsset(player, value, market);

  const rejections = noRejections();
  let considered = 0;
  const found: SuggestedTrade[] = [];

  const offer = (
    give: TradeAsset[],
    get: TradeAsset[],
    partner: { summary: RosterSummary; analysis: TeamAnalysis },
  ) => {
    considered++;
    const trade = buildSuggestion(
      give,
      get,
      myRosterId,
      partner,
      mine,
      ctx,
      tolerance,
      minBenefitShare,
      rejections,
    );
    if (trade) found.push(trade);
  };

  let trades: SuggestedTrade[];
  if (direction === 'buy') {
    const summary = ctx.summaries.find((s) => s.rosterId === owner.rosterId);
    const analysis = analyses.get(owner.rosterId);
    if (!summary || !analysis) return empty('That team is no longer in this league.');
    const partner = { summary, analysis };
    for (const give of packages(pool(myRosterId, playerId))) offer(give, [pinned], partner);

    // Cheapest first: the least his manager will take is the question asked.
    const cost = (trade: SuggestedTrade) => sum(trade.give.map((a) => a.marketValue));
    const seen = new Set<string>();
    trades = found
      .sort((a, b) => cost(a) - cost(b) || b.score - a.score)
      .filter((trade) => !seen.has(trade.id) && seen.add(trade.id))
      .slice(0, maxResults);
  } else {
    const best = new Map<number, SuggestedTrade>();
    for (const summary of ctx.summaries) {
      if (summary.rosterId === myRosterId) continue;
      const analysis = analyses.get(summary.rosterId);
      if (!analysis) continue;
      const partner = { summary, analysis };
      const before = found.length;
      // Nothing back but the pick `balancePackage` adds, then their spares.
      offer([pinned], [], partner);
      for (const get of packages(pool(summary.rosterId, playerId))) offer([pinned], get, partner);
      for (const trade of found.slice(before)) {
        const seen = best.get(summary.rosterId);
        if (!seen || trade.score > seen.score) best.set(summary.rosterId, trade);
      }
    }
    // The rosters he does the most for, each with its best offer.
    trades = [...best.values()]
      .sort((a, b) => b.theirBenefit.total - a.theirBenefit.total)
      .slice(0, maxResults);
  }

  const searched = `Searched ${considered} packages around ${player.name} and found none worth proposing.`;
  return {
    trades,
    considered,
    rejections,
    note: trades.length > 0 ? null : searched,
    direction,
  };
}
