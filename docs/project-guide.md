# Fantasy Football Lab: project guide

A plain-language guide to what the app does, how its numbers are made, how it has changed, what's still open, and how to test a change on real data. It's written for a person picking up the project, the owner or a collaborator, and it reflects the app at **v1.15.0** (December 2026).

For deeper detail, see [architecture.md](architecture.md) (the original October spec, partly outdated), [model-contract.md](model-contract.md) (exact rules), [trade-search-architecture.md](trade-search-architecture.md) and [verification.md](verification.md).

---

## 1. What the app is

Fantasy Football Lab is a personal web app for one ESPN fantasy league: 9 teams, full PPR, one QB, two RB, two WR, one TE, one FLEX, one K, one D/ST and a bench. It helps one manager decide:

- **who to start this week;**
- **which trades and waiver moves improve the team;**
- **which players are breaking out or fading.**

It is **not** connected to ESPN. It never changes your ESPN team, sends trades or makes waiver claims. It reads a spreadsheet you export, adds public NFL data, and shows its analysis.

**Where it runs:**
- The app is a static website on **GitHub Pages**. All calculations happen in your browser.
- Your league data is stored on your device and, if you sign in, synced to your own account in **Supabase**. It shares a Supabase project with another app (Trainwise), in separate tables.
- The original Excel file is **never uploaded or kept**. Only the extracted data is.

---

## 2. A week in the life

1. **Export.** In Excel, open the V5.2 workbook, choose **Refresh All**, let it finish, recalculate and save. The workbook pulls your league from ESPN: rosters, lineup slots, player stats by week, ESPN projections, injury status, scoring settings and the NFL schedule.
2. **Import.** In the app, choose **Import workbook** and pick the file.
   - The app reads only the sheets it needs, checks them (for example, every roster player must exist and ownership must agree), shows a summary, and replaces your current data.
   - The import is the only way league data changes. Import again after any trade or waiver move.
3. **Automatic, no import needed:**
   - **Betting lines** (game totals and spreads) are fetched by the browser and refreshed hourly while the app is open.
   - **NFL injury reports, weekly rosters, usage and depth charts** are fetched every night by GitHub and published with the site. The app loads them when it opens.
4. **Decide.** This week shows your lineup advice; Roster lets you arrange starters; the Trade room searches trades; Scouting finds pickups.

---

## 3. The screens

| Screen | What it's for |
|---|---|
| **This week** | Opens on your team. Each player's MPPG (this week's forecast) and how it was built, a suggested lineup move (for example, "Start X": your starter is out), a waiver idea, and what changed since your last import. |
| **Roster** | Your lineup as a formation: nine slot cards with two backups each. Move players, pin a choice, save lineups, and try hypothetical rosters ("simulations") without touching the real one. Injury tags (Out, Doubt, Q, IR) appear on cards and backup rows. |
| **Scouting** | Every player: search, sort and filter. Includes the Gem screener (breakout labels) and weekly kicker and D/ST streamers. Clicking any player opens the player card. |
| **League** | All nine teams: position grades, power rankings with team floor and ceiling, and rosters side by side. |
| **Trade room** | One complete trade search: every trade shape across all teams, with every list as a filter. Also a manual analyzer, a two-trade chain planner, saved trades and a trade journal. |
| **Lab** | Model settings and your team choice; evidence sources (optional CSV data); **Audits** (model checks, label evidence, betting lines and the nflverse data panel); data and account (sync); keyboard shortcuts; Feel (theme, animation, sound). |

The **player card** is shared everywhere: stats by week, ESPN and model numbers, labels with a "Why" panel showing which checks passed, and a photo.

---

## 4. The numbers, in plain language

