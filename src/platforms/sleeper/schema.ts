import * as z from 'zod/mini';

/**
 * Zod schemas for the Sleeper API, written against live responses.
 *
 * Deliberately permissive: anything we don't read is left off (z.object strips
 * unknown keys), and anything Sleeper can omit is optional/nullable. Observed
 * quirks that drove decisions here:
 *   - `owner_id` is null for orphan teams
 *   - `players`/`starters`/`taxi`/`reserve` are null on a brand-new roster
 *   - `starters` contains the literal string "0" for an unfilled slot
 *   - user `metadata.team_name` is absent unless the manager set a custom name
 */

export const sleeperLeagueSchema = z.object({
  league_id: z.string(),
  /**
   * The same league, one season earlier. The whole of a dynasty league's
   * history hangs off this one field.
   *
   * Two shapes for "there is no earlier season", both seen live: absent, and
   * the string `"0"`. The second is the one that bites — it is a perfectly
   * good league id as far as any type is concerned, and following it answers
   * 404. Every walk over this field has to stop on both.
   */
  previous_league_id: z.nullish(z.string()),
  name: z.string(),
  season: z.string(),
  status: z.string(),
  avatar: z.nullish(z.string()),
  total_rosters: z.number(),
  roster_positions: z.array(z.string()),
  /**
   * The league's rules.
   *
   * The count moves between leagues and between seasons of one league: 48 to 52
   * keys across four seasons of one real league, 47 to 51 across another. Sleeper
   * adds keys over time and without notice, which is the whole reason this object
   * strips what it does not name instead of failing on it.
   *
   * Every key below is `nullish` for the same reason in the other direction.
   * `waiver_bid_min` is the one to look at: published in every season of one of
   * those leagues and absent from every season of the other. Neither "always
   * there" nor "never there" would have survived contact with the second league.
   */
  settings: z.nullish(
    z.object({
      type: z.nullish(z.number()), // 0 redraft, 1 keeper, 2 dynasty
      num_teams: z.nullish(z.number()),
      taxi_slots: z.nullish(z.number()),
      taxi_years: z.nullish(z.number()),
      taxi_allow_vets: z.nullish(z.number()),
      reserve_slots: z.nullish(z.number()),
      reserve_allow_out: z.nullish(z.number()),
      reserve_allow_doubtful: z.nullish(z.number()),
      reserve_allow_na: z.nullish(z.number()),
      reserve_allow_sus: z.nullish(z.number()),
      reserve_allow_dnr: z.nullish(z.number()),
      reserve_allow_cov: z.nullish(z.number()),
      draft_rounds: z.nullish(z.number()),
      /** First playoff week — the regular season is everything before it. */
      playoff_week_start: z.nullish(z.number()),
      playoff_teams: z.nullish(z.number()),
      playoff_type: z.nullish(z.number()),
      playoff_round_type: z.nullish(z.number()),
      playoff_seed_type: z.nullish(z.number()),
      /** 0 disables pick trading. Every pick-balanced offer is illegal then. */
      pick_trading: z.nullish(z.number()),
      disable_trades: z.nullish(z.number()),
      /** Week trades close. `99` is Sleeper's "no deadline". */
      trade_deadline: z.nullish(z.number()),
      best_ball: z.nullish(z.number()),
      /** Teams also play the league median each week. */
      league_average_match: z.nullish(z.number()),
      waiver_type: z.nullish(z.number()),
      waiver_budget: z.nullish(z.number()),
      waiver_bid_min: z.nullish(z.number()),
    }),
  ),
  scoring_settings: z.nullish(z.record(z.string(), z.number())),
});

/**
 * One roster's entry in a week's matchups.
 *
 * Sleeper does not publish a schedule as such. It publishes, per week, a row
 * per roster carrying a `matchup_id`, and two rows sharing one is what a
 * fixture *is* — so the schedule has to be reassembled by grouping.
 *
 * `matchup_id` is null for a roster with no fixture that week, which happens in
 * leagues with an odd number of teams and in weeks Sleeper has not scheduled.
 */
export const sleeperMatchupSchema = z.object({
  roster_id: z.number(),
  matchup_id: z.nullish(z.number()),
  points: z.nullish(z.number()),
  /**
   * What Sleeper actually paid each rostered player that week, under this
   * league's own rules.
   *
   * The single most useful field the API publishes and the app ignored: it is
   * an *oracle* for `engine/scoring`, in every league, for every played week.
   * It rides along in a response the schedule already fetches, so reading it
   * costs nothing — see `loadSchedule`.
   */
  players_points: z.nullish(z.record(z.string(), z.number())),
  /**
   * The lineup this manager actually set that week, in slot order.
   *
   * Positional exactly like the roster's own `starters`, `"0"` and all — see
   * `mapSetLineup`. This is the one on the *week*, which is the only place the
   * past is recorded: the roster endpoint knows one lineup, the last one set,
   * and by January that is a week-17 lineup standing in front of seventeen
   * others nobody can see any more.
   */
  starters: z.nullish(z.array(z.string())),
  /**
   * Everyone on the roster that week, IR and taxi included.
   *
   * The roster *as it was*, which is why bench arithmetic reads this and not
   * the roster endpoint: a man traded away in October is on this list in
   * September, where he belongs, and gone from the roster feed entirely.
   */
  players: z.nullish(z.array(z.string())),
});

