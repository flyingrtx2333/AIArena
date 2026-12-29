// The URL determines the language. Only navigation initiated by the user
// remembers a preference, so shared links stay reproducible.
export const english = document.documentElement.lang === 'en'
const traditional = document.documentElement.lang === 'zh-Hant'
const languagePrefix = english ? '/en' : traditional ? '/zh-hant' : ''

// Packed pages inline their first-screen styles. Enable the rest in the
// same cascade position when the first shared module runs.
const dialogs = document.getElementById('arena-dialogs')
if (dialogs) dialogs.media = 'all'

// This module runs on every page. Show a delayed, non-blocking signal while
// waiting for the next document, including script-driven room and replay links.
let routeTimer
function routeDone() {
  clearTimeout(routeTimer)
  document.documentElement.removeAttribute('data-route-pending')
}
function routePending() {
  routeDone()
  routeTimer = setTimeout(() => {
    document.documentElement.setAttribute('data-route-pending', '')
    routeTimer = setTimeout(routeDone, 30000)
  }, 180)
}
if (window.navigation) {
  window.navigation.addEventListener('navigate', event => {
    if (event.destination.sameDocument || event.downloadRequest != null ||
        new URL(event.destination.url).origin !== location.origin) return
    routePending()
    event.signal.addEventListener('abort', routeDone, { once: true })
  })
} else {
  window.addEventListener('click', event => {
    const link = event.target.closest('a[href]')
    if (!link || link.target || link.hasAttribute('download') || event.defaultPrevented ||
        event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    if (link.origin === location.origin && (link.pathname !== location.pathname || link.search !== location.search))
      routePending()
  })
}
window.addEventListener('pagehide', routeDone)
window.addEventListener('pageshow', routeDone)

const resource = document.getElementById('arena-copy')
const copy = (english || traditional) && resource
  ? await fetch(resource.href).then(response => response.json()).catch(() => null)
  : null
const messages = english && copy ? copy : {}
const traditionalMaps = traditional && Array.isArray(copy) ? copy.map(mapping => {
  const max = Object.create(null)
  for (const key of Object.keys(mapping)) max[key[0]] = Math.max(max[key[0]] || 0, key.length)
  return [mapping, max]
}) : []
function toTraditional(value) {
  if (typeof value !== 'string' || !/[\u3400-\u9fff]/.test(value)) return value
  for (const [mapping, max] of traditionalMaps) {
    let result = ''
    for (let i = 0; i < value.length;) {
      let n = Math.min(max[value[i]] || 0, value.length - i)
      for (; n > 0; n--) {
        const key = value.slice(i, i + n)
        if (Object.hasOwn(mapping, key)) { result += mapping[key]; i += n; break }
      }
      if (!n) result += value[i++]
    }
    value = result
  }
  return value
}
export const localPath = path => languagePrefix && /^\/(?!\/|(?:en|zh-hant)(?:\/|$))/.test(path) ? languagePrefix + path : path
export const t = key => traditional ? toTraditional(key) : english && Object.hasOwn(messages, key) ? messages[key] : key

const button = document.getElementById('arena-locale')
const menu = document.getElementById('arena-languages')
if (menu && button) {
  const storageKey = 'arena.language'
  try {
    if (location.pathname === '/' && !location.search && !location.hash && !document.referrer &&
        ['en', 'zh-Hant'].includes(localStorage.getItem(storageKey))) location.replace(localStorage.getItem(storageKey) === 'en' ? '/en/' : '/zh-hant/')
  } catch { /* Browsers may disable storage. */ }

  function position() {
    const bounds = button.getBoundingClientRect()
    menu.style.left = Math.max(8, Math.min(innerWidth - 174, bounds.right - 164)) + 'px'
    menu.style.top = Math.max(6, Math.min(innerHeight - menu.querySelectorAll('a').length * 38 - 12, bounds.bottom + 6)) + 'px'
  }
  function linkFor(link) {
    const target = new URL(link.href)
    target.search = location.search
    target.hash = location.hash
    if (target.searchParams.has('replay') && target.searchParams.has('match')) {
      const scrub = document.querySelector('#scrub, #seek')
      if (scrub && scrub.hasAttribute('data-playing')) {
        target.searchParams.set('turn', scrub.value)
        if (scrub.dataset.playing === 'true') target.searchParams.delete('paused')
        else target.searchParams.set('paused', '1')
      }
    }
    const game = document.querySelector('.dock-card.active')?.dataset.game
    if (game) target.hash = 'game=' + game
    return target.href
  }

  // Native popovers keep the menu outside clipped game canvases.
  function prepare() {
    position()
    for (const link of menu.querySelectorAll('a')) link.href = linkFor(link)
  }
  function closeMenu() {
    if (menu.hidePopover) menu.hidePopover()
    else {
      menu.hidden = true
      button.setAttribute('aria-expanded', 'false')
    }
  }
  if (menu.showPopover) {
    menu.addEventListener('beforetoggle', e => {
      if (e.newState === 'open') prepare()
    })
  } else {
    document.body.append(menu)
    closeMenu()
    button.addEventListener('click', () => {
      if (!menu.hidden) return closeMenu()
      prepare()
      menu.hidden = false
      button.setAttribute('aria-expanded', 'true')
      menu.querySelector('a[aria-current]').focus()
    })
    document.addEventListener('click', e => {
      if (!button.contains(e.target) && !menu.contains(e.target)) closeMenu()
    })
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !menu.hidden) {
        closeMenu()
        button.focus()
      }
    })
  }
  addEventListener('resize', position)
  menu.addEventListener('click', e => {
    const link = e.target.closest('a')
    if (!link) return
    try { localStorage.setItem(storageKey, link.lang) } catch { /* Optional. */ }
    if (link.lang === document.documentElement.lang) {
      e.preventDefault()
      closeMenu()
      button.focus()
    } else link.href = linkFor(link)
  })
}

