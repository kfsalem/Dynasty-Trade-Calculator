import type {
  InjuryStatus,
  League,
  LineupSlot,
  Matchup,
  Player,
  Position,
  SeasonPhase,
  WaiverSettings,
} from '../types';
import type { KnownDraftOrder, TradedPickRef } from '../engine/picks';

/**
 * Everything a loaded league needs, already in canonical form.
 *
 * Providers resolve their own player universe and hand back only the players
 * actually referenced by rosters, so callers never deal with a platform's
 * full player database or its id conventions.
 */
export interface LeagueBundle {
  league: League;
  players: Map<string, Player>;
  /**
   * Everyone on an NFL team that nobody in this league rosters.
   *
   * A separate field rather than a widening of `players`, and the separation is
   * load-bearing. Replacement level is derived from the rostered universe —
   * `bestLineup` over `players`, then `startersByPosition` — and it sets every
   * value in the app. A free agent leaking into `players` would move it
   * silently, in the same quiet way the clamp bug did (`docs/DESIGN.md`), and
   * the model is most sensitive to exactly this: a change in *who is being
   * ranked*. Two fields make that leak impossible rather than merely unlikely.
   *
   * Filtered to players on an actual NFL team. The slimmed index carries
   * several thousand more who are retired or unsigned, and nobody picks those
   * up.
   */
  freeAgents: Map<string, Player>;
  /** Picks that have changed hands. Untraded picks stay with their original roster. */
  tradedPicks: TradedPickRef[];
  /** Current real-world season, for deciding which draft classes are tradeable. */
  currentSeason: string;
  /**
   * Current NFL week, or null if the platform does not say.
   *
   * Decides how much of the schedule is still to play. Null is not zero — a
   * consumer that cannot tell which week it is should decline to answer rather
   * than simulate a season that has already happened.
   */
  currentWeek: number | null;
  /**
   * Which part of the calendar `currentWeek` is counting.
   *
   * Without it the number is ambiguous in the one direction that costs
   * something: preseason weeks count from 1 exactly like regular-season ones,
   * so August looks like September. `unknown` from a platform that does not
   * say. See `SeasonPhase`.
   */
  seasonPhase: SeasonPhase;
  /**
   * Draft orders the platform publishes, which beat any projection. Empty when
   * no draft has been set up yet, which is the normal state for seasons past
   * the next one.
   */
  draftOrders: KnownDraftOrder[];
}

/**
 * What each platform says it paid each player, by week and then by player id.
 *
 * The oracle for `engine/scoring`. Every other number this app produces is a
 * model that can only be checked against its own intent; this one can be
 * checked against the league it is running in, because the platform publishes
 * the answer it actually used.
 *
 * Empty before a game has been played, which is the normal state of a league in
 * August — an absent week is "not yet", never "nobody scored".
 */
export type AwardedPoints = Map<number, Map<string, number>>;

/**
 * A season's fixtures, plus what the platform paid in them.
 *
 * One shape rather than two calls because they arrive in one response. Keeping
 * them apart would mean either fetching every week twice or inventing a cache
 * to avoid it.
 */
export interface Schedule {
  matchups: Matchup[];
  awarded: AwardedPoints;
}

/**
 * One roster's week, as the platform recorded it at the time.
 *
 * The past tense is the point. A roster feed knows one lineup — the last one
 * set — and one set of players: the ones there now. Everything a manager did
 * before this week is gone from it. This is the same facts per week, which is
 * the only form in which a season can be re-read.
 */
export interface WeekLineup {
  week: number;
  rosterId: number;
  /**
   * The lineup he set, positional and aligned to that season's starting slots.
   * `null` is a slot left empty; an empty array is a week that cannot be
   * aligned to the slots at all. See `mapSetLineup`.
   */
  starterIds: (string | null)[];
  /**
   * Everyone on the roster that week — IR and taxi included, deliberately.
   *
   * This is the pool the platform's own "potential points" is computed over,
   * measured: matching it is what lets `engine/benchPoints` check itself
   * against Sleeper's figure instead of asking to be believed. It is also the
   * only pool the API supports, since no endpoint publishes who was parked in
   * a given week — see `docs/ROADMAP.md`.
   */
  playerIds: string[];
  /** What each of them was paid that week, under the league's own rules. */
  points: Map<string, number>;
}

