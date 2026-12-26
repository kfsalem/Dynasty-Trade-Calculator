import { isPosition } from '../../types';
import { fetchJson, ApiError } from '../../lib/http';
import { cached, TTL } from '../../lib/cache';
import { isSampleId, sampleResponse } from './sample';
import type { ZodMiniType } from 'zod/mini';
import {
  sleeperLeagueSchema,
  sleeperRostersSchema,
  sleeperUsersSchema,
  sleeperPlayersSchema,
  sleeperTradedPicksSchema,
  sleeperDraftSchema,
  sleeperDraftsSchema,
  sleeperStateSchema,
  sleeperProjectionsSchema,
  sleeperScheduleSchema,
  sleeperAccountSchema,
  sleeperUserLeaguesSchema,
  sleeperMatchupsSchema,
  sleeperTransactionsSchema,
  sleeperBracketSchema,
  type SleeperBracketMatch,
  type SleeperMatchup,
  type SleeperTransaction,
  type SleeperLeague,
  type SleeperRoster,
  type SleeperUser,
  type SleeperTradedPick,
  type SleeperDraft,
  type SleeperState,
  type SleeperProjection,
  type SleeperGame,
  type SleeperAccount,
  type SleeperUserLeague,
} from './schema';

const BASE = 'https://api.sleeper.app/v1';

/**
 * A league-scoped endpoint: `/league/{id}…` or `/draft/{id}`.
 *
 * The one place the sample league (#159) is decided. A sample id reads the
 * recorded response and validates it with the schema a live one would meet,
 * so a stale recording fails the same way a changed API would.
 */
async function leagueScoped<T>(id: string, path: string, schema: ZodMiniType<T>): Promise<T> {
  if (!isSampleId(id)) return fetchJson(`${BASE}${path}`, schema);
  const parsed = schema.safeParse(await sampleResponse(path));
  if (!parsed.success) {
    throw new ApiError(`The sample league's ${path} no longer matches what the app reads.`);
  }
  return parsed.data;
}

/** The subset of Sleeper's player blob we actually keep. */
export interface SlimPlayer {
  id: string;
  name: string;
  position: string;
  team: string | null;
  age: number | null;
  yearsExp: number | null;
  injuryStatus: string | null;
}

export type PlayerIndex = Record<string, SlimPlayer>;

/**
 * Accepts a bare league ID or any Sleeper URL containing one.
 *
 * Users copy the address bar far more often than they dig out the raw ID, and
 * the public brief says a stranger should be able to get in on the first try.
 */
export function parseLeagueId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{6,}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/(?:leagues?|draft)\/(\d{6,})/i) ?? trimmed.match(/(\d{15,})/);
  return match ? match[1] : null;
}

export function getLeague(leagueId: string): Promise<SleeperLeague> {
  return leagueScoped(leagueId, `/league/${leagueId}`, sleeperLeagueSchema);
}

export function getRosters(leagueId: string): Promise<SleeperRoster[]> {
  return leagueScoped(leagueId, `/league/${leagueId}/rosters`, sleeperRostersSchema);
}

export function getUsers(leagueId: string): Promise<SleeperUser[]> {
  return leagueScoped(leagueId, `/league/${leagueId}/users`, sleeperUsersSchema);
}

export function getTradedPicks(leagueId: string): Promise<SleeperTradedPick[]> {
  return leagueScoped(leagueId, `/league/${leagueId}/traded_picks`, sleeperTradedPicksSchema);
}

/**
 * Every draft this league has, newest first in Sleeper's ordering.
 *
 * The rookie draft for the upcoming season hangs off the league the app
 * already loads, so no `previous_league_id` walking is needed to reach it.
 */
export function getDrafts(leagueId: string): Promise<SleeperDraft[]> {
  return leagueScoped(leagueId, `/league/${leagueId}/drafts`, sleeperDraftsSchema);
}

/** One draft in full. The list endpoint leaves out `slot_to_roster_id`. */
export function getDraft(draftId: string): Promise<SleeperDraft> {
  return leagueScoped(draftId, `/draft/${draftId}`, sleeperDraftSchema);
}

/**
 * One week's fixtures.
 *
 * Sleeper publishes this per week and only per week, so a season's schedule is
 * this call once per regular-season week. They are independent and small, so
 * the provider fans them out in parallel rather than walking them.
 */
export function getMatchups(leagueId: string, week: number): Promise<SleeperMatchup[]> {
  return leagueScoped(leagueId, `/league/${leagueId}/matchups/${week}`, sleeperMatchupsSchema);
}

