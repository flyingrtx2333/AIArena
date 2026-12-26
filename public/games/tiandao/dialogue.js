import { speakerText } from '../../shared/model-names.js'

export function textFor(text, team) {
  const actors = Object.values(team)
  const models = Object.fromEntries(actors.map(a => [a.s, a.local ? a.id : a.key]))
  const speak = speakerText(models, { numbered: false })
  const old = { 沈青崖: '听澜', 花照影: '明焰', 谢无尘: '霁月', 陆云昭: '星遥' }
  return speak(text).replace(/听澜|明焰|霁月|星遥|沈青崖|花照影|谢无尘|陆云昭/g, name => {
    const actor = actors.find(a => a.alias === (old[name] || name))
    return actor ? speak(actor.s) : name
  })
}
