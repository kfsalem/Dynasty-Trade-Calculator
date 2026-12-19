# Equalace

A fantasy football web app that works out what each player is worth **in your
league**, then helps you make trades and set your lineup.

**[Open the app](https://kfsalem.github.io/Dynasty-Trade-Calculator/)** and
choose **Try it with a sample league**. There is nothing to sign up for.

![The My team page for a sample league. It shows how the team ranks now and in three years, its playoff odds, and its chance of winning this week.](docs/my-team.png)

## What it does

Most trade calculators give a player one price, whatever league you play in. But
a quarterback is worth far more in a league where every team starts two of them.
Equalace reads your league's rosters, lineup slots and scoring rules, and prices
every player and draft pick for that league.

- **My team** shows how your team compares with the rest of the league, now and
  in three years, and your chance of winning this week's matchup.
- **Weekly lineup** points out injured players, players with the week off, and
  bench players who would likely score more.
- **Trade calculator** shows what a trade does to each team's starting lineup,
  not only whether the two sides add up.
- **Trade ideas** finds trades that help both teams, and explains why the other
  manager might say yes.
- **Free agents** ranks the players nobody owns, and shows what pickups at each
  position have cost in your league.
- **League** covers champions, records, rivalries, and how past trades turned out.

It works with [Sleeper](https://sleeper.com/) leagues, and is built for dynasty
leagues, where managers keep their players from year to year.

## How it's built

React 19, TypeScript, Tailwind CSS 4 and Vite 7.

- **No backend.** The browser reads public data directly, so the whole app is a
  static site on GitHub Pages, with no accounts and no API keys.
- **A scheduled data job.** One source can't be read from a browser, and one of
  its files is 53 MB. GitHub Actions downloads it every week of the season,
  checks it, and reduces it to a few hundred KB.
- **Simulations off the main thread.** Playoff odds run in a web worker, so the
  page stays responsive while you edit a trade.
- **Predictions that get graded.** The app keeps the calls it makes and shows how
  often they came true.
- **Tests on every pull request.** More than 1,400 tests run along with linting,
  type checks and a color contrast check.
- **Works offline.** You can install it like an app, and it opens the last league
  you loaded without a connection.

## Where the data comes from

| Source | What it provides |
|---|---|
| [Sleeper](https://docs.sleeper.com/) | Leagues, rosters, scoring settings, matchups and transactions |
| [FantasyCalc](https://fantasycalc.com/) | Market values for players |
| [DynastyProcess](https://github.com/dynastyprocess/data) | Values for draft picks, and matching player IDs between sources |
| [nflverse](https://github.com/nflverse/nflverse-data) | Playing time, usage, depth charts and bye weeks |

## Run it locally

You need Node 20.19 or later in version 20, or 22.12 and up. `.nvmrc` picks
version 22, which is what CI uses.

```bash
npm install
npm run dev        # start the dev server
npm test           # run the tests
npm run lint
npm run typecheck
npm run build      # type check, then build for production
npm run ingest     # refresh the nflverse data in public/data
```

Use `npm run typecheck` rather than `tsc --noEmit`, which passes here without
checking anything.

## Read more

- [How it works](docs/HOW-IT-WORKS.md): how values, lineup calls and trade ideas are worked out
- [Design](docs/DESIGN.md): the architecture and the reasoning behind each decision
- [Data pipeline](docs/DATA.md): how the nflverse data is fetched and checked
- [Design system](docs/DESIGN-SYSTEM.md): color, type and accessibility rules
- [Roadmap](docs/ROADMAP.md): what has shipped and what is next
