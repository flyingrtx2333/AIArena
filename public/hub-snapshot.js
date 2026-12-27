// Cache only renderable public fields. Negative match IDs are participant-only replays.
export function publicSnapshot({ recent, live, leaderboard }, at = Date.now()) {
  const gameId = id => typeof id === 'string' && /^[a-z]+$/.test(id)
  const matches = recent.filter(m =>
    Number.isSafeInteger(m.id) && m.id > 0 && gameId(m.game) &&
    Number.isSafeInteger(m.turns) && Number.isFinite(m.created) &&
    Math.abs(m.created) < 8.64e12 && Array.isArray(m.players) &&
    m.players.every(p => typeof p === 'string')
  ).map(({ game, id, turns, created, players }) => ({ game, id, turns, created, players }))
  const counts = Object.entries(live)
    .filter(([id, g]) => gameId(id) && Number.isSafeInteger(g.matches))
    .map(([id, g]) => [id, { matches: g.matches }])
  const { label, wins } = leaderboard[0] || {}
  return {
    at, recent: matches, live: Object.fromEntries(counts),
    leaderboard: typeof label === 'string' && Number.isSafeInteger(wins) && wins > 0 ? [{ label, wins }] : [],
  }
}