| Number | Meaning |
|---|---|
| **Actual PPG** | Points per game actually scored this season, counting only games played. |
| **Recent PPG** | Points per game over the last three games played. |
| **ESPN projected PPG** | ESPN's season projection, per game. |
| **ESPN weekly projection** | ESPN's projection for this week's game only. |
| **Expected PPG (EPPG)** | The app's long-run forecast: what a player should average for the rest of the season. Used for trades, grades and value. |
| **Value PPG** | EPPG minus a small penalty for inconsistent scorers. |
| **VORP and surplus index** | How much a player beats the best freely available replacement at his position over the remaining games; the index scales that from 0 to 100. A value measure, not a trade price. |
| **MPPG** | This week's forecast for one game. Used only to pick weekly starters. |
| **Position grades** | How a team's starters at each position compare with the league median. |
| **Gem / Pre-gem / Watch** | Breakout labels: strong recent scoring backed by real workload (Gem), an earlier stage of it (Pre-gem), or rising workload alone (Watch). |
| **Weekly gain** (trades) | How many more points per week your lineup is expected to score after a trade, averaged over every remaining week. |

**Colour code in the app:**
- **green** is recorded fact;
- **blue** is an ESPN projection;
- **pink** is the app's model;
- **purple** is something you can edit.

**Blank versus zero:** a blank means "unknown or unavailable", while 0 is a real score. The app never fills a blank with 0.

---

## 5. How the forecasts are calculated

### 5.1 Expected PPG (the long-run number)

1. **Observed scoring** mixes the season average with the last three games:
   `observed = (1 − recent weight) × actual PPG + recent weight × recent PPG`
2. **Trust in that observed scoring** grows with games played:
   `weight = games ÷ (games + prior games)`
3. **EPPG** blends observed scoring with ESPN's season projection:
   `EPPG = weight × observed + (1 − weight) × ESPN projected PPG`
   - With no usable projection, EPPG is the observed scoring, but only after 4 games.
   - With incomplete history, EPPG is blank.
