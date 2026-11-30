/**
 * Data providers for the sports-center plugin.
 *
 * Two public sources:
 * - ESPN's site API for NBA and the major soccer leagues (scoreboard, summary,
 *   standings). Read-only, no API key.
 * - The CBA official data server for CBA schedules, standings and match reports.
 *   Its responses are AES-128-ECB ciphertext with the public front-end key the
 *   official site ships; the key below is the same constant.
 *
 * Everything is normalized to one small shape so the tool and the Web client
 * read the same fields.
 */

import { createDecipheriv } from 'node:crypto'

const TZ = 'Asia/Shanghai'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) sports-center/1.0'
const CBA_KEY = Buffer.from('uVayqL4ONKjFbVzQ')
const CBA_BASE = 'https://data-server.cbaleague.com'
const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports'
const ESPN_STANDINGS = 'https://site.api.espn.com/apis/v2/sports'

export const LEAGUES = [
  { id: 'nba', sport: 'basketball', slug: 'nba', name: 'NBA', zh: 'NBA', provider: 'espn' },
  { id: 'cba', sport: 'basketball', provider: 'cba', name: 'CBA', zh: 'CBA' },
  { id: 'epl', sport: 'soccer', slug: 'eng.1', name: 'Premier League', zh: '英超', provider: 'espn' },
  { id: 'laliga', sport: 'soccer', slug: 'esp.1', name: 'LaLiga', zh: '西甲', provider: 'espn' },
  { id: 'seriea', sport: 'soccer', slug: 'ita.1', name: 'Serie A', zh: '意甲', provider: 'espn' },
  { id: 'bundesliga', sport: 'soccer', slug: 'ger.1', name: 'Bundesliga', zh: '德甲', provider: 'espn' },
  { id: 'ligue1', sport: 'soccer', slug: 'fra.1', name: 'Ligue 1', zh: '法甲', provider: 'espn' },
  { id: 'ucl', sport: 'soccer', slug: 'uefa.champions', name: 'UEFA Champions League', zh: '欧冠', provider: 'espn' },
]

export function leagueById(id) {
  const key = String(id ?? '').toLowerCase()
  return LEAGUES.find(l => l.id === key) ?? LEAGUES[0]
}