// Existing games redraw their HUDs from Chinese, language-independent match
// records. Translate only known labels and bounded UI patterns in the view.
// Never touch the engine's JSON, form values, calls, dialogue or canvas state.
const labels = [
  [/^筛选全部 (\d+) 个模型…$/, 'Search all $1 models…'],
  [/^已启用 (\d+)$/, '$1 enabled'],
  [/^已获取 (\d+) 个模型$/, '$1 models loaded'],
  [/^(\d+) 秒后重发$/, 'Resend in $1s'],
  [/^今日已用 (\d+) \/ (\d+) 封$/, 'Today $1 / $2'],
  [/^头像 (\d+)$/, 'Avatar $1'],
  [/^加入于 (.+)$/, 'Joined $1'],
  [/^(\d+) 个登录会话$/, (_, n) => n === '1' ? '1 session' : n + ' sessions'],
  [/^(\d+) 间$/, (_, n) => n + (n === '1' ? ' room' : ' rooms')],
  [/^(\d+) 个模型$/, (_, n) => n + (n === '1' ? ' model' : ' models')],
  [/^(\d+) 个$/, '$1'],
  [/^共 ([\d,]+) 人$/, (_, n) => n + (n === '1' ? ' user' : ' users')],
  [/^(房主|已加入) · (\d+\/\d+) 人$/, (_, role, count) => t(role) + ' · ' + count],
  [/^(\d+) 人$/, (_, n) => n + (n === '1' ? ' player' : ' players')],
  [/^(\d+) 位真人$/, (_, n) => n + (n === '1' ? ' human' : ' humans')],
  [/^(\d+) 号$/, '#$1'],
  [/^加入(\d+ 号|[东西南北]军)$/, (_, seat) => 'Join ' + label(seat)],
  [/^邀请真人加入(\d+ 号|[东西南北]军)$/, (_, seat) => 'Invite to ' + label(seat)],
  [/^复制(\d+ 号|[东西南北]军)邀请链接$/, (_, seat) => 'Copy invite for ' + label(seat)],
  [/^(\d+ 号|[东西南北]军)换回 AI$/, (_, seat) => 'Use AI for ' + label(seat)],
  [/^(\d+ 号|[东西南北]军)邀请链接已复制$/, (_, seat) => 'Invite copied for ' + label(seat)],
  [/^移出(\d+ 号|[东西南北]军)玩家$/, (_, seat) => 'Remove player from ' + label(seat)],
  [/^选择(\d+ 号|[东西南北]军)(模型|选手)$/, (_, seat, kind) =>
    'Choose ' + (kind === '模型' ? 'model' : 'player') + ' for ' + label(seat)],
  [/^我坐(\d+ 号|[东西南北]军)$/, (_, seat) => 'Take ' + label(seat)],
  [/^(选人中|暂停中|游戏中|已结束) ›$/, (_, state) => t(state) + ' ›'],
  [/^筛选模型（共 (\d+) 个 \/ 已启用 (\d+) 个）…$/, 'Filter models ($2 of $1 enabled)…'],
  [/^未保存 · (.+)$/, (_, reason) => 'Not saved · ' + t(reason)],
  [/^正在测试 (.+)…$/, 'Testing $1…'],
  [/^弹速 ([\d.]+) → ([\d.]+) 格\/回合 · 第 (\d+) 回合起加速 ·$/, 'Speed $1 → $2 tiles per turn · Accelerates from turn $3 ·'],
  [/^弹速 ([\d.]+) 格\/回合 ·$/, 'Speed $1 tiles per turn ·'],
  [/^最多反弹 (\d+) 次 · 一击淘汰$/, 'Up to $1 bounces · One hit to eliminate'],
  [/^([A-D]) 号坦克( · .+)?$/, 'Tank $1$2'],
  [/^为 ([A-D]) 号坦克选择模型$/, 'Select model for tank $1'],
  [/^为 ([A-D]) 号席位选择模型$/, 'Select model for seat $1'],
  [/^为(\S+)选择模型$/, (_, name) => 'Select model for ' + t(name)],
  [/^切换 ([A-D]) 号坦克模型$/, 'Change model for tank $1'],
  [/^([A-H]) · (听澜|明焰|霁月|星遥)$/, (_, seat, name) => seat + ' · ' + t(name)],
  [/^([A-H]) · 本地 · (\d+) 分$/, '$1 · Local · $2 pts'],
  [/^([A-H]) 席思考记录$/, 'Decision log for $1'],
  [/^([A-H]) 号席位 · 思考记录（(\d+) 条）$/, 'Player $1 · Decision log ($2)'],
  [/^上回合思考 · ([\d.]+)s$/, 'Last turn · $1s'],
  [/^(实时思考中|✓ 已决策|! 指令失败) · ([\d.]+)s$/, (_, status, time) => t(status) + ' · ' + time + 's'],
  [/^(?:上回合|最近回合)实测思考 (\d+) tokens$/, 'Last turn used $1 reasoning tokens'],
  [/^思考 · (关|低|中|高|极高|自动|开启)( · \d+ tok)?$/, (_, level, count) =>
    'Reasoning · ' + t(level) + (count || '')],
  [/^隐式思考 · (\d+) tok$/, 'Implicit reasoning · $1 tok'],
  [/^回合 (\d+) · 实时思考中$/, 'Turn $1 · Thinking live'],
  [/^回合 (\d+) · (.+)$/, 'Turn $1 · $2'],
  [/^(上回合|上回合调用失败|已决策) · (.+)$/, (_, action, text) => t(action + ' ·') + ' ' + text],
  [/^最新完赛 #(\d+)$/, 'Last match #$1'],
  [/^(\d+) 场$/, (_, n) => n === '1' ? '1 match' : n + ' matches'],
  [/^(\d+) 个云模型$/, '$1 cloud models'],
  [/^第\s*(\d+)\s*轮$/, 'Round $1'],
  [/^第\s*(\d+)\s*回合$/, 'Turn $1'],
  [/^第\s*(\d+)\s*步$/, 'Move $1'],
  [/^第\s*(\d+)\s*天$/, 'Day $1'],
  [/^回合\s*(\d+)\s*\/\s*(\d+)(?:\s*·\s*弹速\s*([\d.]+))?$/, (_, a, b, speed) =>
    'Turn ' + a + ' / ' + b + (speed ? ' · Speed ' + speed : '')],
  [/^回合 (\d+)$/, 'Turn $1'],
  [/^回放\s*#(\d+)$/, 'Replay #$1'],
  [/^击杀 (\d+) · (\d+)分$/, '$1 kills · $2 pts'],
  [/^([A-H]) 胜出$/, '$1 wins'],
  [/^(\d+)分$/, '$1 pts'],
  [/^(\d+)\s*人局$/, '$1 players'],
  [/^(\d+)\s*国对局$/, '$1 empires'],
  [/^(\d+)\s*回合$/, '$1 turns'],
  [/^(\d+)\s*阶段$/, '$1 phases'],
  [/^(\d+)\s*步$/, '$1 moves'],
  [/^(\d+)\s*轮$/, '$1 rounds'],
  [/^(星海|方块|坦克|狼人杀|泡岛|军棋|天道|海湾) (\d+)$/, (_, game, n) => t(game) + ' ' + n],
  [/^(.*) · 排行榜$/, (_, game) => t(game) + ' · Standings'],
  [/^累计消耗 ([\d,]+) tokens$/, '$1 tokens used'],
  [/^(查看|删除|回放|继续)对局 #(\d+)$/, (_, action, n) => t(action) + ' match #' + n],
  [/^(今天|昨天) (\d\d:\d\d)$/, (_, day, time) => t(day) + ' ' + time],
  [/^([A-D]) · (\d+) 分$/, '$1 · $2 pts'],
  [/^(\d+) 回合后涨潮$/, 'Tide in $1 turns'],
  [/^第\s*(\d+)\s*夜 ‧ 黑夜行动$/, 'Night $1'],
  [/^(\d+) 人局 · (屠边|人数判胜|屠城)$/, (_, n, rule) => n + ' players · ' + t(rule)],
  [/^(\d+) 狼$/, (_, n) => n + (n === '1' ? ' wolf' : ' wolves')],
  [/^(\d+) 民$/, (_, n) => n + (n === '1' ? ' villager' : ' villagers')],
  [/^(\d+) 神$/, '$1 special'],
  [/^(\d+) 狼人 · (\d+) 村民((?: · (?:预言家|女巫|猎人|愚者))*)$/, (_, w, v, rest) =>
    [label(w + ' 狼'), label(v + ' 民'), ...rest.split(' · ').slice(1).map(t)].join(' · ')],
  [/^(?:预言家|女巫|猎人|愚者)(?: · (?:预言家|女巫|猎人|愚者))+$/, text => text.split(' · ').map(t).join(' · ')],
  [/^(\d+) 狼 · (\d+) 神 · (\d+) 民$/, '$1 wolves · $2 special · $3 villagers'],
  [/^(?:狼人杀|暗影议会)开启（(\d+) 人 · (屠边|屠城|人数判胜)），第 1 夜降临，请闭眼。$/, 'Night falls on $1 players. Close your eyes.'],
  [/^阶段 (\d+) \/ (\d+)$/, 'Phase $1 / $2'],
  [/^([东西南北]军) · (.+)$/, (_, army, name) => t(army) + ' · ' + t(name)],
  [/^([东西南北]军)(军旗|工兵|地雷|炸弹|司令|军长|师长|旅长|团长|营长|连长|排长|暗子)( · 可进攻)?$/,
    (_, army, rank, attack) => t(army) + ' ' + t(rank) + (attack ? ' · Attack' : '')],
  [/^(余子|战果) (\d+)$/, (_, name, n) => t(name) + ' ' + n],
  [/^待开局 #(\d+)$/, 'Ready · #$1'],
  [/^(\d+) \/ (\d+) 步$/, '$1 / $2 moves'],
  [/^第(\d+)帝国$/, 'Empire $1'],
  [/^(\d+) 国 · (\d+) 星系$/, '$1 empires · $2 systems'],
  [/^✦ (.+)$/, (_, name) => '✦ ' + t(name)],
  [/^\/ (\d+) 轮$/, '/ $1'],
  [/^(\d+) 格$/, '$1 spaces'],
  [/^当前种子 (\d+) · 试玩不计入战绩$/, 'Seed $1 · Practice is unranked'],
  [/^(内圈|外圈|你) · (.+)$/, (_, name, site) => t(name) + ' · ' + t(site)],
  [/^第 (\d+) 回合 · (.+)$/, (_, n, event) => 'Turn ' + n + ' · ' + t(event)],
  [/^夺宝 ×(\d+)$/, 'Relics ×$1'],
  [/^修为 (\d+)\/(\d+)$/, 'Qi $1/$2'],
  [/^反弹 (\d+) 次击毁$/, 'Bank shot ×$1'],
  [/^([A-D]) 击毁了 ([A-D])$/, '$1 eliminated $2'],
  [/^淘汰于第 (\d+) 回合$/, 'Out on turn $1'],
  [/^对局 #(\d+) 详情与操作$/, 'Match #$1 details'],
  [/^对局 #(\d+)$/, 'Match #$1'],
  [/^当前对局 #(\d+)$/, 'Current match #$1'],
  [/^降级 (\d+) 次$/, 'Fallbacks: $1'],
  [/^(暂停|回放|播放|重试本回合) \(空格\)$/, (_, action) => t(action) + ' (Space)'],
  [/^(本地演示|赛事|实况|回放|直播|待机|决策中) #(\d+)( · \d+\/\d+)?$/, (_, action, id, suffix) =>
    t(action) + ' #' + id + (suffix || '')],
  [/^(.+) · 种子 (\d+)$/, (_, result, n) => label(result) + ' · Seed ' + n],
]

function label(value) {
  if (traditional) return toTraditional(value)
  if (!/[一-鿿]/.test(value)) return value
  const text = value.trim()
  let translated = t(text)
  if (translated === text) {
    const pair = labels.find(([pattern]) => pattern.test(text))
    if (!pair) return value
    translated = text.replace(...pair)
  }
  return value.replace(text, () => translated)
}

const attributes = ['title', 'aria-label', 'aria-valuetext', 'alt', 'placeholder']
const ranks = { 司令: 'Cmd', 军长: 'Gen', 师长: 'Div', 旅长: 'Bde', 团长: 'Rgt',
  营长: 'Bn', 连长: 'Co', 排长: 'Plt', 工兵: 'Eng', 地雷: 'Min', 炸弹: 'Bmb', 军旗: 'Flg' }
const original = 'script,style,textarea,pre,code,[translate=no],[contenteditable],.speech,.dialogue,.thought,.thought-text,.thought-log-resp,.radio,.quote,.bubble-text,.message-content'
function translate(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const next = english && node.parentElement?.matches('.cell .piece') && Object.hasOwn(ranks, node.data)
      ? ranks[node.data] : label(node.data)
    if (next !== node.data) node.data = next
  } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches(original)) {
    for (const key of attributes) {
      const value = node.getAttribute(key)
      if (!value) continue
      const next = label(value)
      if (next !== value) node.setAttribute(key, next)
    }
    for (const child of node.childNodes) translate(child)
  }
}

if (english || traditional) {
  translate(document.body)
  const updates = new MutationObserver(records => {
    for (const record of records) {
      const el = record.target.nodeType === 1 ? record.target : record.target.parentElement
      if (!el?.isConnected || el.closest(original)) continue
      if (record.type === 'attributes') {
        const value = el.getAttribute(record.attributeName)
        const next = value && label(value)
        if (value !== next) el.setAttribute(record.attributeName, next)
      } else if (record.type === 'characterData') translate(record.target)
      else for (const node of record.addedNodes) if (node.isConnected) translate(node)
    }
  })
  updates.observe(document.body, { childList: true, characterData: true, subtree: true, attributeFilter: attributes })
}