/**
 * A season's playoff bracket, winners or losers (#52).
 *
 * Empty until the playoffs are seeded, which is every season still being
 * played; the history reads it for finished seasons.
 */
export function getBracket(
  leagueId: string,
  which: 'winners' | 'losers',
): Promise<SleeperBracketMatch[]> {
  return leagueScoped(leagueId, `/league/${leagueId}/${which}_bracket`, sleeperBracketSchema);
}

/**
 * One week of roster moves.
 *
 * Per week and only per week, exactly like `getMatchups`, so a season is this
 * call seventeen times. Sleeper files the entire offseason under week 1 — 827
 * of the 3,264 transactions measured, and 85 of the 163 trades — so week 1 is
 * not a week at all so much as everything before the season started.
 */
export function getTransactions(
  leagueId: string,
  week: number,
): Promise<SleeperTransaction[]> {
  return leagueScoped(
    leagueId,
    `/league/${leagueId}/transactions/${week}`,
    sleeperTransactionsSchema,
  );
}

/**
 * Every projected stat line for one week, at the positions asked for (#149).
 *
 * Its own host path, outside `/v1`: see `sleeperProjectionSchema` for what is
 * and is not guaranteed about it. Asking only for the positions a league starts
 * matters — all six is two megabytes a week.
 */
export function getProjections(
  season: string,
  week: number,
  positions: readonly string[],
): Promise<SleeperProjection[]> {
  const query = new URLSearchParams({ season_type: 'regular' });
  for (const position of positions) query.append('position[]', position);
  return fetchJson(
    `https://api.sleeper.app/projections/nfl/${season}/${week}?${query.toString()}`,
    sleeperProjectionsSchema,
  );
}

/** Every regular-season NFL game in a season, with where each one stands. */
export function getNflSchedule(season: string): Promise<SleeperGame[]> {
  return fetchJson(
    `https://api.sleeper.app/schedule/nfl/regular/${season}`,
    sleeperScheduleSchema,
  );
}

/** Current NFL season and phase — decides which draft years are still tradeable. */
export function getState(): Promise<SleeperState> {
  return fetchJson(`${BASE}/state/nfl`, sleeperStateSchema);
}

/**
 * Look up a Sleeper account by username, so a user can claim their team by
 * name instead of hunting for it in a dropdown.
 *
 * Sleeper answers 200 with a `null` body for an unknown username rather than
 * 404, so the absent case is translated here into a real error.
 */
export async function getAccountByUsername(username: string): Promise<SleeperAccount> {
  const account = await fetchJson(
    `${BASE}/user/${encodeURIComponent(username.trim())}`,
    sleeperAccountSchema,
  );
  if (!account) {
    throw new ApiError(`No Sleeper user named "${username.trim()}".`);
  }
  return account;
}

/** One user's NFL leagues for one season (#160). */
export function getUserLeagues(userId: string, season: string): Promise<SleeperUserLeague[]> {
  return fetchJson(
    `${BASE}/user/${encodeURIComponent(userId)}/leagues/nfl/${encodeURIComponent(season)}`,
    sleeperUserLeaguesSchema,
  );
}

/**
 * The full player index (~5 MB, ~11k entries).
 *
 * Sleeper's docs explicitly ask callers to pull this no more than once a day,
 * so it is cached for 24h — and slimmed to offensive positions and the seven
 * fields we use before caching, which cuts it by well over an order of
 * magnitude and keeps rehydration fast.
 */
export function getPlayers(): Promise<PlayerIndex> {
  return cached('sleeper:players:v1', TTL.PLAYERS, async () => {
    const raw = await fetchJson(`${BASE}/players/nfl`, sleeperPlayersSchema);

    const index: PlayerIndex = {};
    for (const [id, p] of Object.entries(raw)) {
      // Sleeper also ships every IDP and practice-squad body.
      const position = p.position;
      if (!isPosition(position)) continue;

      const name =
        p.full_name ?? [p.first_name, p.last_name].filter(Boolean).join(' ').trim();
      if (!name) continue;

      index[id] = {
        id,
        name,
        position,
        team: p.team ?? null,
        age: p.age ?? null,
        yearsExp: p.years_exp ?? null,
        injuryStatus: p.injury_status ?? null,
      };
    }

    if (Object.keys(index).length === 0) {
      throw new ApiError('Sleeper returned no usable players.');
    }
    return index;
  });
}