/**
 * One season of a league, as its own league.
 *
 * A dynasty league is a chain of them — every season is a separate league id on
 * Sleeper, joined by `previous_league_id`. They are not interchangeable:
 * starting slots, scoring and even the manager list move between seasons, so
 * every figure derived here has to be computed against the season it came from
 * rather than against the league as it stands today.
 */
export interface SeasonHistory {
  leagueId: string;
  season: string;
  /** That season's starting slots. They really do change year to year. */
  startingSlots: LineupSlot[];
  /**
   * Who owned each roster that season, keyed by the roster id of *that* season.
   *
   * `userId` is the identity that survives across seasons; `rosterId` is not,
   * and a history keyed on it attributes one manager's season to another the
   * first time a league reshuffles. Null for an orphan team, which is a real
   * state — one of the test leagues carries one through a whole season.
   */
  managers: Map<number, SeasonManager>;
  /** Every played week. An unplayed one is absent rather than zeroed. */
  weeks: WeekLineup[];
  /**
   * What the platform says each roster scored and could have scored, for the
   * season. Sleeper's own answer to the question `engine/benchPoints` asks.
   */
  claimed: Map<number, ClaimedTotals>;
  /**
   * Every team's score each week, regular season and playoffs, with who it
   * played (#52). Separate from `weeks`, which is lineups for the regular
   * season only and is what the bench arithmetic reads.
   */
  results: TeamResult[];
  /** How the season's playoffs ran, and how they came out (#52). */
  playoffs: SeasonPlayoffs;
}

/** One team's score in one week, and the fixture it came from. */
export interface TeamResult {
  week: number;
  rosterId: number;
  /**
   * Shared by the two teams that played each other. Null for a team with no
   * fixture that week — a bye, or a playoff week it was not in.
   */
  matchupId: number | null;
  points: number;
}

/** A season's playoff format and both brackets. */
export interface SeasonPlayoffs {
  /** The first playoff week; the regular season is every week before it. */
  weekStart: number;
  teams: number;
  /**
   * Sleeper's `playoff_round_type`: 0 is one week per round, 1 a two-week
   * final, 2 two weeks per round. Only 0 has been checked against a live
   * league; see `roundWeeks`.
   */
  roundType: number | null;
  winners: BracketMatch[];
  losers: BracketMatch[];
}

/** One game of a bracket. */
export interface BracketMatch {
  round: number;
  match: number;
  teams: [number | null, number | null];
  winner: number | null;
  loser: number | null;
  /**
   * Set on a placement game: 1 for the final, 3 for third place, 5 for fifth.
   * Null on a game that decides who advances.
   */
  placement: number | null;
}

export interface SeasonManager {
  userId: string | null;
  /** Display name, or a stand-in when the team had no owner. */
  name: string;
  teamName: string;
  /**
   * Set only where the platform lists no owner and one person made nearly all
   * of the team's moves (#211): who, and how many of how many. `userId` is
   * theirs too once the season has been credited to them, so a manager with
   * both is one whose name came from the moves and not from the platform.
   */
  ranBy?: { userId: string; moves: number; of: number };
}

/** As much of a player as reading the past requires. */
export interface HistoryPlayer {
  position: Position;
  name: string;
}

/** A platform's own season totals: what it paid, and its own best lineup. */
export interface ClaimedTotals {
  scored: number;
  potential: number;
}

/**
 * Every season a league can reach, newest first, plus the positions to read it with.
 *
 * The positions ride along rather than being looked up by the caller, and that
 * is load-bearing: a history spans players who have since retired, been cut, or
 * left for another league, and none of them are in the roster-derived player
 * map. Resolving them here — out of the player index the adapter already holds
 * — keeps them out of `LeagueBundle.players`, where an extra body would move
 * replacement level for the whole app. See `LeagueBundle.freeAgents` for the
 * same argument made once already.
 */
