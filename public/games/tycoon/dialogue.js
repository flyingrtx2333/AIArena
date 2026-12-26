import { speakerText } from '../../shared/model-names.js'

// A letter in the decision menu is a route. In the ledger it identifies the landlord.
export function tycoonDialogue(seats, team, modelsBySeat) {
  const models = Object.fromEntries(seats.map(s => {
    const key = modelsBySeat?.[s] || 'local'
    return [s, key === 'local' ? team[s] : key]
  }))
  return speakerText(models, {
    numbered: false,
    human: modelsBySeat ? null : 'A',
    preserve: (token, before, after) => /(?:方案|选项|选|候选|路线)\s*$/.test(before) || /^\s*(?:方案|到|过桥|用券)/.test(after),
  })
}
