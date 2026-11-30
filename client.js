/**
 * dsh-sports-center — Web client half.
 *
 * The panel lives in the right sidebar as a tab type ("dsh-sports-center"),
 * opened from the right sidebar guide. Content: league tabs, date navigation,
 * colored game cards, match detail with period scores and full player box
 * scores, and standings.
 *
 * Data comes from the plugin's host route /dsh-sports-center/api/*; the browser
 * never calls a third-party API directly, which also keeps the CBA decryption
 * on the Host. All copy is Chinese.
 */

window.__ModuleLoader__.load({
  id: 'dsh-sports-center',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback } = React

    const API = '/dsh-sports-center/api'
    // Keep the tab kind stable across the package rename so tabs already saved in
    // a session layout still resolve to this body.
    const KIND = 'sports-center'
    const TYPE_ID = 'dsh-sports-center/panel'
    const LEAGUE_ORDER = ['nba', 'cba', 'epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl']

    const LEAGUE_STYLE = {
      nba: { name: 'NBA', from: '#c8102e', to: '#5f0816' },
      cba: { name: 'CBA', from: '#e4572e', to: '#7a2412' },
      epl: { name: '英超', from: '#3d195b', to: '#160a24' },
      laliga: { name: '西甲', from: '#ee8707', to: '#7a3b00' },
      seriea: { name: '意甲', from: '#0a4595', to: '#041d42' },
      bundesliga: { name: '德甲', from: '#d20515', to: '#5c0209' },
      ligue1: { name: '法甲', from: '#12305e', to: '#050e1e' },
      ucl: { name: '欧冠', from: '#143a8c', to: '#061436' },
    }

    const TEXT = {
      title: '赛事中心',
      subtitle: '北京时间',
      games: '赛程',
      standings: '排名',
      leadersRank: '球员榜',
      today: '今天',
      refresh: '刷新',
      loading: '加载中…',
      noGames: '该日没有比赛',
      failed: '读取失败',
      home: '主',
      away: '客',
      prediction: '赛前预测',
      modelNote: '模型估算，仅供参考',
      espnNote: 'ESPN 预测',
      detail: '球员与过程',
      hideDetail: '收起',
      periods: '分节比分',
      players: '球员数据',
      leaders: '关键球员',
      venue: '场馆',
      broadcast: '直播',
      live: '进行中',
      ended: '已结束',
      scheduled: '未开始',
      team: '球队',
      played: '场',
      wins: '胜',
      draws: '平',
      losses: '负',
      points: '积分',
      winRate: '胜率',
      rank: '排名',
      updated: '数据更新',
      more: '全部 ›',
      open: '打开赛事中心',
      empty: '暂无数据',
      player: '球员',
      teamStats: '球队数据',
    }

    function GuideIcon(props) {
      return h('svg', { width: 20, height: 20, viewBox: '0 0 36 36', 'aria-hidden': true, ...props },
        h('circle', { cx: 13, cy: 21, r: 8.6, fill: '#d4794a' }),
        h('g', { stroke: '#6d3a1f', strokeWidth: 1.2, fill: 'none', strokeLinecap: 'round' },
          h('path', { d: 'M13 13v16' }),
          h('path', { d: 'M5 21h16' })),
        h('circle', { cx: 24, cy: 13, r: 6.4, fill: '#f0f3f6', stroke: '#465562', strokeWidth: 1.2 }))
    }

    function styleFor(id) {
      return LEAGUE_STYLE[id] ?? { name: id, from: '#4b5563', to: '#1f2937' }
    }

    function todayISO(offset = 0) {
      const d = new Date(Date.now() + offset * 86400000)
      const pad = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    }

    function shiftDate(date, days) {
      const d = new Date(`${date}T12:00:00`)
      d.setDate(d.getDate() + days)
      const pad = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    }

    async function fetchJson(path, signal) {
      const response = await fetch(`${API}${path}`, { signal, headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    function stateText(game) {
      if (game.state === 'in') return TEXTS.live
      if (game.state === 'post') return TEXTS.ended
      return TEXTS.scheduled
    }

    const TEXTS = TEXT

    function statusClass(game) {
      return game.state === 'in' ? 'in' : game.state === 'post' ? 'post' : 'pre'
    }

    function Logo({ src }) {
      if (!src) return h('span', { className: 'sc-logo-fallback' })
      return h('img', {
        className: 'sc-logo', src, alt: '', referrerPolicy: 'no-referrer', loading: 'lazy',
        onError: (event) => { event.currentTarget.style.visibility = 'hidden' },
      })
    }

    function Prediction({ prediction, home, away }) {
      if (!prediction || prediction.source === 'none') return null
      const homePct = Math.round((prediction.home ?? 0.5) * 100)
      const awayPct = 100 - homePct
      return h('div', { className: 'sc-pred' },
        h('div', { className: 'sc-pred-head' },
          h('span', null, TEXT.prediction),
          h('span', { className: 'sc-pred-note' }, prediction.source === 'espn' ? TEXT.espnNote : TEXT.modelNote)),
        h('div', { className: 'sc-pred-bar' },
          h('div', { className: 'sc-pred-home', style: { width: `${homePct}%` } }),
          h('div', { className: 'sc-pred-away', style: { width: `${awayPct}%` } })),
        h('div', { className: 'sc-pred-text' },
          h('span', null, `${home.short || home.name} ${homePct}%`),
          h('span', null, `${away.short || away.name} ${awayPct}%`)))
    }

    function PlayerTable({ block }) {
      if (!block || block.rows.length === 0) return null
      return h('div', { className: 'sc-player-block' },
        h('div', { className: 'sc-player-team' }, block.team),
        h('div', { className: 'sc-table-scroll' },
          h('table', { className: 'sc-table sc-player-table' },
            h('thead', null, h('tr', null,
              h('th', null, TEXT.player),
              block.columns.map((column, index) => h('th', { key: index, className: 'num' }, column)))),
            h('tbody', null, block.rows.map((row, index) => h('tr', { key: index, className: row.starter ? 'is-starter' : '' },
              h('td', null, h('span', { className: 'sc-player-name' }, row.name), row.pos ? h('span', { className: 'sc-player-pos' }, row.pos) : null),
              row.stats.map((value, i) => h('td', { key: i, className: `num${block.columns[i] === 'PTS' || block.columns[i] === '进球' ? ' is-points' : ''}` }, value))))))))
    }

    function StandingsView({ groups, league, error, loading }) {
      if (loading && !groups) return h('div', { className: 'sc-empty' }, TEXT.loading)
      if (error) return h('div', { className: 'sc-error' }, `${TEXT.failed}：${error}`)
      if (!groups || groups.length === 0) return h('div', { className: 'sc-empty' }, TEXT.empty)
      const style = styleFor(league.id)
      return h('div', null, groups.map((group, groupIndex) => h('div', { key: groupIndex, className: 'sc-group' },
        h('div', { className: 'sc-group-title', style: { borderLeftColor: style.from } }, group.name),
        h('div', { className: 'sc-table-scroll' },
          h('table', { className: 'sc-table sc-standing-table' },
            h('thead', null, h('tr', null,
              h('th', null, TEXT.rank),
              h('th', null, TEXT.team),
              league.sport === 'soccer'
                ? [TEXT.played, TEXT.wins, TEXT.draws, TEXT.losses, TEXT.points].map((label, i) => h('th', { key: i, className: 'num' }, label))
                : [TEXT.wins, TEXT.losses, TEXT.winRate].map((label, i) => h('th', { key: i, className: 'num' }, label)),
              h('th', { className: 'num' }, ''))),
            h('tbody', null, group.entries.map((entry) => h('tr', { key: entry.teamId },
              h('td', null, h('span', { className: `sc-rank${entry.rank <= 3 ? ' is-top' : ''}` }, entry.rank)),
              h('td', null, h('span', { className: 'sc-team-cell' }, h(Logo, { src: entry.logo }), entry.name)),
              entry.cells.map((cell, i) => h('td', { key: i, className: 'num' }, cell)),
              h('td', { className: 'num sc-extra' }, entry.extra ?? '')))))))))
    }

    function GameDetail({ detail, loading, error }) {
      if (loading) return h('div', { className: 'sc-detail sc-muted' }, TEXT.loading)
      if (error) return h('div', { className: 'sc-detail sc-error' }, `${TEXT.failed}：${error}`)
      if (!detail) return null
      const game = detail.game
      const periods = game.periods ?? []
      const style = styleFor(game.league)
      return h('div', { className: 'sc-detail' },
        h(Prediction, { prediction: game.prediction, home: game.home, away: game.away }),
        periods.length > 0
          ? h('div', { className: 'sc-section' },
            h('div', { className: 'sc-section-title', style: { color: style.from } }, TEXT.periods),
            h('div', { className: 'sc-table-scroll' },
              h('table', { className: 'sc-table sc-period-table' },
                h('thead', null, h('tr', null, h('th', null, TEXT.team), periods.map((period, i) => h('th', { key: i, className: 'num' }, period.label)))),
                h('tbody', null,
                  h('tr', null, h('td', null, game.away.short || game.away.name), periods.map((period, i) => h('td', { key: i, className: 'num' }, period.away ?? '-'))),
                  h('tr', null, h('td', null, game.home.short || game.home.name), periods.map((period, i) => h('td', { key: i, className: 'num' }, period.home ?? '-')))))))
          : null,
        (detail.players?.length ?? 0) > 0
          ? h('div', { className: 'sc-section' },
            h('div', { className: 'sc-section-title', style: { color: style.from } }, TEXT.players),
            detail.players.map((block, index) => h(PlayerTable, { key: index, block })))
          : null,
        (detail.leaders?.length ?? 0) > 0 && (detail.players?.length ?? 0) === 0
          ? h('div', { className: 'sc-section' },
            h('div', { className: 'sc-section-title', style: { color: style.from } }, TEXT.leaders),
            detail.leaders.map((leader, index) => h('div', { key: index, className: 'sc-leader' },
              h('span', null, leader.player),
              h('span', { className: 'sc-muted' }, leader.team),
              h('strong', null, leader.value))))
          : null,
        (detail.teamStats?.length ?? 0) > 0
          ? h('div', { className: 'sc-section' },
            h('div', { className: 'sc-section-title', style: { color: style.from } }, TEXT.teamStats),
            detail.teamStats.map((block, index) => h('div', { key: index, className: 'sc-teams-stats' },
              h('span', { className: 'sc-teams-stats-team' }, block.team),
              h('span', { className: 'sc-muted' }, block.stats.join(' · ')))))
          : null)
    }

    function LeadersView({ data, league, error, loading }) {
      if (loading && !data) return h('div', { className: 'sc-empty' }, TEXT.loading)
      if (error) return h('div', { className: 'sc-error' }, `${TEXT.failed}：${error}`)
      const categories = data?.categories ?? []
      if (categories.length === 0) return h('div', { className: 'sc-empty' }, data?.note ?? '暂无球员榜数据')
      const style = styleFor(league.id)
      return h('div', { className: 'sc-leaders' },
        categories.map(category => h('div', { key: category.key, className: 'sc-leader-cat' },
          h('div', { className: 'sc-leader-cat-title', style: { borderLeftColor: style.from, color: style.from } }, category.label),
          category.entries.map(entry => h('div', { key: entry.rank, className: 'sc-leader-row' },
            h('span', { className: `sc-rank${entry.rank <= 3 ? ' is-top' : ''}` }, entry.rank),
            h('span', { className: 'sc-leader-name' }, entry.name),
            h('span', { className: 'sc-muted sc-leader-team' }, entry.team),
            h('strong', { className: 'sc-leader-value' }, entry.value))))))
    }

    function GameCard({ game, league, detail, onToggle }) {
      const style = styleFor(game.league)
      const expanded = detail?.open === true
      const scoreless = game.home.score === null || game.away.score === null
      const winnerHome = game.winner === 'home'
      const winnerAway = game.winner === 'away'
      return h('div', { className: `sc-card sc-card-${statusClass(game)}` },
        h('div', { className: 'sc-card-accent', style: { background: `linear-gradient(180deg, ${style.from}, ${style.to})` } }),
        h('div', { className: 'sc-card-body' },
          h('div', { className: 'sc-card-head' },
            h('span', { className: `sc-status sc-status-${statusClass(game)}` }, game.state === 'in' ? h('span', { className: 'sc-pulse' }) : null, stateText(game), game.state === 'in' && game.clockText ? ` ${game.clockText}` : ''),
            game.round ? h('span', { className: 'sc-muted' }, game.round) : null,
            h('span', { className: 'sc-flex' }),
            h('span', { className: 'sc-time' }, game.timeText)),
          h('div', { className: `sc-team-row${winnerAway ? ' is-winner' : ''}` },
            h(Logo, { src: game.away.logo }),
            h('span', { className: 'sc-team-name' }, game.away.name),
            h('span', { className: 'sc-team-record' }, game.away.record),
            h('span', { className: 'sc-team-score' }, scoreless ? '' : game.away.score)),
          h('div', { className: `sc-team-row${winnerHome ? ' is-winner' : ''}` },
            h(Logo, { src: game.home.logo }),
            h('span', { className: 'sc-team-name' }, game.home.name),
            h('span', { className: 'sc-team-record' }, game.home.record),
            h('span', { className: 'sc-team-score' }, scoreless ? '' : game.home.score)),
          game.state === 'pre' ? h(Prediction, { prediction: game.prediction, home: game.home, away: game.away }) : null,
          h('div', { className: 'sc-foot' },
            game.venue ? h('span', null, `📍 ${game.venue}`) : null,
            game.broadcast ? h('span', null, `📺 ${game.broadcast}`) : null,
            h('button', { className: 'sc-detail-btn', onClick: () => onToggle(game) }, expanded ? TEXT.hideDetail : TEXT.detail)),
          expanded ? h(GameDetail, { detail: detail.data, loading: detail.loading, error: detail.error }) : null))
    }

    function Panel() {
      const [config, setConfig] = useState(null)
      const [leagueId, setLeagueId] = useState('nba')
      const [date, setDate] = useState(todayISO())
      const [view, setView] = useState('games')
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [details, setDetails] = useState({})
      const [tick, setTick] = useState(0)

      useEffect(() => {
        fetchJson('/config').then((value) => {
          setConfig(value)
          if (value.defaultLeague) setLeagueId(value.defaultLeague)
        }).catch(() => {})
      }, [])

      useEffect(() => {
        const controller = new AbortController()
        setLoading(true)
        setError('')
        const path = view === 'standings'
          ? `/standings?league=${encodeURIComponent(leagueId)}`
          : view === 'leaders'
            ? `/leaders?league=${encodeURIComponent(leagueId)}`
            : `/games?league=${encodeURIComponent(leagueId)}&date=${encodeURIComponent(date)}`
        fetchJson(path, controller.signal)
          .then((value) => { setData(value) })
          .catch((err) => { if (err?.name !== 'AbortError') { setError(String(err?.message ?? err)); setData(null) } })
          .finally(() => { if (!controller.signal.aborted) setLoading(false) })
        return () => controller.abort()
      }, [leagueId, date, view, tick])

      useEffect(() => {
        const timer = setInterval(() => {
          if (view !== 'games') return
          fetchJson(`/games?league=${encodeURIComponent(leagueId)}&date=${encodeURIComponent(date)}`)
            .then((value) => setData(value))
            .catch(() => {})
        }, 30000)
        return () => clearInterval(timer)
      }, [leagueId, date, view])

      const toggleDetail = useCallback((game) => {
        setDetails((current) => {
          const entry = current[game.id]
          if (entry?.open) return { ...current, [game.id]: { ...entry, open: false } }
          if (entry?.data) return { ...current, [game.id]: { ...entry, open: true } }
          fetchJson(`/game?league=${encodeURIComponent(leagueId)}&id=${encodeURIComponent(game.id)}`)
            .then((value) => setDetails(state2 => ({ ...state2, [game.id]: { open: true, loading: false, data: value } })))
            .catch((err) => setDetails(state2 => ({ ...state2, [game.id]: { open: true, loading: false, error: String(err?.message ?? err) } })))
          return { ...current, [game.id]: { open: true, loading: true } }
        })
      }, [leagueId])

      const leagues = (config?.leagues ?? LEAGUE_ORDER.map(id => ({ id, sport: id === 'nba' || id === 'cba' ? 'basketball' : 'soccer' })))
      const league = leagues.find(item => item.id === leagueId) ?? { id: leagueId, sport: 'basketball' }
      const style = styleFor(leagueId)
      const games = data?.games ?? []
      const groups = data?.groups ?? []
      const updated = data?.updatedAt

      return h('div', { className: 'sc-panel' },
        h(StyleSheet),
        h('div', { className: 'sc-hero', style: { background: `linear-gradient(135deg, ${style.from}, ${style.to})` } },
          h('div', { className: 'sc-hero-title' }, TEXT.title, h('span', { className: 'sc-hero-sub' }, style.name)),
          h('div', { className: 'sc-hero-meta' },
            h('span', null, updated ? `${TEXT.updated} ${new Date(updated).toLocaleTimeString('zh-CN', { hour12: false })}` : TEXT.subtitle),
            h('button', { className: 'sc-hero-btn', onClick: () => setTick(value => value + 1), title: TEXT.refresh }, '↻'))),
        h('div', { className: 'sc-toolbar' },
          h('div', { className: 'sc-league-chips' }, leagues.map(item => {
            const itemStyle = styleFor(item.id)
            const active = item.id === leagueId
            return h('button', {
              key: item.id,
              className: `sc-chip${active ? ' is-active' : ''}`,
              style: active ? { background: `linear-gradient(135deg, ${itemStyle.from}, ${itemStyle.to})`, borderColor: 'transparent', color: '#fff' } : { borderColor: `${itemStyle.from}55`, color: itemStyle.from },
              onClick: () => { setLeagueId(item.id); setView('games'); setDetails({}); setData(null) },
            }, itemStyle.name)
          })),
          h('div', { className: 'sc-controls' },
            h('button', { className: 'sc-ctrl', onClick: () => setDate(shiftDate(date, -1)) }, '‹'),
            h('span', { className: 'sc-date' }, date === todayISO() ? TEXT.today : date),
            h('button', { className: 'sc-ctrl', onClick: () => setDate(shiftDate(date, 1)) }, '›'),
            h('button', { className: 'sc-ctrl sc-today', onClick: () => setDate(todayISO()) }, TEXT.today),
            h('div', { className: 'sc-view-toggle' },
              h('button', { className: `sc-view-btn${view === 'games' ? ' is-active' : ''}`, onClick: () => setView('games') }, TEXT.games),
              h('button', { className: `sc-view-btn${view === 'standings' ? ' is-active' : ''}`, onClick: () => setView('standings') }, TEXT.standings),
              h('button', { className: `sc-view-btn${view === 'leaders' ? ' is-active' : ''}`, onClick: () => setView('leaders') }, TEXT.leadersRank)))),
        h('div', { className: 'sc-content' },
          loading && !data ? h('div', { className: 'sc-empty' }, TEXT.loading) : null,
          !loading && error ? h('div', { className: 'sc-error' }, `${TEXT.failed}：${error}`) : null,
          view === 'games'
            ? (games.length === 0 && data
              ? h('div', { className: 'sc-empty' }, TEXT.noGames)
              : games.map(game => h(GameCard, {
                key: `${game.league}-${game.id}`,
                game,
                league,
                detail: details[game.id],
                onToggle: toggleDetail,
              })))
            : view === 'standings'
              ? h(StandingsView, { groups: data?.groups, league, error, loading })
              : h(LeadersView, { data, league, error, loading })))
    }

    function StyleSheet() {
      return h('style', null, `
        .sc-panel { height: 100%; display: flex; flex-direction: column; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 12.5px; line-height: 1.45; }
        .sc-hero { padding: 12px 14px; color: #fff; display: flex; align-items: flex-start; gap: 8px; }
        .sc-hero-title { font-size: 16px; font-weight: 700; display: flex; align-items: baseline; gap: 8px; }
        .sc-hero-sub { font-size: 12px; font-weight: 500; opacity: .82; }
        .sc-hero-meta { margin-left: auto; display: flex; align-items: center; gap: 8px; font-size: 11px; opacity: .9; }
        .sc-hero-btn { border: 1px solid rgba(255,255,255,.45); background: rgba(255,255,255,.14); color: #fff; border-radius: 8px; width: 26px; height: 24px; cursor: pointer; font-size: 14px; line-height: 1; }
        .sc-hero-btn:hover { background: rgba(255,255,255,.26); }
        .sc-toolbar { padding: 8px 12px 0; display: flex; flex-direction: column; gap: 8px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
        .sc-league-chips { display: flex; flex-wrap: wrap; gap: 6px; }
        .sc-chip { border: 1px solid; border-radius: 999px; padding: 3px 10px; font-size: 12px; cursor: pointer; background: transparent; font-weight: 600; }
        .sc-chip:hover { filter: brightness(1.08); }
        .sc-controls { display: flex; align-items: center; gap: 6px; padding-bottom: 8px; flex-wrap: wrap; }
        .sc-ctrl { border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border-radius: 7px; padding: 2px 9px; cursor: pointer; font-size: 12px; }
        .sc-ctrl:hover { border-color: var(--dsw-alias-brand-primary); }
        .sc-date { min-width: 72px; text-align: center; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 12px; }
        .sc-today { margin-left: 2px; }
        .sc-view-toggle { margin-left: auto; display: flex; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; overflow: hidden; }
        .sc-view-btn { border: 0; background: transparent; color: var(--dsw-alias-label-secondary); padding: 3px 10px; cursor: pointer; font-size: 12px; }
        .sc-view-btn.is-active { background: var(--dsw-alias-brand-primary); color: #fff; }
        .sc-content { flex: 1; overflow-y: auto; padding: 10px 12px 18px; }
        .sc-card { position: relative; display: flex; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; margin-bottom: 10px; overflow: hidden; }
        .sc-card.is-live, .sc-card-in { border-color: rgba(18, 161, 80, .55); }
        .sc-card-accent { width: 4px; flex: none; }
        .sc-card-body { flex: 1; padding: 9px 11px 10px; min-width: 0; }
        .sc-card-head { display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--dsw-alias-label-secondary); margin-bottom: 6px; }
        .sc-status { font-weight: 700; font-size: 11px; padding: 1px 7px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); }
        .sc-status-in { color: #0f9d58; background: rgba(15, 157, 88, .14); }
        .sc-status-post { color: var(--dsw-alias-label-secondary); }
        .sc-status-pre { color: #2563eb; background: rgba(37, 99, 235, .12); }
        .sc-pulse { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #0f9d58; margin-right: 4px; animation: sc-pulse 1.4s ease-in-out infinite; }
        @keyframes sc-pulse { 0%,100% { opacity: 1 } 50% { opacity: .25 } }
        .sc-flex { flex: 1; }
        .sc-time { font-variant-numeric: tabular-nums; font-weight: 600; color: var(--dsw-alias-label-secondary); }
        .sc-team-row { display: flex; align-items: center; gap: 8px; padding: 3px 0; }
        .sc-team-row.is-winner { font-weight: 700; }
        .sc-logo { width: 20px; height: 20px; object-fit: contain; flex: none; }
        .sc-logo-fallback { width: 20px; height: 20px; flex: none; border-radius: 50%; background: var(--dsw-alias-bg-layer-2); }
        .sc-team-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sc-team-record { color: var(--dsw-alias-label-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
        .sc-team-score { font-size: 17px; font-weight: 800; font-variant-numeric: tabular-nums; min-width: 30px; text-align: right; }
        .sc-pred { margin-top: 8px; }
        .sc-pred-head { display: flex; justify-content: space-between; gap: 6px; font-size: 10.5px; color: var(--dsw-alias-label-secondary); }
        .sc-pred-note { opacity: .85; }
        .sc-pred-bar { display: flex; height: 7px; border-radius: 999px; overflow: hidden; margin-top: 3px; background: var(--dsw-alias-bg-layer-2); }
        .sc-pred-home { background: linear-gradient(90deg, #f97316, #ef4444); }
        .sc-pred-away { background: linear-gradient(90deg, #60a5fa, #6366f1); }
        .sc-pred-text { display: flex; justify-content: space-between; font-size: 11px; margin-top: 3px; font-weight: 600; }
        .sc-foot { display: flex; gap: 10px; flex-wrap: wrap; font-size: 10.5px; color: var(--dsw-alias-label-secondary); margin-top: 7px; align-items: center; }
        .sc-detail-btn { margin-left: auto; border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-primary); border-radius: 7px; padding: 2px 8px; cursor: pointer; font-size: 11px; }
        .sc-detail-btn:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
        .sc-detail { border-top: 1px dashed var(--dsw-alias-border-l1); margin-top: 9px; padding-top: 9px; }
        .sc-section { margin-top: 10px; }
        .sc-section-title { font-size: 11px; font-weight: 700; margin-bottom: 4px; letter-spacing: .02em; }
        .sc-table-scroll { overflow-x: auto; }
        .sc-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
        .sc-table th { text-align: left; font-weight: 500; color: var(--dsw-alias-label-secondary); padding: 4px 5px; border-bottom: 1px solid var(--dsw-alias-border-l1); white-space: nowrap; }
        .sc-table td { padding: 4px 5px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
        .sc-table tr:last-child td { border-bottom: 0; }
        .sc-table .num { text-align: right; font-variant-numeric: tabular-nums; }
        .sc-standing-table tr.is-meet:hover { background: var(--dsw-alias-bg-layer-2); }
        .sc-rank { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 18px; border-radius: 6px; font-weight: 700; font-size: 10.5px; }
        .sc-rank.is-top { background: linear-gradient(135deg, #fbbf24, #d97706); color: #fff; }
        .sc-team-cell { display: inline-flex; align-items: center; gap: 6px; }
        .sc-extra { color: var(--dsw-alias-label-secondary); font-size: 10.5px; }
        .sc-player-block { margin-bottom: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; overflow: hidden; }
        .sc-player-team { padding: 5px 8px; font-size: 11px; font-weight: 700; background: var(--dsw-alias-bg-layer-2); }
        .sc-player-table th { background: transparent; }
        .sc-player-table tr.is-starter td { font-weight: 600; }
        .sc-player-name { margin-right: 5px; }
        .sc-player-pos { color: var(--dsw-alias-label-secondary); font-size: 10px; }
        .sc-table td.is-points { font-weight: 800; color: #ea580c; }
        .sc-leader { display: flex; gap: 8px; align-items: baseline; padding: 3px 0; font-size: 11.5px; }
        .sc-teams-stats { display: flex; flex-direction: column; gap: 3px; font-size: 11px; padding: 3px 0; }
        .sc-teams-stats-team { font-weight: 600; }
        .sc-group-title { font-weight: 700; font-size: 12px; margin: 8px 0 5px; padding-left: 7px; border-left: 3px solid; }
        .sc-empty, .sc-muted { color: var(--dsw-alias-label-secondary); }
        .sc-empty { padding: 26px 0; text-align: center; font-size: 12px; }
        .sc-error { color: var(--dsw-alias-state-error-primary); padding: 12px 0; font-size: 12px; }
        .sc-leaders { display: flex; flex-direction: column; gap: 10px; }
        .sc-leader-cat { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; overflow: hidden; background: var(--dsw-alias-bg-layer-1); }
        .sc-leader-cat-title { font-size: 11.5px; font-weight: 700; padding: 5px 9px; border-left: 3px solid; background: var(--dsw-alias-bg-layer-2); }
        .sc-leader-row { display: flex; align-items: center; gap: 7px; padding: 4px 9px; border-top: 1px solid var(--dsw-alias-border-l1); font-size: 11.5px; }
        .sc-leader-row:hover { background: var(--dsw-alias-bg-layer-2); }
        .sc-leader-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sc-leader-team { max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sc-leader-value { font-variant-numeric: tabular-nums; color: #ea580c; }
      `)
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {
        if (ctx.sidebarRightTabs) {
          try {
            ctx.effect(() => ctx.sidebarRightTabs.register({
              id: TYPE_ID,
              kind: KIND,
              title: () => TEXT.title,
              keepMounted: true,
              guide: [{
                id: KIND,
                order: 10,
                title: () => TEXT.title,
                description: () => 'NBA · CBA · 五大联赛 · 比分/排名/球员榜',
                icon: GuideIcon,
              }],
            }))
            ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab', key: TYPE_ID,
            }, Panel))
          } catch (error) {
            console.error('[dsh-sports-center] 右侧栏标签注册失败', error)
          }
        }
      },
    }
  },
})