export interface LeagueHistory {
  seasons: SeasonHistory[];
  /**
   * Position and name for everyone the history mentions.
   *
   * Deliberately not a `Player`. A history spans men who have retired, been
   * cut, or been traded away, and the two facts a bench comparison needs of
   * them — what slot they could fill, and what to call them on screen — are the
   * two that do not go stale. Anything richer would invite this map to be
   * merged into the app's real one, which is the leak `freeAgents` exists to
   * prevent.
   */
  players: Map<string, HistoryPlayer>;
  /**
   * Seasons the walk could not reach, and why.
   *
   * A chain can stop early: a league deleted, a season that predates the
   * platform, an id that answers 404. The count is carried so the UI can say
   * "three seasons" rather than implying it read them all.
   */
  truncated: boolean;
}

/**
 * What a league did to its rosters: a trade, a claim, a pickup, a correction.
 *
 * The record of what these particular managers actually do, as opposed to what
 * a model says they should. Nothing in the app reads it yet — #76 prices a
 * league's own habits from it, #77 models who trades with whom, and #47's bid
 * advice calibrates on the bids in it — and the point of gathering it here is
 * that those three do not each invent their own reading of the same feed.
 */
export interface LeagueTransaction {
  id: string;
  season: string;
  /**
   * The week it was filed under.
   *
   * Week 1 is not a week. Sleeper files the whole offseason there — a quarter
   * of all transactions and half of all trades, measured — so a consumer
   * counting activity per week has to know that its first bar is a different
   * kind of thing from the sixteen after it.
   */
  week: number;
  type: TransactionType;
  /**
   * Whether it went through.
   *
   * A failed one is still evidence, and the reason this is a field rather than
   * a filter: only waivers ever fail, and a losing bid says what it took to
   * beat somebody. That is the other half of the FAAB signal #76 wants.
   */
  succeeded: boolean;
  /** Milliseconds. The only ordering that holds across a whole season. */
  created: number;
  /** Every roster involved. Usually two on a trade; a three-way happens. */
  rosterIds: number[];
  /** Player id to the roster that received him. */
  adds: Map<string, number>;
  /** Player id to the roster that gave him up. */
  drops: Map<string, number>;
  /** Picks that changed hands, on the 83% of trades that include one. */
  picks: TransactionPick[];
  /** FAAB moved between rosters as part of a trade. */
  budget: BudgetMove[];
  /**
   * What was bid, winning or losing. Null when there was no bid at all.
   *
   * Never conflate null with zero here: a $0 claim is a real bid a manager
   * chose to make, and a league running priority waivers instead of FAAB
   * publishes no bid at all. They are different facts and #47 needs both.
   */
  bid: number | null;
}

/**
 * Sleeper's four, plus the one this app has not seen.
 *
 * `unknown` rather than a guess, the same way `SeasonPhase` handles it: a type
 * the platform adds later should survive the mapper as something a consumer can
 * skip, not be quietly filed as a free-agent pickup.
 */
export type TransactionType =
  | 'trade'
  | 'waiver'
  | 'free_agent'
  | 'commissioner'
  | 'unknown';

/**
 * A pick changing hands, in the convention `traded_picks` already uses:
 * `originalRosterId` owned it to begin with, `fromRosterId` gave it up, and
 * `toRosterId` holds it after.
 */
export interface TransactionPick {
  season: string;
  round: number;
  originalRosterId: number | null;
  fromRosterId: number | null;
  toRosterId: number | null;
}

/** FAAB moving between two rosters inside a trade. */
export interface BudgetMove {
  amount: number;
  fromRosterId: number;
  toRosterId: number;
}

/**
 * Every roster move a league can still account for, newest first.
 *
 * Newest first because that is the order every consumer wants: recency is what
 * makes a habit current, and a league's last twenty trades say more about how
 * it prices than its first twenty did.
 */
