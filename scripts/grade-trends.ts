/**
 * Grade the role-trend lists against the market's later prices (#164).
 *
 *     npm run grade:trends
 *
 * The lists were built on a claim about the market: that it reprices a role
 * change slowly, so a player whose role has outgrown his price should see the
 * price catch up, and one whose price has outlived his role should see it fall.
 * #158's value history makes that checkable from 2026-09-29.
 *
 * **The calls are replayed, not recalled.** The app never saved its lists, but
 * everything they are computed from was committed each Tuesday: `snaps.json`
 * and `opportunity.json` by the weekly refresh, and FantasyCalc's price that
 * day by the value history. So each Tuesday's calls are rebuilt from that
 * Tuesday's files with today's `roleTrends`, and nothing later leaks in. A
 * Tuesday with no price that day (2026-10-06) is skipped rather than priced a
 * week stale.
 *
 * **Every priced player, not one league's roster.** The app lists the top eight
 * of each kind among the players rostered in the league in view. The test of
 * the signal is the same calls made for everyone FantasyCalc prices, with no
 * cap, and the top eight league-wide are reported beside it. Prices are the
 * market's, before any league's adjustment, which decides who is called only
 * through the order of the top eight.
 *
 * **Graded against like players.** Prices drift together, and cheap players
 * swing further in percent. So each call's move, in log terms, is measured
 * against the median move of the players not called, at the same position and
 * in the same fifth of its prices on the day. A rising call comes true if it
 * beats them and a falling one if it trails them. Intervals resample players,
 * not calls, since a player is called week after week.
 *
 * **Both directions in time.** The move over the weeks *into* a call says
 * whether the market had already acted by the time the call was made.
 *
 * **Rising quarterbacks report as none**, because `roleTrends` has left them off
 * the rising list since this grade (#164). The figures that put them there, in
 * `docs/DESIGN.md`, came from a run with that one line removed, which is how to
 * check them again.
 *
 * Not in CI: it reads past commits, which a shallow checkout does not have,
 * and Sleeper's player list, for ages. Set `SLEEPER_PLAYERS` to a saved copy
 * of `https://api.sleeper.app/v1/players/nfl` to skip the 14 MB download.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { snapShares } from '../src/engine/snapShare';
import { opportunities } from '../src/engine/opportunity';
import { roleTrends } from '../src/engine/roleTrend';
import { roleShift } from '../src/engine/activityFactor';
import type { RosterSummary, ValuedPlayer } from '../src/engine/rosterValue';
import {
  OPPORTUNITY_COLUMNS,
  SNAP_COLUMNS,
  type OpportunityFile,
  type SnapCountsFile,
} from '../src/data/types';
import type { Player, PlayerValue, Position } from '../src/types';
import type { HistoryQbs, ValueHistoryFile } from '../src/values/valueHistory';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SKILL: Position[] = ['QB', 'RB', 'WR', 'TE'];
/** Weeks after the call; negative is the move into it. */
const HORIZONS = [-4, -2, 2, 4];
/** Fifths of the price at a position, for comparing like with like. */
const BANDS = 5;
/** How many each list shows. */
const SHOWN = 8;
const DAY = 86_400_000;

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/** Each Tuesday refresh's commit, oldest first, by the day it ran. */
function refreshes(): { date: string; sha: string }[] {
  const lines = git('log', '--format=%H %ad %s', '--date=short', '--', 'public/data/snaps.json')
    .trim()
    .split('\n');
  const byDate = new Map<string, string>();
  for (const line of lines.reverse()) {
    const [sha, date, ...subject] = line.split(' ');
    if (!subject.join(' ').startsWith('chore: refresh nflverse data')) continue;
    byDate.set(date, sha);
  }
  return [...byDate].map(([date, sha]) => ({ date, sha }));
}

function fileAt<T extends { columns: readonly string[] }>(
  sha: string,
  path: string,
  columns: readonly string[],
): T {
  const file = JSON.parse(git('show', `${sha}:${path}`)) as T;
  if (file.columns.join() !== columns.join()) {
    throw new Error(`${path} at ${sha} has columns ${file.columns.join()}, not ${columns.join()}`);
  }
  return file;
}

interface SleeperRow {
  full_name?: string;
  team?: string | null;
  age?: number | null;
  birth_date?: string | null;
  years_exp?: number | null;
}

