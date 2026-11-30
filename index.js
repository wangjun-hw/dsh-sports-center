/**
 * dsh-sports-center — schedules, live scores, results, standings and heuristic win
 * predictions for the NBA, CBA and the major soccer leagues.
 *
 * Host half: registers the `sports_center` tool and one read-only JSON HTTP
 * route the bundled Web client reads. All network access happens here, behind a
 * short-lived cache; the Client never calls a third-party API directly.
 */

import Schema from '@deepseek-ai/schemastery'
import { gamesFor, gameDetailFor, leadersFor, leagueById, publicLeagues, standingsFor, todayISO } from './lib/sports.js'

export const name = 'dsh-sports-center'

/** The tool registry is required; the Web route is optional. */
export const inject = ['tools']

export const Config = Schema.object({
  defaultLeague: Schema.string().default('nba').description('League the Web panel opens with: nba, cba, epl, laliga, seriea, bundesliga, ligue1 or ucl.'),
  liveTtl: Schema.natural().min(5).max(300).default(20).description('Seconds a scoreboard response is cached; live games refresh at this interval.'),
  standingsTtl: Schema.natural().min(60).max(7200).default(600).description('Seconds a standings table is cached.'),
  summaryTtl: Schema.natural().min(10).max(600).default(60).description('Seconds one game summary is cached.'),
  maxGames: Schema.natural().min(1).max(60).default(20).description('Maximum games one tool call lists.'),
})

const TEXT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { text: { type: 'string' } },
  required: ['text'],
}

const renderText = (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }]

const LEAGUE_HELP = 'nba, cba, epl (Premier League), laliga, seriea, bundesliga, ligue1 or ucl.'
const LEAGUE_ENUM = ['nba', 'cba', 'epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl']

const STATE_TEXT = { pre: '未开始', in: '进行中', post: '已结束' }

function scoreText(game) {
  if (game.home.score === null || game.away.score === null) return ''
  const fmt = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(0))
  return `${fmt(game.away.score)} - ${fmt(game.home.score)}`
}

function predictionLine(game) {
  if (!game.prediction) return ''
  const { home, away, source, note } = game.prediction
  if (source === 'none') return ''
  const label = source === 'espn' ? 'ESPN 预测' : '模型预测'
  return `${label} 主胜 ${(home * 100).toFixed(0)}% / 客胜 ${(away * 100).toFixed(0)}%${note ? `（${note}）` : ''}`
}

function formatGameLine(game) {
  const status = game.state === 'post'
    ? '已结束'
    : game.state === 'in'
      ? (game.statusText || '进行中')
      : game.timeText || '未开始'
  const parts = [`- ${status} · ${game.away.name}${scoreText(game) ? ` ${scoreText(game)}` : ''} ${game.home.name}`]
  if (game.leagueName) parts.push(`[${game.leagueName}]`)
  if (game.venue) parts.push(game.venue)
  if (game.broadcast) parts.push(`直播: ${game.broadcast}`)
  const prediction = predictionLine(game)
  if (prediction) parts.push(prediction)
  return parts.join(' · ')
}

function formatGames(result, limit) {
  const { league, date, games } = result
  const name = league.zh ?? league.name
  const lines = [`${name} ${date}（北京时间）共 ${games.length} 场`]
  if (games.length === 0) lines.push('该日没有比赛。')
  for (const game of games.slice(0, limit)) lines.push(formatGameLine(game))
  if (games.length > limit) lines.push(`… 其余 ${games.length - limit} 场未列出。`)
  return lines.join('\n')
}

function formatStandings(result) {
  const { league, groups } = result
  const lines = [`${league.zh ?? league.name} 排名`]
  for (const group of groups) {
    lines.push(`\n${group.name}`)
    for (const entry of group.entries.slice(0, 30)) {
      lines.push(`${String(entry.rank).padStart(2, ' ')}. ${entry.name} · ${entry.cells.join(' / ')}${entry.extra ? ` · ${entry.extra}` : ''}`)
    }
  }
  return lines.join('\n')
}