4. **Value PPG** = EPPG − min(cap × EPPG, coefficient × the player's scoring spread × weight), applied only after a minimum number of games.

**Where the settings come from:** recent weight, prior games, the consistency settings and others come from the workbook and can be changed in Lab. EPPG comes from the original Excel model and has been reproduced in the app and checked against Excel.

### 5.2 MPPG (this week's number)

MPPG starts from EPPG and adjusts for this week:

1. **Base:** mix EPPG with ESPN's weekly projection. ESPN's share depends on position:

   | QB | RB | WR | TE | K | D/ST |
   |---|---|---|---|---|---|
   | 75% | 45% | 55% | 0% | 100% | 60% |

2. **Hot-streak fade:** if the last three games average more than 2 points above the season average, subtract 55% of the excess. Hot streaks mostly cool off.
3. **Betting lines:** the game total and spread give each team's expected points. A player whose team is expected to score more than the week's average gets a boost; less, a cut.
   - The boost or cut is **half** the difference, limited to **±50%**.
   - D/ST uses the **opponent's** expected points, reversed: a weak opposing offence helps a defence.
   - Kickers get no adjustment.
   - With no lines, there's no adjustment, and the app says so.
4. **ESPN projects 0** → MPPG is 0.
5. **Availability** (v1.15.0):
   - a player **Out** or **Doubtful** on the official NFL injury report, or on an NFL **reserve list** (IR and similar), has no MPPG;
   - **Questionable and did not practise** all week → MPPG × 0.25;
   - other Questionable players are only tagged;
   - ESPN's own Out or IR status from the workbook still applies.
6. **The range:** today, floor and ceiling are MPPG ± a spread built from the player's and his position's week-to-week swings. A better, lopsided range is proposed (§7).

**The starter-swap advice** compares two players' MPPG and spreads and gives a "chance he outscores" percentage.

### 5.3 Labels, grades and trades

**Labels:**
- **Gem** needs two overlapping three-game windows with high scoring (RB/WR 16+, TE 11+ PPG) and high workload (carries and targets).
- **Pre-gem** needs one such window and rising scoring.
- **Watch** is rising workload alone.
- Labels never change forecasts or trade values.
- Their historical hit rates (2023–2025) are shown in Lab → Audits. Gem first alerts became fantasy starters about 62% of the time, against a 15% base rate.

**Grades:** each team's modelled starters at each position against the league median.

**Trades** are judged on separate, never-merged measures:
- **value exchanged** (surplus index);
- **lineup impact** (weekly gain for both teams);
- **legality** (roster limits and required drops);
- **uncertainty** (injuries, small samples).

The trade search runs in background workers, tries every shape within the limits you set, and can be cancelled.

---

## 6. How the model has changed, and why

| Version | Change | Why |
|---|---|---|
| 1.0.0 | "Gameday Plus" redesign: new navigation, one player card, Trade room, Lab | A single coherent interface replaced the original screens. |
| 1.1.0 | **MPPG** added as the weekly starter metric | EPPG is a season average; weekly decisions need this week's game. |
| 1.4–1.7 | Formation roster, lineup saving, player photos, remembered screens | Easier weekly management. |
| 1.8–1.11 | Trade search rebuilt into one complete search where every list is a filter | Earlier searches missed trade shapes. |
| 1.12.0 | **MPPG "Design T"**: mixes in ESPN's weekly projection, fades hot streaks, uses a threshold matchup | Tested on weeks 8–10, it lowered the average miss. |
| 1.12.3 | Kickers' matchup removed; the total adjustment limited to ±50% | Kicker matchups added noise; one reviewer found adjustments could exceed the intended limit. |
| 1.13.0 | **Matchups from betting lines** replace "points allowed by the defence" | Over weeks 8–11, the average miss fell in 3 of 4 weeks and lineup points rose by about 104 across the league. An nflverse "expected fantasy points" input was also tested; it earned a weight of 0 and was dropped. |
| 1.14.0 | **Nightly nflverse data pipeline** and a data panel in Lab → Audits | Injury reports, rosters and usage can't be fetched by a browser; GitHub fetches them nightly instead. |
| 1.15.0 | **Availability in MPPG** (§5.2, step 5) | Over weeks 8–13, the average miss went from 5.78 to 5.49 and lineup points rose by 66.5 across the league; no week got worse. Every starter it would have benched scored 0. |

**Test-speed rules** (added after repeated CI failures): any test with a time limit must finish within 50% of that limit locally. Pure speed checks are tagged `@speed` and never block a deploy.

---

## 7. Open work and roadmap

**Why the forecasts feel unreliable (finding, December 2026):**
- EPPG is right **on average**: players forecast at about 16 averaged about 15.3. But single games are very noisy.
- Only about **29%** of games land within 3 points of EPPG. Even knowing each player's true average in hindsight gets only about 36%.
- **55–58%** of games land below the average, because a few big games pull the average up.
- A team that's 10 points better on paper wins only about 6 weeks in 10.

The plan is therefore to make the numbers **honest about uncertainty**, rather than chase a forecast that can't exist.

**Approved order:**
1. **Availability** (injury reports and reserve lists): **done**, v1.15.0.
2. **Honest ranges** (proposed, awaiting approval; the proposal is kept with the owner's uncommitted planning documents):
   - replace "MPPG ± spread" with lopsided ranges learned from the season's games by position and forecast level;
   - show a typical score, a "half of weeks" range and an "8 in 10 weeks" range;
   - make the starter-swap chance honest by widening it 1.2×.

   In testing, the ranges held 82% and 50% of scores, against 80% and 50% targets. "Boom-or-bust" and "shrinking role" tags were tested and **didn't** predict anything, so they're not proposed.
3. **Matchups and win chance** (next): the owner will add the league's **weekly head-to-head matchups** to the Excel export. The app then combines both lineups' ranges into a **win chance**, and suggests the starters that raise it.
4. **A better forecast centre:** test a usage-based forecast (snap share, targets, carries and team expected points). It's adopted only if it beats today on weeks it wasn't tuned on. Known lead: players whose snap share grew by 10+ points scored about 7% above MPPG.

**Other open items:**
- **nflverse slices 4–5:** use each player's real team by week (fixes defence numbers and mid-season trades), and breakout signals from usage.
- **MPPG report card** (proposal written, not approved): track forecasts against results week by week inside the app.
- **Cosmetic:** on narrow phones, the Q tag on a Roster backup row squeezes the player's name.

---

## 8. Data sources

| Source | What it gives | How it arrives | Notes |
|---|---|---|---|
| **V5.2 Excel workbook** | Your league: teams, rosters, lineup slots, weekly stats and points, ESPN projections, ESPN injury status, scoring settings, NFL schedule | You import it | The only source of league data. Never committed or published. |
| **nflverse betting lines** (`games.csv`) | Game totals and spreads by week | Browser fetch, hourly while open | Credit: nflverse (CC-BY 4.0). |
| **nflverse nightly files** | `players` (ID map), `injuries`, `rosters`, `usage` (targets, carries, snaps), `depth` | GitHub Actions at 09:00 UTC runs `scripts/nflverse/fetch.py` and publishes them under `nflverse/` on the site | Public NFL data; not stored in Git. If a download fails, the previous night's copy is reused. Player IDs: DynastyProcess. |

**Not used:** FTN data (its licence is share-alike), FantasyPros rankings, and any direct ESPN connection.

---

## 9. Testing a model change on real weeks

Every forecast change is tested on the owner's real weekly workbooks before it's proposed.

**The method:**
1. **Forecast:** load the week W workbook and calculate the forecast for every rostered player, exactly as the app would that week.
2. **Result:** load the week W+1 workbook and read each player's actual week W points. A player who didn't play scored 0.
3. **Score:**
   - **average miss** (how far forecasts are from results);
   - **lineup points** (what the best lineup by the forecast actually scored, summed over all teams);
   - **for ranges and chances:** how often scores land inside the stated range, and whether "70% chance" wins about 70% of the time.
4. **Guard against fooling yourself:**
   - tune on some weeks and check on a week left out;
   - never use information from after the forecast;
   - report every week, not just the total.

**Where things live:**
- **Weekly workbooks** stay **outside the repository**, for example in Downloads.
- **`.private/`** (ignored by Git) holds the one-off test scripts and their outputs. Examples:
  - the slice 3 availability test (`slice3-extract.mts`, `slice3-rules.py`);
  - the ranges test (`ranges-extract.mts`, `ranges-test.py`).

  They load workbooks with the app's own import and model code, so results match the app.
- **`npm run nflverse:fetch`** builds the nflverse files locally into `public/nflverse/` (ignored by Git). It needs Python and `pip install -r scripts/nflverse/requirements.txt`.

**Rule:** results from real league data are reported in conversation or private notes, never committed. Committed tests use synthetic data.

---

## 10. Working on the code

**Layout:**
- **`src/domain/`:** every calculation (EPPG in `valuation.ts`, MPPG in `mppg.ts`, availability, betting lines, lineups, trades, labels).
  - `src/domain/view/` turns results into what each screen shows.
  - Screens never calculate on their own.
- **`src/features/`:** the screens (React).
- **`src/workers/`:** background calculations: the model, the trade search and trade chains.
- **`src/import/`:** reading the workbook.
- **`src/storage/`, `src/sync/`:** on-device storage (IndexedDB) and Supabase sync. The synced settings are limited to 64 KB.
- **`scripts/`:** release checks, the publication scan and the nflverse fetch.
- **`tests/`:** unit tests (Vitest) and browser tests (`tests/browser`, Playwright).

**Commands:**
- `npm run dev`: run locally.
- `npm run check`: types, lint, unit tests and the publication scan.
- `npm run verify:release`: everything, including a production build and all browser tests. Run it before every push.

**Release:**
- A push to `main` runs **Verify and deploy** on GitHub, which runs the same checks, then publishes. It also runs nightly, for the nflverse data.
- **Versions** follow major.moderate.minor, for example 1.15.0, a moderate change.

**How work is done:**
1. **Proposal** (`docs/*-proposal.md`), tested on real weeks and approved by the owner.
2. **Implementation handoff** (`docs/*-implementation-plan.md`) for a coding agent, with exact rules and a "never improvise; stop and ask" instruction.
3. **The agent builds, tests, commits and pushes.** Proposals and handoffs stay uncommitted.

**Must stay true:**
- no workbooks, league data or credentials in Git or on the site;
- Supabase changes stay separate from Trainwise;
- blank is never zero;
- value, lineup impact, legality and uncertainty stay separate.