export const sleeperMatchupsSchema = z.array(sleeperMatchupSchema);

/**
 * One game of a playoff bracket (#52).
 *
 * `r` is the round and `m` the match number. `p` marks a placement game — 1
 * for the final, 3 for third place, 5 for fifth — and is absent on the games
 * that decide who advances. Verified against a live 2025 winners bracket, which
 * carries both a `p:3` and a `p:5`. `t1_from`/`t2_from` say where a team came
 * from and are not needed: the teams themselves are on the row.
 */
export const sleeperBracketMatchSchema = z.object({
  r: z.number(),
  m: z.number(),
  t1: z.nullish(z.number()),
  t2: z.nullish(z.number()),
  w: z.nullish(z.number()),
  l: z.nullish(z.number()),
  p: z.nullish(z.number()),
});

export const sleeperBracketSchema = z.array(sleeperBracketMatchSchema);

export const sleeperRosterSchema = z.object({
  roster_id: z.number(),
  owner_id: z.nullish(z.string()),
  /**
   * The team's other managers, by user id: null when it has none. A co-owner
   * has the league in his own league list and is in the league's users, so he
   * is as much the team's manager as `owner_id` is (#161, checked 2026-11-16).
   */
  co_owners: z.nullish(z.array(z.string())),
  players: z.nullish(z.array(z.string())),
  starters: z.nullish(z.array(z.string())),
  taxi: z.nullish(z.array(z.string())),
  reserve: z.nullish(z.array(z.string())),
  settings: z.nullish(
    z.object({
      wins: z.nullish(z.number()),
      losses: z.nullish(z.number()),
      ties: z.nullish(z.number()),
      fpts: z.nullish(z.number()),
      fpts_decimal: z.nullish(z.number()),
      /**
       * Sleeper's own season total for the best lineup this roster could have
       * fielded — its "potential points".
       *
       * The oracle for `engine/benchPoints`, and the second one this API has
       * turned out to publish: `players_points` lets the scoring engine check
       * itself, and this lets the lineup arithmetic built on top of it do the
       * same. It rides along in a response the history walk already makes.
       *
       * Split across two keys with the decimals as an integer, the same way
       * `fpts` is — `ppts: 2385, ppts_decimal: 22` is 2385.22.
       */
      ppts: z.nullish(z.number()),
      ppts_decimal: z.nullish(z.number()),
      /**
       * FAAB this roster has spent, which is not the same as FAAB it has lost.
       *
       * It goes **negative** when a manager acquires budget in a trade: one
       * roster in the four-season test league reads `-20` against a $150
       * league, meaning $170 to spend. So remaining budget is `budget - used`
       * and nothing may clamp `used` at zero or assume the remainder fits
       * inside the league's own budget — see `engine/bids`.
       */
      waiver_budget_used: z.nullish(z.number()),
      /**
       * Rolling-waiver order, published by both test leagues even though both
       * run FAAB. It is what a non-FAAB league has instead of a bid, and #47
       * shows it there rather than inventing a price.
       */
      waiver_position: z.nullish(z.number()),
    }),
  ),
});

/**
 * One roster move: a trade, a waiver claim, a free-agent pickup, or a
 * commissioner's correction.
 *
 * Written against 3,264 live transactions across seven league-seasons of two
 * real leagues. Every key below is present on every row Sleeper returns — it
 * emits the whole shape and fills the irrelevant halves with `null`, which is
 * why so much of this is nullable rather than optional.
 *
 * The counts, for what each field is worth:
 * `free_agent` 1,902 · `waiver` 1,155 · `trade` 163 · `commissioner` 44.
 */