function formatLeaders(result) {
  const name = result.league.zh ?? result.league.name
  if (result.note) return `${name} 球员榜\n${result.note}`
  if ((result.categories ?? []).length === 0) return `${name} 暂无球员榜数据。`
  const lines = [`${name} 球员榜（赛季数据，前 6）`]
  for (const category of result.categories) {
    lines.push(`\n${category.label}: ` + category.entries.map(entry =>
      `${entry.rank}. ${entry.name} ${entry.value}${entry.team ? `（${entry.team}）` : ''}`).join(' · '))
  }
  return lines.join('\n')
}

function formatDetail(detail) {
  const { game, leaders, teamStats } = detail
  const lines = [`[${game.leagueName}] ${game.away.name} @ ${game.home.name}`]
  lines.push(`${STATE_TEXT[game.state] ?? game.state}${game.timeText ? ` · ${game.timeText}` : ''}${scoreText(game) ? ` · ${scoreText(game)}` : ''}${game.venue ? ` · ${game.venue}` : ''}`)
  if (game.periods.length > 0) {
    lines.push('分节比分: ' + game.periods.map(p => `${p.label} ${p.away ?? 0}-${p.home ?? 0}`).join(' | '))
  }
  const prediction = predictionLine(game)
  if (prediction) lines.push(prediction)
  if (leaders.length > 0) {
    lines.push('关键球员: ' + leaders.map(l => `${l.player}${l.team ? `(${l.team})` : ''} ${l.value}`).join(' · '))
  }
  for (const block of detail.players ?? []) {
    if (block.rows.length === 0) continue
    lines.push(`${block.team} 球员数据（${block.columns.join('/')}）:`)
    for (const row of block.rows.slice(0, 8)) {
      lines.push(`- ${row.name}${row.pos ? ` [${row.pos}]` : ''}: ${row.stats.join(' / ')}`)
    }
  }
  if (teamStats.length > 0) {
    for (const block of teamStats) lines.push(`${block.team}: ${block.stats.join(' · ')}`)
  }
  return lines.join('\n')
}

function buildTool(settings) {
  return {
    name: 'sports_center',
    description:
      'Read basketball (NBA, CBA) and soccer (Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, Champions League) schedules, Beijing start times, live scores, results, period scores, standings, season player leaderboards (points, assists, rebounds, blocks, steals, goals) and win predictions. '
      + 'Dates are Beijing dates (YYYY-MM-DD) and games are grouped by Beijing day. Pre-game win probabilities come from ESPN when available, otherwise from a simple season-strength model and are labeled as such.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['leagues', 'games', 'game', 'standings', 'leaders'],
          description: 'leagues lists supported competitions; games lists one league and date; game reads one match detail; standings returns the table; leaders returns the season player leaderboards.',
        },
        league: {
          type: 'string',
          enum: LEAGUE_ENUM,
          description: `Competition id. ${LEAGUE_HELP} Defaults to the plugin setting.`,
        },
        date: {
          type: 'string',
          description: 'Beijing calendar date YYYY-MM-DD for action=games. Defaults to today.',
        },
        gameId: {
          type: 'string',
          description: 'Match id returned by action=games, required for action=game.',
        },
      },
      required: ['action'],
    },
    output: { schema: TEXT_SCHEMA, render: renderText },
    presentCall(args) {
      const league = leagueById(args.league ?? settings.defaultLeague)
      const title = args.action === 'standings'
        ? `Read ${league.zh ?? league.name} standings`
        : args.action === 'leaders'
          ? `Read ${league.zh ?? league.name} player leaders`
          : args.action === 'game'
            ? `Read ${league.zh ?? league.name} match ${args.gameId ?? ''}`.trim()
            : args.action === 'leagues'
              ? 'List supported competitions'
              : `Read ${league.zh ?? league.name} games for ${args.date ?? 'today'}`
      return { card: 'generic', title, kind: 'fetch' }
    },
    async execute(args, exec) {
      try {
        const league = leagueById(args.league ?? settings.defaultLeague)
        const action = args.action ?? 'games'
        if (action === 'leagues') {
          return { text: publicLeagues().map(l => `${l.id}: ${l.zh} (${l.name})`).join('\n') }
        }
        if (action === 'standings') {
          return { text: formatStandings(await standingsFor(league.id, settings)) }
        }
        if (action === 'leaders') {
          return { text: formatLeaders(await leadersFor(league.id, settings)) }
        }
        if (action === 'game') {
          if (!args.gameId) return { text: 'action=game 需要 gameId（先运行 action=games 获取）。' }
          return { text: formatDetail(await gameDetailFor(league.id, args.gameId, settings)) }
        }
        const result = await gamesFor(league.id, args.date ?? todayISO(), settings)
        return { text: formatGames(result, settings.maxGames) }
      } catch (error) {
        return { text: `读取赛事数据失败：${error?.message ?? error}` }
      }
    },
  }
}

