# DSH sports center (dsh-sports-center)

Schedules, Beijing start times, live scores, results, period scores, standings and
pre-game win predictions for:

- **Basketball**: NBA, CBA
- **Soccer**: Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, UEFA Champions League

It ships both halves of the experience:

| Surface | What it does |
|---|---|
| `sports_center` tool | Lets the agent answer "今晚有什么比赛 / 勇士最近战绩 / 英超积分榜 / 这场谁赢面大 / 谁得分最高" without opening the panel |
| Right sidebar guide entry | The panel has no composer entry: open it from the right sidebar's `+` (guide) card 「赛事中心」, or reuse the tab once opened |
| Right sidebar tab (`dsh-sports-center`) | League tabs, date navigation, colored game cards, per-game player box scores, key players, team stats, predictions, standings and season player leaderboards |

The panel is a right-sidebar tab type, so it docks beside the conversation and can
be split, floated or made fullscreen with the sidebar's own controls. Open it from
the right sidebar's `+` guide card 「赛事中心」; the layout is remembered per
session. All copy is Chinese; each league has its own accent color (NBA red, CBA
orange, Premier League purple, LaLiga amber, Serie A blue, Bundesliga crimson,
Ligue 1 navy, Champions League deep blue).

## Data sources

- **ESPN public site API** (`site.api.espn.com`) for NBA scoreboards, match
  summaries, and standings of NBA and the six soccer competitions. No key.
- **CBA official data server** (`data-server.cbaleague.com`) for CBA schedules,
  standings and match reports. Its responses are AES-128-ECB ciphertext; the
  plugin decrypts them on the Host with the public front-end key the official
  site itself ships.

All network access happens in the Host plugin behind a short cache (scoreboards
20 s, summaries 60 s, standings 10 min by default). The Web client only calls the
same-origin route `/dsh-sports-center/api/*`, which is GET-only, same-origin and
returns no personal data.

## Predictions

- Pre-game win probabilities use **ESPN Matchup Predictor** when the summary
  exposes it.
- Otherwise they come from a deliberately simple **season-strength model**
  (log5 over win percentage for basketball, points-per-game for soccer, CBA win
  records). The panel and the tool label which one produced the number.
- Predictions are estimates, not betting advice, and finished games carry none.

## Configuration

`cordis.patch.yml` inserts the row; change these under the plugin's config:

| Field | Default | Meaning |
|---|---|---|
| `defaultLeague` | `nba` | League the panel opens with |
| `liveTtl` | `20` | Seconds a scoreboard is cached |
| `standingsTtl` | `600` | Seconds a standings table is cached |
| `summaryTtl` | `60` | Seconds one match summary is cached |
| `maxGames` | `20` | Maximum games one tool call lists |

## Agent examples

```text
用 sports_center 查一下今天 NBA 和 CBA 的赛程和比分。
英超现在的积分榜前六，顺便说说阿森纳下一场几点。
勇士和湖人这场，主客胜率各是多少？
```

## Player data

- **NBA / soccer season leaderboards**: the panel's 球员榜 view shows points,
  assists, rebounds, blocks, steals and threes for basketball, and goals,
  assists, shots on target and saves for soccer (ESPN season leaders, top 6 per
  category). The `sports_center` tool exposes the same data with
  `action: "leaders"`.
- **NBA**: the match detail lists every dressed player per team with
  MIN / PTS / REB / AST / STL / BLK from the ESPN box score, plus team stats.
- **Soccer**: players who appeared, with goals, assists, shots, shots on target,
  yellow and red cards.
- **CBA**: the official public feed exposes no per-player box score or season
  leaderboard, so the CBA detail shows the final score and top performers, and
  the 球员榜 view explains the limitation.

## Beijing time

Every time in the panel and the tool is Beijing time. ESPN scoreboards are keyed
by the US calendar date, so the Host queries the requested Beijing date and the
US day before it, then keeps only games that actually start on the requested
Beijing day; the date selector therefore groups and labels by Beijing days.

## Limits

- Public, unofficial APIs with no SLA: a source change or rate limit surfaces as
  a readable error, not a crash.
- CBA exposes no per-quarter or per-player box score endpoint in the public data
  the plugin uses; CBA detail shows the final score and top performers instead.
- The panel is a Web-surface feature. In an Electron window whose page is loaded
  over `file://`, the relative data fetch is not available; the tool still works.
- No push notifications; live data refreshes every 30 s while the panel is open.