async function sleeperPlayers(): Promise<Record<string, SleeperRow>> {
  const saved = process.env.SLEEPER_PLAYERS;
  if (saved && existsSync(saved)) return JSON.parse(readFileSync(saved, 'utf8'));
  const response = await fetch('https://api.sleeper.app/v1/players/nfl');
  if (!response.ok) throw new Error(`Sleeper players: HTTP ${response.status}`);
  return (await response.json()) as Record<string, SleeperRow>;
}

/** Whole years on `day`, as Sleeper would have reported them then. */
function ageOn(row: SleeperRow, day: string): number | null {
  if (row.birth_date) {
    const [y, m, d] = row.birth_date.split('-').map(Number);
    const [Y, M, D] = day.split('-').map(Number);
    return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
  }
  return row.age ?? null;
}

const time = (day: string) => new Date(`${day}T00:00:00Z`).getTime();

/** One priced player on one Tuesday, called or not. */
interface Observation {
  date: string;
  id: string;
  name: string;
  position: Position;
  band: number;
  /** +1 rising, −1 falling, 0 not called. */
  call: number;
  /** Place in its list that day, 1 first; 0 when not called. */
  rank: number;
  /** `factor − 1` from `roleShift` over three games or more, called or not; else 0. */
  shift: number;
  /** Log price move over each horizon; absent when unpriced at the other end. */
  move: Map<number, number>;
}

/** Each Tuesday's calls, rebuilt from that Tuesday's files and prices. */
function replay(numQbs: HistoryQbs, sleeper: Record<string, SleeperRow>) {
  const history = JSON.parse(
    readFileSync(`${ROOT}public/data/values/history-${numQbs}qb.json`, 'utf8'),
  ) as ValueHistoryFile;
  const { dates, players } = history;
  const observations: Observation[] = [];
  const skipped: string[] = [];

  for (const { date, sha } of refreshes()) {
    const at = dates.indexOf(date);
    if (at < 0) {
      if (date >= dates[0]) skipped.push(date);
      continue;
    }
    const snaps = snapShares(fileAt<SnapCountsFile>(sha, 'public/data/snaps.json', SNAP_COLUMNS));
    const usage = opportunities(
      fileAt<OpportunityFile>(sha, 'public/data/opportunity.json', OPPORTUNITY_COLUMNS),
    );

    const values = new Map<string, PlayerValue>();
    const entries: ValuedPlayer[] = [];
    for (const [id, [position, value]] of Object.entries(players)) {
      const price = value[at];
      const row = sleeper[id];
      if (!SKILL.includes(position as Position) || price === null || price <= 0 || !row) continue;
      const player: Player = {
        id,
        name: row.full_name ?? id,
        position: position as Position,
        team: row.team ?? null,
        age: ageOn(row, date),
        yearsExp: row.years_exp ?? null,
        platformIds: { sleeper: id },
      };
      values.set(id, {
        playerId: id,
        position: position as Position,
        value: price,
        marketValue: price,
        redraftValue: 0,
        winNowValue: 0,
        overallRank: 0,
        positionRank: 0,
        trend30Day: 0,
        tier: null,
        source: 'history',
      });
      entries.push({ player, value: price } as ValuedPlayer);
    }

    // `current: false`: a market price carries no activity factor, so it is the base.
    const trends = roleTrends({
      summaries: [{ rosterId: 0, players: entries } as unknown as RosterSummary],
      values,
      snaps,
      usage,
      current: false,
      limit: Number.POSITIVE_INFINITY,
    });
    const called = new Map<string, { call: number; rank: number }>();
    trends.buyLow.forEach((t, i) => called.set(t.player.id, { call: 1, rank: i + 1 }));
    trends.sellHigh.forEach((t, i) => called.set(t.player.id, { call: -1, rank: i + 1 }));

    const band = new Map<string, number>();
    for (const position of SKILL) {
      const pool = entries
        .filter((e) => e.player.position === position)
        .sort((a, b) => a.value - b.value);
      pool.forEach((e, i) => band.set(e.player.id, Math.floor((i * BANDS) / pool.length)));
    }

    // The point at each horizon: the first within three days on or after it.
    const horizonAt = new Map<number, number>();
    for (const weeks of HORIZONS) {
      const target = time(date) + weeks * 7 * DAY;
      const index = dates.findIndex((d) => time(d) >= target && time(d) - target <= 3 * DAY);
      if (index >= 0) horizonAt.set(weeks, index);
    }

    for (const entry of entries) {
      const id = entry.player.id;
      const shift = roleShift(entry.player, { snaps: snaps.get(id), usage: usage.get(id) });
      const move = new Map<number, number>();
      for (const [weeks, index] of horizonAt) {
        const other = players[id][1][index];
        if (other === null || other <= 0) continue;
        move.set(weeks, weeks > 0 ? Math.log(other / entry.value) : Math.log(entry.value / other));
      }
      const c = called.get(id);
      observations.push({
        date,
        id,
        name: entry.player.name,
        position: entry.player.position,
        band: band.get(id) ?? 0,
        call: c?.call ?? 0,
        rank: c?.rank ?? 0,
        shift: shift.games >= 3 ? shift.factor - 1 : 0,
        move,
      });
    }
  }

  return { observations, skipped };
}