function jsonResponse(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function sameOrigin(request) {
  const origin = request.headers.origin
  if (!origin) return true
  try {
    return new URL(origin).host === request.headers.host
  } catch {
    return false
  }
}

function routeHandler(settings) {
  return async (request, response) => {
    if (request.method !== 'GET') return jsonResponse(response, 405, { error: 'method not allowed' })
    if (!sameOrigin(request)) return jsonResponse(response, 403, { error: 'cross-origin read rejected' })
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname.replace(/^\/dsh-sports-center\/api\/?/, '')
    try {
      if (path === 'leagues') return jsonResponse(response, 200, { leagues: publicLeagues() })
      if (path === 'config') {
        return jsonResponse(response, 200, {
          defaultLeague: settings.defaultLeague,
          leagues: publicLeagues(),
        })
      }
      if (path === 'games') {
        const league = leagueById(url.searchParams.get('league') ?? settings.defaultLeague)
        const date = url.searchParams.get('date') ?? todayISO()
        return jsonResponse(response, 200, { ...(await gamesFor(league.id, date, settings)), updatedAt: new Date().toISOString() })
      }
      if (path === 'game') {
        const league = leagueById(url.searchParams.get('league') ?? settings.defaultLeague)
        const id = url.searchParams.get('id')
        if (!id) return jsonResponse(response, 400, { error: 'missing id' })
        return jsonResponse(response, 200, await gameDetailFor(league.id, id, settings))
      }
      if (path === 'standings') {
        const league = leagueById(url.searchParams.get('league') ?? settings.defaultLeague)
        return jsonResponse(response, 200, { ...(await standingsFor(league.id, settings)), updatedAt: new Date().toISOString() })
      }
      if (path === 'leaders') {
        const league = leagueById(url.searchParams.get('league') ?? settings.defaultLeague)
        return jsonResponse(response, 200, { ...(await leadersFor(league.id, settings)), updatedAt: new Date().toISOString() })
      }
      return jsonResponse(response, 404, { error: 'not found' })
    } catch (error) {
      return jsonResponse(response, 502, { error: String(error?.message ?? error) })
    }
  }
}

/**
 * Register the tool and, when the profile serves a browser, the read-only route.
 * @param {object} ctx plugin context.
 * @param {object} config validated Config values.
 */
export function apply(ctx, config = {}) {
  const settings = {
    defaultLeague: 'nba',
    liveTtl: 20,
    standingsTtl: 600,
    summaryTtl: 60,
    maxGames: 20,
    ...(config ?? {}),
  }
  ctx.tools.register(buildTool(settings))
  ctx.inject(['webServer'], (scoped) => {
    scoped.effect(() => scoped.webServer.register({
      kind: 'prefix',
      path: '/dsh-sports-center/api',
      handler: routeHandler(settings),
    }))
  })
}
