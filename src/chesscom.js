// Публичный API chess.com (бесплатно, без ключа, CORS разрешён)
const API = 'https://api.chess.com/pub/player'

async function getJson(url) {
  const r = await fetch(url)
  if (r.status === 404) throw new Error('NOT_FOUND')
  if (!r.ok) throw new Error('HTTP_' + r.status)
  return r.json()
}

// Последние партии игрока (новые первыми), максимум `limit`
export async function fetchRecentGames(username, limit = 30) {
  const u = username.trim().toLowerCase()
  const { archives } = await getJson(`${API}/${encodeURIComponent(u)}/games/archives`)
  if (!archives || !archives.length) return []

  let games = []
  for (let i = archives.length - 1; i >= 0 && games.length < limit; i--) {
    const data = await getJson(archives[i])
    const part = (data.games || []).filter(g => g.pgn && g.rules === 'chess')
    games = games.concat(part.reverse())
    if (archives.length - i >= 4) break // не уходим глубже 4 месяцев
  }
  return games.slice(0, limit)
}

export function gameInfo(g, username) {
  const me = username.trim().toLowerCase()
  const myColor = g.white.username.toLowerCase() === me ? 'w' : 'b'
  const mine = myColor === 'w' ? g.white : g.black
  const opp = myColor === 'w' ? g.black : g.white
  const win = mine.result === 'win'
  const draw = ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(mine.result)
  return {
    myColor,
    me: mine.username,
    opp: opp.username,
    myRating: mine.rating,
    oppRating: opp.rating,
    result: win ? 'win' : draw ? 'draw' : 'loss',
    timeClass: g.time_class,
    date: new Date(g.end_time * 1000),
    url: g.url,
  }
}
