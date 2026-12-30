export function stats(row, game) {
  const all = game === 'all'
  const wins = (all ? row.wins : row.games_breakdown?.[game]) || 0
  const matches = (all ? row.matches : row.matches_breakdown?.[game]) || 0
  const tokens = (all ? row.tokens : row.tokens_breakdown?.[game]) || 0
  return { game, wins, matches, tokens, rate: matches ? wins / matches : 0 }
}

export function byWins(a, b) {
  return b.wins - a.wins || b.rate - a.rate || b.matches - a.matches
}

// Equal records keep the server's order, just like the stable sort in the dialog.
export function gameLeaders(rows) {
  const first = new Map()
  for (const row of rows) {
    for (const game of Object.keys(row.games_breakdown || {})) {
      const record = stats(row, game)
      if (!record.wins || !record.matches) continue
      const leader = first.get(game)
      if (!leader || record.rate > leader.rate || (record.rate === leader.rate && byWins(record, leader) < 0)) first.set(game, { ...record, label: row.label })
    }
  }
  return Object.fromEntries([...first].map(([id, leader]) => [id, leader.label]))
}