export function todayISO(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

function timeText(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('zh-CN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
}

function normalizeDate(value, fallback = todayISO()) {
  const text = String(value ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  return fallback
}

function shiftISO(date, days) {
  const d = new Date(`${date}T12:00:00+08:00`)
  d.setDate(d.getDate() + days)
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

function beijingDate(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

function seasonFor(league) {
  const year = new Date(`${todayISO()}T12:00:00+08:00`).getFullYear()
  return league.sport === 'soccer' ? (new Date().getMonth() >= 6 ? year : year - 1) : year + 1
}

// ---------------------------------------------------------------------------
// HTTP + cache
// ---------------------------------------------------------------------------

const cache = new Map()
const CACHE_LIMIT = 240

async function fetchRaw(url, ttlSeconds) {
  const now = Date.now()
  const hit = cache.get(url)
  if (hit && hit.expires > now) return hit.value
  const response = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json, text/plain, */*' },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  const text = await response.text()
  let value
  try { value = JSON.parse(text) } catch { value = text }
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(url, { expires: now + ttlSeconds * 1000, value })
  return value
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

function num(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function pctFromRecord(text) {
  const m = String(text ?? '').match(/^(\d+)\s*[-–]\s*(\d+)/)
  if (!m) return null
  const w = Number(m[1])
  const l = Number(m[2])
  if (w + l === 0) return null
  return w / (w + l)
}

function log5(a, b) {
  const clamp = (x) => Math.min(0.95, Math.max(0.05, x))
  const pa = clamp(a)
  const pb = clamp(b)
  const denominator = pa + pb - 2 * pa * pb
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-6) return 0.5
  return Math.min(0.92, Math.max(0.08, (pa - pa * pb) / denominator))
}

function modelPrediction(homeStrength, awayStrength, note) {
  const home = Math.round(log5(homeStrength, awayStrength) * 1000) / 1000
  return { home, away: Math.round((1 - home) * 1000) / 1000, source: 'model', note }
}

function statValue(entry, name) {
  const stats = entry?.stats ?? []
  const found = stats.find(s => s.name === name)
  return found ? found.value : undefined
}

// ---------------------------------------------------------------------------
// ESPN
// ---------------------------------------------------------------------------

function espnUrl(league, path, query = '') {
  return `${ESPN_BASE}/${league.sport}/${league.slug}/${path}${query ? `?${query}` : ''}`
}

const ESPN_LABELS = {
  basketball: ['Q1', 'Q2', 'Q3', 'Q4', 'OT'],
  soccer: ['1H', '2H', 'ET', 'PK'],
}

function periodLabel(league, index) {
  const labels = ESPN_LABELS[league.sport] ?? ['P1', 'P2', 'P3', 'P4']
  if (index < labels.length) return labels[index]
  return `${labels[labels.length - 1]}${index - labels.length + 1}`
}

function toEspnGame(competition, league) {
  const competitors = competition.competitors ?? []
  const homeC = competitors.find(c => c.homeAway === 'home') ?? competitors[0] ?? {}
  const awayC = competitors.find(c => c.homeAway === 'away') ?? competitors[1] ?? {}
  const status = competition.status ?? {}
  const state = status.type?.state ?? 'pre'
  const completed = state === 'post'
  const team = (c) => ({
    id: c.team?.id ?? '',
    name: c.team?.displayName ?? c.team?.name ?? 'TBD',
    short: c.team?.shortDisplayName ?? c.team?.abbreviation ?? c.team?.displayName ?? 'TBD',
    logo: c.team?.logo ?? c.team?.logos?.[0]?.href ?? '',
    score: state === 'pre' ? null : num(c.score),
    record: c.records?.[0]?.summary ?? '',
  })
  const home = team(homeC)
  const away = team(awayC)
  const periods = Array.isArray(homeC.linescores)
    ? homeC.linescores.map((line, index) => ({
      label: periodLabel(league, index),
      home: num(line?.value ?? line?.displayValue),
      away: num(awayC.linescores?.[index]?.value ?? awayC.linescores?.[index]?.displayValue),
    })).filter(p => p.home !== null || p.away !== null)
    : []
  const winner = completed ? (home.score > away.score ? 'home' : away.score > home.score ? 'away' : null) : null
  const broadcast = (competition.broadcasts ?? []).flatMap(b => b.names ?? []).join(', ')
  return {
    id: competition.id,
    league: league.id,
    leagueName: league.zh ?? league.name,
    sport: league.sport,
    start: competition.date ?? '',
    timeText: timeText(competition.date),
    state,
    statusText: status.type?.shortDetail ?? status.type?.detail ?? '',
    clockText: status.displayClock ?? '',
    home,
    away,
    winner,
    periods,
    venue: competition.venue?.fullName ?? '',
    broadcast,
    odds: competition.odds?.[0]?.details ?? '',
    prediction: null,
  }
}

async function espnStandingStrength(league, settings) {
  try {
    const groups = await espnStandings(league, settings)
    const strength = new Map()
    for (const group of groups) {
      for (const entry of group.entries) {
        if (league.sport === 'soccer') {
          const played = Number(entry._played ?? 0)
          const points = Number(entry._points ?? 0)
          if (played > 0) strength.set(entry.teamId, Math.min(0.95, Math.max(0.05, points / (played * 3))))
        } else {
          const pct = Number(entry._pct ?? 0)
          strength.set(entry.teamId, Math.min(0.95, Math.max(0.05, pct)))
        }
      }
    }
    return strength
  } catch {
    return new Map()
  }
}

async function espnGames(league, date, settings) {
  // ESPN scoreboards are keyed by the US calendar date. Query the requested
  // Beijing date and the US day before it, then keep only games that actually
  // start on the requested Beijing date, so the date selector groups by
  // Beijing days the way the UI and the tool label them.
  const usDates = [date, shiftISO(date, -1)]
  const payloads = await Promise.all(usDates.map(usDate =>
    fetchRaw(espnUrl(league, 'scoreboard', `dates=${usDate.replace(/-/g, '')}`), settings.liveTtl)))
  const events = payloads.flatMap(payload => payload?.events ?? [])
  const strength = await espnStandingStrength(league, settings)
  const seen = new Set()
  const games = []
  for (const event of events) {
    const competition = event.competitions?.[0] ?? {}
    const game = toEspnGame(competition, league)
    if (!game.start || beijingDate(game.start) !== date) continue
    if (seen.has(game.id)) continue
    seen.add(game.id)
    if (game.state === 'pre') {
      const h = strength.get(String(game.home.id))
      const a = strength.get(String(game.away.id))
      if (h !== undefined && a !== undefined) {
        game.prediction = modelPrediction(h, a, league.sport === 'soccer'
          ? '基于赛季场均积分的胜率模型，仅供参考'
          : '基于赛季胜率的胜率模型，仅供参考')
      } else {
        game.prediction = { home: 0.5, away: 0.5, source: 'none', note: '暂无足够数据' }
      }
    }
    games.push(game)
  }
  games.sort((a, b) => String(a.start).localeCompare(String(b.start)))
  return games
}

async function espnStandings(league, settings) {
  const season = seasonFor(league)
  const payload = await fetchRaw(`${ESPN_STANDINGS}/${league.sport}/${league.slug}/standings?season=${season}`, settings.standingsTtl)
  const groups = []
  for (const child of payload?.children ?? []) {
    const entries = child?.standings?.entries ?? []
    if (entries.length === 0) continue
    const normalized = entries.map((entry, index) => {
      const team = entry.team ?? {}
      if (league.sport === 'soccer') {
        const played = num(statValue(entry, 'gamesPlayed')) ?? 0
        const wins = num(statValue(entry, 'wins')) ?? 0
        const draws = num(statValue(entry, 'ties')) ?? 0
        const losses = num(statValue(entry, 'losses')) ?? 0
        const points = num(statValue(entry, 'points')) ?? 0
        const rank = num(statValue(entry, 'rank')) ?? index + 1
        const goalDiff = num(statValue(entry, 'pointDifferential'))
        return {
          rank,
          teamId: String(team.id ?? ''),
          name: team.displayName ?? team.name ?? 'TBD',
          short: team.shortDisplayName ?? team.abbreviation ?? '',
          logo: team.logos?.[0]?.href ?? '',
          _played: played,
          _points: points,
          cells: [`${played}`, `${wins}`, `${draws}`, `${losses}`, `${points}`],
          extra: goalDiff === null ? '' : `净胜 ${goalDiff > 0 ? '+' : ''}${goalDiff}`,
        }
      }
      const wins = num(statValue(entry, 'wins')) ?? 0
      const losses = num(statValue(entry, 'losses')) ?? 0
      const pct = num(statValue(entry, 'winPercent')) ?? (wins + losses === 0 ? 0 : wins / (wins + losses))
      const gb = num(statValue(entry, 'gamesBehind')) ?? 0
      const seed = num(statValue(entry, 'playoffSeed'))
      const streak = statValue(entry, 'streak')
      return {
        rank: seed ?? index + 1,
        teamId: String(team.id ?? ''),
        name: team.displayName ?? team.name ?? 'TBD',
        short: team.shortDisplayName ?? team.abbreviation ?? '',
        logo: team.logos?.[0]?.href ?? '',
        _pct: pct,
        _seed: seed,
        cells: [`${wins}`, `${losses}`, pct.toFixed(3).replace(/^0/, '')],
        extra: gb > 0 ? `落后 ${gb}` : '',
      }
    })
    normalized.sort((a, b) => {
      if (league.sport === 'soccer') return a.rank - b.rank
      const seedA = a._seed ?? 99
      const seedB = b._seed ?? 99
      return seedA - seedB
    })
    normalized.forEach((entry, index) => {
      if (league.sport !== 'soccer') entry.rank = index + 1
      delete entry._seed
    })
    groups.push({ name: child.name ?? 'Standings', entries: normalized })
  }
  return groups
}

async function espnGameDetail(league, id, settings) {
  const payload = await fetchRaw(espnUrl(league, 'summary', `event=${encodeURIComponent(id)}`), settings.summaryTtl)
  const competition = payload?.header?.competitions?.[0] ?? {}
  const game = toEspnGame(competition, league)
  const predictor = payload?.predictor?.homeTeam?.gameProjection
  if (predictor !== undefined) {
    const home = Math.round(Number(predictor)) / 100
    game.prediction = { home, away: Math.round((1 - home) * 1000) / 1000, source: 'espn', note: 'ESPN Matchup Predictor' }
  }
  const leaders = []
  for (const block of payload?.leaders ?? []) {
    const team = block.team?.displayName ?? ''
    const categories = block.leaders ?? []
    const preferred = categories.filter(c => c.name === 'points' || c.name === 'goals')
    const chosen = preferred.length > 0 ? preferred : categories.slice(0, 1)
    for (const category of chosen) {
      for (const item of (category.leaders ?? []).slice(0, 3)) {
        leaders.push({
          team,
          stat: category.name,
          value: item.displayValue,
          player: item.athlete?.displayName ?? '',
        })
      }
    }
  }
  const teamStats = (payload?.boxscore?.teams ?? []).map(teamBlock => ({
    team: teamBlock.team?.displayName ?? '',
    stats: (teamBlock.statistics ?? []).slice(0, 6).map(s => `${s.name}: ${s.displayValue}`),
  }))
  const players = []
  if (league.sport === 'basketball') {
    const wanted = ['MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK']
    for (const block of payload?.boxscore?.players ?? []) {
      const statistics = block.statistics?.[0]
      if (!statistics) continue
      const labels = statistics.labels ?? []
      const columns = wanted.filter(label => labels.includes(label))
      const rows = (statistics.athletes ?? [])
        .filter(athlete => athlete.didNotPlay !== true)
        .map(athlete => ({
          name: athlete.athlete?.displayName ?? '',
          pos: athlete.athlete?.position?.abbreviation ?? '',
          starter: athlete.starter === true,
          stats: columns.map(label => athlete.stats?.[labels.indexOf(label)] ?? '-'),
        }))
      players.push({ team: block.team?.displayName ?? '', columns, rows })
    }
  } else {
    const soccerColumns = [
      ['totalGoals', '进球'],
      ['goalAssists', '助攻'],
      ['totalShots', '射门'],
      ['shotsOnTarget', '射正'],
      ['yellowCards', '黄牌'],
      ['redCards', '红牌'],
    ]
    for (const side of payload?.rosters ?? []) {
      const rows = (side.roster ?? [])
        .filter(player => player.starter === true || player.subbedIn === true || player.subbedIn === 'true')
        .map(player => {
          const values = new Map((player.stats ?? []).map(stat => [stat.name, stat.displayValue]))
          return {
            name: player.athlete?.displayName ?? '',
            pos: player.position?.abbreviation ?? '',
            starter: player.starter === true,
            stats: soccerColumns.map(([key]) => values.get(key) ?? '0'),
          }
        })
      players.push({ team: side.team?.displayName ?? '', columns: soccerColumns.map(([, label]) => label), rows })
    }
  }
  return { game, leaders, teamStats, players }
}

// ---------------------------------------------------------------------------
// CBA
// ---------------------------------------------------------------------------

function decryptCba(text) {
  let body = String(text ?? '').trim()
  if (body.startsWith('"')) {
    try { body = JSON.parse(body) } catch { /* keep raw */ }
  }
  if (!/^[A-Za-z0-9+/=\s]+$/.test(body) || body.length < 32) return body
  try {
    const decipher = createDecipheriv('aes-128-ecb', CBA_KEY, null)
    let out = decipher.update(Buffer.from(body, 'base64'), undefined, 'utf8')
    out += decipher.final('utf8')
    return out
  } catch {
    return body
  }
}

async function cbaJson(path, settings, ttl) {
  const url = `${CBA_BASE}${path}`
  const now = Date.now()
  const hit = cache.get(url)
  if (hit && hit.expires > now) return hit.value
  const response = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  const value = JSON.parse(decryptCba(await response.text()))
  cache.set(url, { expires: now + ttl * 1000, value })
  return value
}

const CBA_STATE = { 1: 'pre', 2: 'in', 3: 'in', 4: 'post' }

function toCbaGame(row, league) {
  const iso = String(row.scheduleTime ?? '').replace(' ', 'T') + '+08:00'
  const state = CBA_STATE[Number(row.status)] ?? 'pre'
  const homeScore = num(row.homeTeamScore)
  const awayScore = num(row.visitingTeamScore)
  const home = {
    id: String(row.homeTeamId ?? ''),
    name: row.homeTeamName ?? 'TBD',
    short: row.homeTeamName ?? 'TBD',
    logo: row.homeTeamLogo ?? '',
    score: homeScore,
    record: `${row.homeTeamWin ?? '-'}-${row.homeTeamLose ?? '-'}`,
  }
  const away = {
    id: String(row.visitingTeamId ?? ''),
    name: row.visitingTeamName ?? 'TBD',
    short: row.visitingTeamName ?? 'TBD',
    logo: row.visitingTeamLogo ?? '',
    score: awayScore,
    record: `${row.visitingTeamWin ?? '-'}-${row.visitingTeamLose ?? '-'}`,
  }
  const winner = state === 'post' && homeScore !== null && awayScore !== null
    ? (homeScore > awayScore ? 'home' : awayScore > homeScore ? 'away' : null)
    : null
  const clock = state === 'in' && row.quarter ? `第${row.quarter}节 ${row.minutes ?? 0}:${String(row.seconds ?? 0).padStart(2, '0')}` : ''
  return {
    id: String(row.scheduleId ?? ''),
    league: league.id,
    leagueName: league.zh ?? league.name,
    sport: 'basketball',
    start: iso,
    timeText: String(row.scheduleTime ?? '').slice(11, 16),
    state,
    statusText: state === 'post' ? '已结束' : state === 'in' ? `进行中 ${clock}` : '未开始',
    clockText: clock,
    home,
    away,
    winner,
    periods: [],
    venue: '',
    broadcast: '',
    odds: '',
    round: row.roundDesc ?? (row.round ? `第${row.round}轮` : ''),
    prediction: null,
  }
}

function cbaPrediction(game) {
  const hp = pctFromRecord(game.home.record)
  const ap = pctFromRecord(game.away.record)
  if (hp === null || ap === null) return { home: 0.5, away: 0.5, source: 'none', note: '暂无足够数据' }
  return modelPrediction(hp, ap, '基于本赛季胜负记录的胜率模型，仅供参考')
}

async function cbaGames(league, date, settings) {
  const rows = await cbaJson(`/api/schedules/day?day=${encodeURIComponent(date)}&auto=1`, settings, settings.liveTtl)
  const games = (Array.isArray(rows) ? rows : [])
    .filter(row => String(row.scheduleTime ?? '').slice(0, 10) === date)
    .map(row => {
      const game = toCbaGame(row, league)
      if (game.state === 'pre') game.prediction = cbaPrediction(game)
      return game
    })
  return games
}

async function cbaStandings(league, settings) {
  const rows = await cbaJson('/api/HeadTeamSort', settings, settings.standingsTtl)
  const entries = (Array.isArray(rows) ? rows : []).map((row, index) => ({
    rank: index + 1,
    teamId: String(row.teamId ?? ''),
    name: row.teamName ?? 'TBD',
    short: row.teamName ?? '',
    logo: row.teamLogo ?? '',
    cells: [`${row.winNum ?? 0}`, `${row.loserNum ?? 0}`, `${row.winRatePercent ?? ''}`, `${row.integral ?? 0}`],
    extra: '',
  }))
  return [{ name: '常规赛', entries }]
}

async function cbaGameDetail(league, id, settings) {
  const base = await cbaJson(`/api/team-match-datas/getMatchDataReport/baseInfo/${encodeURIComponent(id)}`, settings, settings.summaryTtl)
  const quota = await cbaJson(`/api/team-match-datas/getMatchDataReport/bestDataQuota/${encodeURIComponent(id)}`, settings, settings.summaryTtl)
  const home = num(base.hostScore)
  const away = num(base.guestScore)
  const state = home === null ? 'pre' : 'post'
  const game = {
    id: String(id),
    league: league.id,
    leagueName: league.zh ?? league.name,
    sport: 'basketball',
    start: String(base.scheduleTime ?? '').replace(' ', 'T') + '+08:00',
    timeText: String(base.scheduleTime ?? '').slice(11, 16),
    state,
    statusText: state === 'post' ? '已结束' : '未开始',
    clockText: '',
    home: { id: String(base.hostTeamId ?? ''), name: base.hostTeamName ?? 'TBD', short: base.hostTeamName ?? '', logo: base.hostTeamLogo ?? '', score: home, record: '' },
    away: { id: String(base.guestTeamId ?? ''), name: base.guestTeamName ?? 'TBD', short: base.guestTeamName ?? '', logo: base.guestTeamLogo ?? '', score: away, record: '' },
    winner: state === 'post' && home !== null && away !== null ? (home > away ? 'home' : away > home ? 'away' : null) : null,
    periods: [],
    venue: '',
    broadcast: '',
    odds: '',
    prediction: null,
  }
  const leaders = []
  for (const [side, list] of [['home', quota?.hostTeamBestData], ['away', quota?.guestTeamBestData]]) {
    for (const item of (list ?? []).slice(0, 3)) {
      leaders.push({ team: side === 'home' ? game.home.name : game.away.name, stat: item.ctype ?? '', value: item.cvalue ?? '', player: item.playerName ?? '' })
    }
  }
  return { game, leaders, teamStats: [], players: [] }
}

// ---------------------------------------------------------------------------
// Season leaderboards (NBA and soccer)
// ---------------------------------------------------------------------------

const LEADER_CATEGORIES = {
  basketball: [
    ['pointsPerGame', '得分'],
    ['assistsPerGame', '助攻'],
    ['reboundsPerGame', '篮板'],
    ['blocksPerGame', '盖帽'],
    ['stealsPerGame', '抢断'],
    ['3PointsMadePerGame', '三分'],
  ],
  soccer: [
    ['goalsLeaders', '进球'],
    ['assistsLeaders', '助攻'],
    ['shotsOnTarget', '射正'],
    ['saves', '扑救'],
  ],
}

async function resolveRef(ref, settings) {
  if (!ref) return null
  try {
    return await fetchRaw(ref, 3600)
  } catch {
    return null
  }
}

function leaderValue(item) {
  const numeric = Number(item.value)
  if (Number.isFinite(numeric)) return Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(1)
  return String(item.displayValue ?? item.shortDisplayValue ?? '')
}

export async function leadersFor(leagueId, settings) {
  const league = leagueById(leagueId)
  const base = { league: { id: league.id, name: league.name, zh: league.zh, sport: league.sport } }
  if (league.provider === 'cba') {
    return {
      ...base,
      categories: [],
      note: 'CBA 官方公开数据暂不提供球员赛季榜，可在比赛详情查看单场最佳球员。',
    }
  }
  const season = seasonFor(league)
  const type = league.sport === 'soccer' ? 1 : 2
  const url = `https://sports.core.api.espn.com/v2/sports/${league.sport}/leagues/${league.slug}/seasons/${season}/types/${type}/leaders?limit=10`
  const payload = await fetchRaw(url, 1800)
  const categories = []
  for (const [name, label] of LEADER_CATEGORIES[league.sport] ?? []) {
    const category = (payload?.categories ?? []).find(item => item.name === name)
    if (!category) continue
    const entries = await Promise.all((category.leaders ?? []).slice(0, 6).map(async (item, index) => {
      const athlete = await resolveRef(item.athlete?.$ref, settings)
      const team = await resolveRef(item.team?.$ref, settings)
      return {
        rank: index + 1,
        name: athlete?.displayName ?? athlete?.fullName ?? '—',
        team: team?.displayName ?? '',
        value: leaderValue(item),
      }
    }))
    categories.push({ key: name, label, entries })
  }
  return { ...base, categories, note: '' }
}

// ---------------------------------------------------------------------------
// Facade used by tools and the HTTP API
// ---------------------------------------------------------------------------

export async function gamesFor(leagueId, date, settings) {
  const league = leagueById(leagueId)
  const day = normalizeDate(date)
  const games = league.provider === 'cba'
    ? await cbaGames(league, day, settings)
    : await espnGames(league, day, settings)
  return { league: { id: league.id, name: league.name, zh: league.zh, sport: league.sport }, date: day, games }
}

export async function standingsFor(leagueId, settings) {
  const league = leagueById(leagueId)
  const groups = league.provider === 'cba'
    ? await cbaStandings(league, settings)
    : await espnStandings(league, settings)
  return { league: { id: league.id, name: league.name, zh: league.zh, sport: league.sport }, groups }
}

export async function gameDetailFor(leagueId, id, settings) {
  const league = leagueById(leagueId)
  return league.provider === 'cba'
    ? cbaGameDetail(league, id, settings)
    : espnGameDetail(league, id, settings)
}

export function publicLeagues() {
  return LEAGUES.map(l => ({ id: l.id, name: l.name, zh: l.zh, sport: l.sport }))
}