export interface TransactionHistory {
  transactions: LeagueTransaction[];
  /** Seasons that contributed at least one, newest first. */
  seasons: string[];
  /**
   * Who owned each roster, per season, keyed season then roster id.
   *
   * Every transaction above names rosters, and a roster id is a position in one
   * season's table rather than a person: keyed on it, the test league's trade
   * counts read a 5.4x spread between its busiest and quietest manager, and
   * keyed on `userId` they read 6.1x — because the two are not the same
   * eleven people. A feed about what managers do is unusable without this, so
   * it is carried here rather than left for each consumer to join against
   * `LeagueHistory` and pay for a walk over lineups it does not want.
   *
   * Two extra requests per season on a walk of eighteen. `SeasonManager.userId`
   * is null for an orphan team, and a transaction touching one is evidence
   * about nobody — see `engine/managers`, which skips rather than guesses.
   */
  managers: Map<string, Map<number, SeasonManager>>;
  /**
   * The position of every player this history names, for the ones the platform
   * still knows.
   *
   * Carried here because the alternative loses observations and does not lose
   * them at random. `LeagueBundle` holds rostered players and free agents on an
   * NFL team, which is 88% and 76% of the players these two leagues have ever
   * bid on — the missing quarter is men who have since left the league, and a
   * player who washed out was a cheaper claim than one who stuck. Reading
   * positions off the bundle would bias every learned price upward by dropping
   * exactly the cheap end.
   *
   * The platform's own player index is where these come from, and it is a
   * request the app already makes and caches for the league itself, so this
   * costs nothing but the join.
   */
  positions: Map<string, Position>;
  /**
   * The waiver rules each season actually ran under, keyed by season.
   *
   * A bid is a number of dollars out of a budget, and neither the budget nor
   * the mechanism is a constant of a league. The Eternal Rebuild ran rolling
   * waivers on a $100 budget in 2023 and FAAB on $150 from 2024 — same chain,
   * same managers, a different currency. Normalising four seasons of bids
   * against whatever the league charges *today* would silently rescale every
   * one of them, so the season's own budget is carried with them.
   *
   * Free: the walk already fetches each season's league object to find the one
   * before it.
   */
  waivers: Map<string, WaiverSettings>;
  /** True when the walk could not reach the whole chain. See `LeagueHistory`. */
  truncated: boolean;
}

/**
 * The seam that makes this multi-platform.
 *
 * Adding MyFantasyLeague or Fleaflicker means writing one more implementation
 * of this interface. No UI, hook, or engine code changes — nothing downstream
 * knows which platform a league came from.
 */