/** Each move less the median uncalled move at its position and price fifth, that day. */
function excessMoves(observations: Observation[], weeks: number): Map<Observation, number> {
  const groups = new Map<string, Observation[]>();
  for (const o of observations) {
    if (!o.move.has(weeks)) continue;
    const key = `${o.date}|${o.position}|${o.band}`;
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const excess = new Map<Observation, number>();
  for (const group of groups.values()) {
    const base = median(group.filter((o) => o.call === 0).map((o) => o.move.get(weeks)!));
    if (!Number.isFinite(base)) continue;
    for (const o of group) excess.set(o, o.move.get(weeks)! - base);
  }
  return excess;
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function median(xs: number[]) {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** A 95% interval for a mean, resampling players with all of their calls. */
function interval(rows: { id: string; x: number }[], seed = 164): [number, number] {
  const byPlayer = new Map<string, number[]>();
  for (const { id, x } of rows) byPlayer.set(id, [...(byPlayer.get(id) ?? []), x]);
  const groups = [...byPlayer.values()];
  const random = mulberry32(seed);
  const draws: number[] = [];
  for (let b = 0; b < 2000; b++) {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[Math.floor(random() * groups.length)];
      for (const x of g) sum += x;
      n += g.length;
    }
    draws.push(sum / n);
  }
  draws.sort((a, b) => a - b);
  return [draws[Math.floor(0.025 * draws.length)], draws[Math.floor(0.975 * draws.length)]];
}

function spearman(xs: number[], ys: number[]) {
  const rank = (v: number[]) => {
    const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
    const r = new Array<number>(v.length);
    for (let i = 0; i < order.length; ) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      for (let k = i; k <= j; k++) r[order[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return r;
  };
  const a = rank(xs);
  const b = rank(ys);
  const ma = mean(a);
  const mb = mean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return num / Math.sqrt(da * db);
}

interface Tally {
  calls: number;
  players: number;
  /** Mean and median excess log move, and the mean's interval. */
  mean: number;
  low: number;
  high: number;
  median: number;
  /** Share that went the way the list points, and its interval. */
  agreed: number;
  agreedLow: number;
  agreedHigh: number;
}

function tally(rows: Observation[], excess: Map<Observation, number>, sign: number): Tally | null {
  if (rows.length === 0) return null;
  const xs = rows.map((o) => ({ id: o.id, x: excess.get(o)! }));
  const hits = rows.map((o) => ({ id: o.id, x: sign * excess.get(o)! > 0 ? 1 : 0 }));
  const [low, high] = interval(xs);
  const [agreedLow, agreedHigh] = interval(hits);
  return {
    calls: rows.length,
    players: new Set(rows.map((o) => o.id)).size,
    mean: mean(xs.map((r) => r.x)),
    low,
    high,
    median: median(xs.map((r) => r.x)),
    agreed: mean(hits.map((r) => r.x)),
    agreedLow,
    agreedHigh,
  };
}

/** A log move as the price move it stands for: −0.35 reads "−29.5%". */
const pct = (log: number) => {
  const x = Math.exp(log) - 1;
  return `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1)}%`;
};
const share = (x: number) => `${Math.round(x * 100)}%`;

function line(label: string, t: Tally | null) {
  if (!t) return console.log(`    ${label.padEnd(22)} none`);
  console.log(
    `    ${label.padEnd(22)} ${String(t.calls).padStart(4)} calls ${String(t.players).padStart(4)} players  ` +
      `${pct(t.mean).padStart(7)} (${pct(t.low)} to ${pct(t.high)})  median ${pct(t.median).padStart(7)}  ` +
      `${share(t.agreed).padStart(4)} (${share(t.agreedLow)}–${share(t.agreedHigh)})`,
  );
}

const span = (rows: Observation[]) => {
  const days = [...new Set(rows.map((o) => o.date))].sort();
  return { days: days.length, from: days[0], through: days[days.length - 1] };
};

function report(numQbs: HistoryQbs, observations: Observation[], skipped: string[]) {
  console.log(`\n${numQbs === 2 ? 'Superflex' : '1QB'}, 10 teams, PPR`);
  if (skipped.length) console.log(`  Skipped, no price that day: ${skipped.join(', ')}`);
  for (const date of [...new Set(observations.map((o) => o.date))]) {
    const day = observations.filter((o) => o.date === date);
    const rising = day.filter((o) => o.call > 0).length;
    const falling = day.filter((o) => o.call < 0).length;
    console.log(`  ${date}: ${day.length} priced, ${rising} rising, ${falling} falling`);
  }

  for (const weeks of HORIZONS) {
    const excess = excessMoves(observations, weeks);
    const graded = observations.filter((o) => excess.has(o));
    const { days, from, through } = span(graded.filter((o) => o.call !== 0));
    const when = weeks > 0 ? `${weeks} weeks after the call` : `${-weeks} weeks into the call`;
    console.log(`\n  ${when}: ${days} call days, ${from} to ${through}`);
    console.log(
      "    price against like players  calls  players  geometric mean (95% interval)  median  went the list's way",
    );
    const rising = (o: Observation) => o.call > 0;
    const falling = (o: Observation) => o.call < 0;
    line('rising', tally(graded.filter(rising), excess, 1));
    line(`rising, top ${SHOWN} a day`, tally(graded.filter((o) => rising(o) && o.rank <= SHOWN), excess, 1));
    line('falling', tally(graded.filter(falling), excess, -1));
    line(`falling, top ${SHOWN} a day`, tally(graded.filter((o) => falling(o) && o.rank <= SHOWN), excess, -1));
    for (const position of SKILL) {
      line(`rising ${position}`, tally(graded.filter((o) => rising(o) && o.position === position), excess, 1));
      line(`falling ${position}`, tally(graded.filter((o) => falling(o) && o.position === position), excess, -1));
    }
    const moved = graded.filter((o) => o.shift !== 0);
    console.log(
      `    size of role move against excess move, ${moved.length} moves called or not: Spearman ${spearman(
        moved.map((o) => o.shift),
        moved.map((o) => excess.get(o)!),
      ).toFixed(2)}`,
    );
    if (weeks > 0) {
      const gradedDays = new Set(graded.map((o) => o.date));
      const gone = observations.filter(
        (o) => o.call !== 0 && gradedDays.has(o.date) && !o.move.has(weeks),
      );
      if (gone.length) console.log(`    called, then unlisted ${weeks} weeks on, so not graded: ${gone.length}`);
    }
  }
}

/** The figures `engine/roleTrendRecord` states, from the 1QB replay. */
function record(observations: Observation[]) {
  const before = excessMoves(observations, -4);
  const after = excessMoves(observations, 4);
  const side = (sign: number) => {
    const inBefore = observations.filter((o) => o.call === sign && before.has(o));
    const inAfter = observations.filter((o) => o.call === sign && after.has(o));
    const b = tally(inBefore, before, sign)!;
    const a = tally(inAfter, after, sign)!;
    return {
      calls: a.calls,
      before: Number((Math.exp(b.median) - 1).toFixed(3)),
      after: Number((Math.exp(a.median) - 1).toFixed(3)),
      cameTrue: Number(a.agreed.toFixed(3)),
    };
  };
  const graded = observations.filter((o) => o.call !== 0 && after.has(o));
  const { days, from, through } = span(graded);
  const players = new Set(graded.map((o) => o.id)).size;
  return { days, from, through, players, rising: side(1), falling: side(-1) };
}

const sleeper = await sleeperPlayers();
let oneQb: Observation[] = [];
for (const numQbs of [1, 2] as HistoryQbs[]) {
  const { observations, skipped } = replay(numQbs, sleeper);
  if (numQbs === 1) oneQb = observations;
  report(numQbs, observations, skipped);
}
console.log('\nFor src/engine/roleTrendRecord.ts (1QB, four weeks each way, medians):');
console.log(JSON.stringify(record(oneQb), null, 2));
