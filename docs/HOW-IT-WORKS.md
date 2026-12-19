# How it works

How Equalace decides what a player is worth, which lineup to play and which
trades to suggest. For the record of how each decision was reached, see
[`DESIGN.md`](DESIGN.md).

## Values are league-specific

Every asset carries two numbers: the **market** value your league mates will
quote, and what it is actually worth **in your league**.

The difference is replacement level. In a 10-team single-QB league every manager
already starts a top-10 quarterback, and the next one is sitting on waivers — so
losing yours costs far less than the market says. Running backs are the
opposite: the supply of true 15–20 touch backs runs out not far past the number
who have to start, so an elite back keeps most of his value. On a real 10-team
league the best running back keeps 82% of his market value and the best
quarterback 66%.

None of this is hardcoded per position. Starter counts are read from the lineups
the league actually fields, so a superflex league raises quarterbacks back on
its own — twenty of them have to start.

The adjustment is `market² / (market + replacement)`, which is the same thing as
subtracting replacement level *scaled by how far clear of it a player is*. Far
above replacement it is plain subtraction. Near it the charge shrinks with the
surplus it comes out of, so it can never overtake it.

That distinction is the whole model. Subtracting a flat replacement level is a
points-space operation, and a dynasty value is a price — so straight subtraction
put a starting NFL running back 34x behind an elite one who is 4.4x his market
price, and made the league's best roster read 3.9x its worst against a market
gap of 1.8x. A player below replacement is not startable this week, but an aging
starter or an unproven rookie is still a real asset.

Rookie picks are priced by *absolute pick number*, never by round, because the
supply of NFL talent does not care how many teams are in your league. A class
yields roughly 10–15 offensive players who matter in their first two years, so
value falls off a cliff and late picks are lottery tickets — but that cliff comes
out of the source, which already drops 28x between the first pick and the
twentieth. An earlier version imposed a second cliff on top of it and priced a
second-rounder at a sixth of a waiver-wire running back.

Reading the pick number also gets league size right for free: a 10-team 3.01 is
the 21st pick and a 14-team 3.01 is the 29th, so the same label is worth three
times more in the smaller league. Draft slots come from the league's own
published order once it is set, so a pick is priced as the 1.09 it actually is
rather than as a generic first; for seasons nobody has drafted yet they are
projected from roster strength and labelled as projections. Either way a bottom
team's first is worth several times the champion's, and this year's class
disappears once your league has actually drafted.

Trades are still *balanced* on market value, because that is the number the
other manager will check. Whether a trade helps is judged on the league-adjusted
one.

## The trade calculator

The trade calculator reports two numbers per side. **Net value** is what every
other calculator shows. **Starting lineup** is the change in the best lineup
that side can field — and it is the one that matters. Winning a trade on raw
value while your starters get worse is common, and it is the whole point.

## The contention window

Claim your team with your Sleeper username to get personalized analysis: your
contention window, your positional strengths and weaknesses against the league,
and which of your bench players other teams would actually start.

The contention window is a claim about a *roster* — this year's lineup against a
three-year projection — and it knows nothing about results. So once the season
is under way it is corrected by the one number that does: your live playoff
odds. A roster that grades as a contender and sits at 4% in Week 11 is told to
sell, not to press, and it is told the figure that changed the answer. Early in
the season the roster is the better guide and the correction is small; by
November it decides. The label and the chart stay on the roster verdict, because
that is what they are plotting — only the advice moves.

## Trade ideas

**Trade ideas** searches the whole league for offers that leave both teams
better off, and ships the reason the other manager accepts alongside each one.
"Better off" is deliberately not the same measure for both sides: a team with a
closing window is scored almost entirely on what a trade does to its starting
lineup this year, and a team in the danger zone almost entirely on where it
leaves them in three. Requiring both to gain *starting-lineup strength* would
rule out the most common dynasty trade there is — a rebuilder sending a veteran
to a contender for picks — because picks never start.

The same playoff odds shift those weights too, and through the same object, so
the advice on your team page and the offers on the ideas tab cannot disagree
about whether a season is still worth playing for.

## The weekly lineup

**My team** takes the lineup your platform has on file, builds the best legal one
from the same roster, and reports only the slots where the two disagree.

Some of those are facts, and are always reported: an empty slot, a player who is
out this week, or a player whose team is on bye. A player whose game has already
started is left where he is.

The rest are calls. Players are ranked on this week's projections, scored under
your league's own rules, and each call says how likely it is to come off. A
change needs to be right at least 60% of the time before it is suggested. Under
55%, the panel calls it a coin flip. When there are no projections, such as in
the offseason, it ranks on value instead and says so.

It also looks past your own roster. If the best player for a slot is a free
agent, the panel names him, and names a player to drop only when you need the
room.

The app shows how often past calls came true, under the lineup. The measurements
behind these rules are in [the roadmap](ROADMAP.md#the-lineup-pass).