export interface LeagueProvider {
  id: League['platform'];
  label: string;
  /** Accept a raw id or a pasted league URL. Returns null if unrecognizable. */
  parseLeagueId(input: string): string | null;
  /**
   * A user's leagues, found by username (#160).
   *
   * This season's when there are any, and last season's otherwise: a league
   * only appears in a season's list once it has renewed, so in the offseason
   * the new list is often empty while the old one is full. Rejects with a
   * readable message for a username that does not exist.
   */
  findLeagues?(username: string): Promise<LeagueSearch>;
  /**
   * The same list for a manager known by id, such as the claimed team's
   * owner: the header's league switcher (#161).
   */
  leaguesForUser?(userId: string): Promise<UserLeagues>;
  loadLeague(leagueId: string): Promise<LeagueBundle>;
  /**
   * The regular season's fixtures, weeks 1 through `throughWeek`.
   *
   * Separate from `loadLeague` because only one feature needs it and it costs a
   * request per week — nothing else in the app should wait on a schedule to
   * render a roster.
   *
   * Optional on purpose. A platform that does not publish a schedule, or
   * publishes one this app cannot read, costs the playoff-odds feature and
   * nothing else; the alternative is a required method that some provider has
   * to satisfy by lying.
   */
  loadSchedule?(leagueId: string, throughWeek: number): Promise<Schedule>;
  /**
   * Every season this league can reach, walked backwards from today.
   *
   * The most expensive call in the app — a request per week per season, some
   * seventy of them for a four-year league — and the most skippable. Nothing
   * renders on it, nothing is priced by it, and a platform that has no history
   * to give costs one panel.
   *
   * Optional for the same reason `loadSchedule` is: a provider that cannot
   * supply this should say so by not implementing it, not by returning
   * something empty that reads as "this league has never played a game".
   */
  loadHistory?(leagueId: string): Promise<LeagueHistory>;
  /**
   * Every roster move the league has made, across every season it can reach.
   *
   * The same walk `loadHistory` makes, one endpoint over, and the same policy:
   * lazy, cached, and nothing renders on it. Separate from `loadHistory`
   * because the two are wanted by different surfaces at different times, and
   * folding them together would make a panel about bench points pay for a feed
   * about trades.
   */
  loadTransactions?(leagueId: string): Promise<TransactionHistory>;
  /**
   * One week of one season's moves, for a surface that wants a single week and
   * not the whole walk (#169). Rosters are that season's ids.
   */
  loadWeekTransactions?(
    leagueId: string,
    season: string,
    week: number,
  ): Promise<LeagueTransaction[]>;
  /**
   * What each player is projected to do in one week, as raw stat lines (#149).
   *
   * Optional, and allowed to fail, for the same reason the schedule is: the
   * lineup panel ranks on it when it arrives and falls back to value when it
   * does not, and nothing else waits on it.
   */
  loadProjections?(
    season: string,
    week: number,
    positions: readonly string[],
  ): Promise<WeekProjections>;
  /**
   * Where each NFL game in `week` stands, by the team codes rosters use.
   *
   * The platform locks a player at his kickoff, so from Thursday night on part
   * of a lineup can no longer change (#152); and once his game is over, what he
   * scored is final (#162). Optional and allowed to fail: the panel then
   * assumes nothing has started, which is right until Thursday.
   */
  loadWeekGames?(season: string, week: number): Promise<WeekGames>;
  /**
   * Who plays whom in one week, and what every player has scored in it so far
   * (#162).
   *
   * Separate from `loadSchedule` because that one is fetched once a day for
   * the playoff simulation, and this one has to be live on a Sunday. Optional
   * and allowed to fail: the matchup line is then simply absent.
   */
  loadWeekMatchups?(leagueId: string, week: number): Promise<WeekMatchups>;
}

/** A username's leagues, for picking one to load. */
export interface LeagueSearch {
  userId: string;
  /** How the platform shows the user, for "Leagues for …". */
  displayName: string;
  /** The season the list is for, which is last season's when this one has none. */
  season: string;
  leagues: LeagueChoice[];
}

/** A manager's leagues, when the manager is already known by id. */
export type UserLeagues = Omit<LeagueSearch, 'displayName'>;

export interface LeagueChoice {
  leagueId: string;
  name: string;
  teams: number | null;
  format: 'dynasty' | 'keeper' | 'redraft' | null;
}

/** One week's NFL games, as the two sets of teams a lineup cares about. */
export interface WeekGames {
  /** Teams whose game has kicked off, finished ones included. */
  started: ReadonlySet<string>;
  /** Teams whose game is over, so their players' points are final. */
  finished: ReadonlySet<string>;
}

/** One week of a league's fixtures, live. */
export interface WeekMatchups {
  /** Fixtures, with each roster's score so far (null before anybody scores). */
  fixtures: Matchup[];
  /** Points each rostered player has scored this week, under the league's rules. */
  points: ReadonlyMap<string, number>;
}

/** One player's projection for one week, before any league's scoring is applied. */
export interface PlayerProjection {
  /** The opposing team's code, or null when no game is projected. */
  opponent: string | null;
  /** Stat line keyed by the platform's scoring keys. Zeros may be absent. */
  stats: Readonly<Record<string, number>>;
  /**
   * His injury designation as of this projection (#184): null when he has none,
   * absent when the platform did not say. Fresher than the player index, which
   * is cached for a day — see `engine/freshInjuries`.
   */
  injury?: InjuryStatus | null;
}

/** Keyed by player id — a defence by its team code, as on a roster. */
export type WeekProjections = ReadonlyMap<string, PlayerProjection>;