export const sleeperTransactionSchema = z.object({
  transaction_id: z.string(),
  type: z.string(),
  /** `complete` or `failed`. Only waivers ever fail — 461 of them. */
  status: z.string(),
  /** The week, and it always matches the week asked for. Checked on all 3,264. */
  leg: z.nullish(z.number()),
  /** Milliseconds. The only reliable ordering across a season. */
  created: z.nullish(z.number()),
  /** Rosters involved. Two for a trade — except the one three-way seen live. */
  roster_ids: z.nullish(z.array(z.number())),
  /** Player id to the roster that received him. Null on a drop-only move. */
  adds: z.nullish(z.record(z.string(), z.number())),
  /** Player id to the roster that gave him up. Null 1,273 times of 3,264. */
  drops: z.nullish(z.record(z.string(), z.number())),
  /** The user who initiated it, for a trade's proposing side. */
  creator: z.nullish(z.string()),
  /** Rosters that agreed. Null on every commissioner move. */
  consenter_ids: z.nullish(z.array(z.number())),
  /**
   * Picks changing hands in a trade — 135 of the 163 trades carry one.
   *
   * `roster_id` is the roster the pick originally belonged to, `owner_id` the
   * roster taking it and `previous_owner_id` the one giving it up. The same
   * convention as `traded_picks`, which the app already reads.
   */
  draft_picks: z.nullish(
    z.array(
      z.object({
        season: z.string(),
        round: z.number(),
        roster_id: z.nullish(z.number()),
        owner_id: z.nullish(z.number()),
        previous_owner_id: z.nullish(z.number()),
      }),
    ),
  ),
  /** FAAB moved as part of a trade. Seen on 17 of them. */
  waiver_budget: z.nullish(
    z.array(
      z.object({
        amount: z.number(),
        sender: z.number(),
        receiver: z.number(),
      }),
    ),
  ),
  settings: z.nullish(
    z.object({
      /**
       * What was bid on a waiver claim, winning or losing.
       *
       * The field #50 was written to verify and could not, because the test
       * league had no history at the time. It is real: 1,038 of the 1,155
       * waiver rows carry one, only waivers ever do, and the values run 0 to
       * 120 with a median of 1.
       *
       * **Zero is a real bid.** A claim at $0 and a league that does not run
       * FAAB both have to survive this schema distinguishably, which is why
       * this is nullish rather than defaulted.
       */
      waiver_bid: z.nullish(z.number()),
      /** Priority within one waiver run. */
      seq: z.nullish(z.number()),
      /** 1 when the trade was a counter-offer. Seen 14 times. */
      is_counter: z.nullish(z.number()),
    }),
  ),
});

export const sleeperTransactionsSchema = z.array(sleeperTransactionSchema);

export const sleeperUserSchema = z.object({
  user_id: z.string(),
  display_name: z.nullish(z.string()),
  avatar: z.nullish(z.string()),
  metadata: z.nullish(
    z.object({
      team_name: z.nullish(z.string()),
    }),
  ),
});

export const sleeperPlayerSchema = z.object({
  player_id: z.nullish(z.string()),
  first_name: z.nullish(z.string()),
  last_name: z.nullish(z.string()),
  full_name: z.nullish(z.string()),
  position: z.nullish(z.string()),
  team: z.nullish(z.string()),
  age: z.nullish(z.number()),
  years_exp: z.nullish(z.number()),
  injury_status: z.nullish(z.string()),
  search_rank: z.nullish(z.number()),
});

/**
 * `roster_id` is the roster the pick ORIGINALLY belonged to; `owner_id` is the
 * roster holding it now. Picks absent from this feed are still held by their
 * original owner.
 */
export const sleeperTradedPickSchema = z.object({
  season: z.string(),
  round: z.number(),
  roster_id: z.number(),
  owner_id: z.number(),
  previous_owner_id: z.nullish(z.number()),
});

/**
 * A draft, as `/league/<id>/drafts` and `/draft/<id>` return it.
 *
 * `slot_to_roster_id` is the field worth having: it maps a draft slot straight
 * to a roster, so it survives an orphan team, which the user-keyed
 * `draft_order` does not. The list endpoint omits it, so it is optional here
 * and read from the per-draft endpoint.
 */
export const sleeperDraftSchema = z.object({
  draft_id: z.string(),
  season: z.string(),
  status: z.string(),
  /** "linear" or "snake" — snake reverses even rounds. */
  type: z.string(),
  slot_to_roster_id: z.nullish(z.record(z.string(), z.nullish(z.number()))),
  settings: z.nullish(
    z.object({
      rounds: z.nullish(z.number()),
      teams: z.nullish(z.number()),
    }),
  ),
});

export const sleeperDraftsSchema = z.array(sleeperDraftSchema);

/**
 * One player's projected stat line for one week (#149).
 *
 * From `api.sleeper.app/projections`, which is **not** part of Sleeper's
 * documented API — it is what Sleeper's own app reads, answers any origin with
 * `access-control-allow-origin: *`, and was checked live on 2026-09-29. The
 * stats are keyed exactly as a league's `scoring_settings` are (`rec`,
 * `rec_yd`, `bonus_rec_te`, `pts_allow_7_13`…), which is what lets a projection
 * be scored under a league's own rules by multiplying matching keys.
 *
 * `opponent` is null for players with no game projected, which is most of the
 * payload. A defence's `player_id` is its team code, as on a roster.
 *
 * Each row also embeds the player, including his `injury_status`, which is the
 * fresher copy of the designation (#184): the full index is cached for a day
 * because Sleeper asks for that, and this is refetched every half hour. Checked
 * live on 2026-10-22: identical to the index for all 3,302 rows, and both are
 * held for ten minutes at Sleeper's CDN. Optional, so a row without it changes
 * nothing.
 */
export const sleeperProjectionSchema = z.object({
  player_id: z.string(),
  team: z.nullish(z.string()),
  opponent: z.nullish(z.string()),
  stats: z.record(z.string(), z.nullish(z.number())),
  player: z.nullish(z.object({ injury_status: z.nullish(z.string()) })),
});
export const sleeperProjectionsSchema = z.array(sleeperProjectionSchema);

/**
 * One NFL game in a season's schedule (#152).
 *
 * From `api.sleeper.app/schedule/nfl/regular/{season}` — undocumented, like the
 * projections beside it, and checked live on 2026-09-30: CORS `*`, and a
 * `status` per game. Seen so far: `pre_game` and `complete`. Whatever Sleeper
 * calls a game in progress, it is not `pre_game`, and that is the only test
 * the lineup relies on — so a spelling nobody has observed yet cannot break it.
 */
export const sleeperGameSchema = z.object({
  week: z.number(),
  home: z.string(),
  away: z.string(),
  status: z.string(),
});
export const sleeperScheduleSchema = z.array(sleeperGameSchema);

export const sleeperStateSchema = z.object({
  season: z.string(),
  season_type: z.string(),
  week: z.nullish(z.number()),
  /**
   * The season leagues are filed under, and the one before it (#160). Checked
   * live 2026-10-19: `"2026"` and `"2025"`. Can run ahead of `season` in the
   * offseason, when leagues renew before the NFL year turns over.
   */
  league_season: z.nullish(z.string()),
  previous_season: z.nullish(z.string()),
});

/**
 * `/user/<username>` answers 200 with a literal `null` body for an unknown
 * name rather than 404, so the schema has to accept null and the caller has to
 * translate it into a real "not found".
 */
export const sleeperAccountSchema = z.nullable(
  z.object({
    user_id: z.string(),
    username: z.nullish(z.string()),
    display_name: z.nullish(z.string()),
    avatar: z.nullish(z.string()),
  }),
);

/**
 * One entry of `/user/<user_id>/leagues/nfl/<season>` (#160): one season of
 * one sport, so a league that has not renewed yet is absent from the new
 * season's list. An unknown user id answers `[]`, not an error.
 */
export const sleeperUserLeagueSchema = z.object({
  league_id: z.string(),
  name: z.string(),
  season: z.string(),
  total_rosters: z.nullish(z.number()),
  status: z.nullish(z.string()),
  avatar: z.nullish(z.string()),
  /** `type`: 0 redraft, 1 keeper, 2 dynasty. */
  settings: z.nullish(z.object({ type: z.nullish(z.number()) })),
});
export const sleeperUserLeaguesSchema = z.array(sleeperUserLeagueSchema);

export const sleeperRostersSchema = z.array(sleeperRosterSchema);
export const sleeperUsersSchema = z.array(sleeperUserSchema);
export const sleeperPlayersSchema = z.record(z.string(), sleeperPlayerSchema);
export const sleeperTradedPicksSchema = z.array(sleeperTradedPickSchema);

export type SleeperLeague = z.infer<typeof sleeperLeagueSchema>;
export type SleeperRoster = z.infer<typeof sleeperRosterSchema>;
export type SleeperUser = z.infer<typeof sleeperUserSchema>;
export type SleeperPlayer = z.infer<typeof sleeperPlayerSchema>;
export type SleeperTradedPick = z.infer<typeof sleeperTradedPickSchema>;
export type SleeperState = z.infer<typeof sleeperStateSchema>;
export type SleeperProjection = z.infer<typeof sleeperProjectionSchema>;
export type SleeperGame = z.infer<typeof sleeperGameSchema>;
export type SleeperMatchup = z.infer<typeof sleeperMatchupSchema>;
export type SleeperBracketMatch = z.infer<typeof sleeperBracketMatchSchema>;
export type SleeperTransaction = z.infer<typeof sleeperTransactionSchema>;
export type SleeperDraft = z.infer<typeof sleeperDraftSchema>;
export type SleeperAccount = NonNullable<z.infer<typeof sleeperAccountSchema>>;
export type SleeperUserLeague = z.infer<typeof sleeperUserLeagueSchema>;
