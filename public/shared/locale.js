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
  [/^([A-H、]+) 队同积 (\d+) 分，并列第一$/, (_, teams, n) => teams.replaceAll('、', ', ') + ' tied for first with ' + n + ' points'],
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
  [/^([A-H]) 号坦克( · .+)?$/, 'Tank $1$2'],
  [/^为 ([A-H]) 号坦克选择模型$/, 'Select model for tank $1'],
  [/^为 ([A-D]) 号席位选择模型$/, 'Select model for seat $1'],
  [/^为(\S+)选择模型$/, (_, name) => 'Select model for ' + t(name)],
  [/^切换 ([A-H]) 号坦克模型$/, 'Change model for tank $1'],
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
  [/^(星海|方块|坦克|狼人杀|泡岛|军棋|海湾) (\d+)$/, (_, game, n) => t(game) + ' ' + n],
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
  [/^反弹 (\d+) 次击毁$/, 'Bank shot ×$1'],
  [/^([A-H]) 击毁了 ([A-H])$/, '$1 eliminated $2'],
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

// Translate whole events before the game marks up the team letters.
export const strategyEvent = text => english ? label(text) : t(text)

if (english && document.body.matches('.hideseek,.island')) {
  if (document.body.matches('.island')) messages['采集'] = 'Gather'
  const bearings = {北:'N', 东北:'NE', 东:'E', 东南:'SE', 南:'S', 西南:'SW', 西:'W', 西北:'NW'}
  const places = {渔滩:'beach', 椰林:'palm grove', 果林:'orchard', 绿洲:'oasis', 沉船:'wreck'}
  labels.unshift(
    [/^锦标赛 · (\d+) \/ (\d+) 轮$/, 'Round $1 / $2'],
    [/^单局 #(\d+)$/, 'Game #$1'],
    [/^准备期 · (\d+) 步$/, 'Setup · $1 left'],
    [/^(\d+) 队存活$/, 'Surviving teams · $1'],
    [/^种子 (-?\d+)$/, 'Seed $1'],
    [/^(\d+)( \/ \d+)? 天$/, 'Day $1$2'],
    [/^(\d+)步$/, 'Step $1'],
    [/^(\d+)天$/, 'Day $1'],
    [/^(搬箱|移坡|越障) (\d+)$/, (_, key, n) => t(key) + ' ' + n],
    [/^闭眼 · 还剩 (\d+) 步$/, 'Waiting · $1 left'],
    [/^搜索 · 已抓 (\d+)\/2$/, 'Caught $1/2'],
    [/^躲藏 · 存活 (\d+)\/2$/, 'Hiding $1/2'],
    [/^搜索 · 抓获 (\d+) 人$/, 'Caught $1/2'],
    [/^躲藏 · 剩余 (\d+) 人$/, 'Hiding $1/2'],
    [/^(\d+) 人 · 粮 (\d+) · 木 (\d+)( · 营)?$/, (_, n, food, wood, camp) =>
      n + ' crew · ' + food + ' food · ' + wood + ' wood' + (camp ? ' ⛺' : '')],
    [/^第 (\d+) 天淘汰$/, 'Out on day $1'],
    [/^([A-H]) 藏 · ([A-H]) 搜$/, '$1 hides · $2 seeks'],
    [/^([A-H]) 队起顺排$/, '$1 starts'],
    [/^第 (\d+) 轮开局$/, 'Round $1 starts'],
    [/^(\d+) 分$/, '$1 pts'],
    [/^为 ([A-H]) 队选择模型$/, 'Choose a model for team $1'],
    [/^(\d+) 轮 · (赛后改版|固定策略)$/, (_, n, key) => n + ' rounds · ' + t(key)],
    [/^(双循环 · )?(\d+) 轮 · (?:预计 (\d+) 次模型请求，重试另计|本地策略 · 0 次模型请求)$/,
      (_, league, n, calls) => (league ? 'Double round robin · ' : '') + n + (n === '1' ? ' round · ' : ' rounds · ') +
        (calls ? '~' + calls + ' calls plus retries' : 'Local · 0 calls')],
    [/^([A-H]) 队藏住 (\d+) 人，躲藏方胜$/, '$1 wins · $2 hidden'],
    [/^([A-H]) 队抓获全部目标，搜索方胜$/, '$1 wins · All caught'],
    [/^([A-H]) 队躲藏成功，(\d+) 人未被抓$/, '$1 wins · $2 escaped'],
    [/^([A-H]) 队抓获全部躲藏者$/, '$1 wins · Both hiders caught'],
    [/^([A-H]) 队成为唯一幸存者$/, '$1 is the last survivor'],
    [/^([A-H]) 队以积分优势获救$/, '$1 wins on points'],
    [/^([A-H]) 队以 (\d+) 分夺冠$/, '$1 wins with $2 points'],
    [/^([A-H]) 队采用新策略$/, '$1 switched to revised code'],
    [/^([A-H]) 队保留原策略$/, '$1 kept the original code'],
    [/^([A-H]) 队策略运行出错，本步待命$/, '$1 skipped this turn after a code error'],
    [/^([A-H][12]) (推动|拉动)(木箱|斜坡)$/, (_, id, action, item) =>
      id + (action === '推动' ? ' pushed a ' : ' pulled a ') + (item === '木箱' ? 'crate' : 'ramp')],
    [/^([A-H][12]) 借斜坡跃过障碍$/, '$1 jumped an obstacle using a ramp'],
    [/^([A-H][12]) (搬起|锁定|解锁)(木箱|斜坡) ([CR]\d+)$/, (_, id, action, item, target) =>
      [id, {搬起: 'grabbed', 锁定: 'locked', 解锁: 'unlocked'}[action], item === '木箱' ? 'crate' : 'ramp', target].join(' ')],
    [/^([A-H][12]) 借斜坡越上高处$/, '$1 climbed a ramp to higher ground'],
    [/^([A-H][12]) 抓获 ([A-H][12])$/, '$1 caught $2'],
    [/^([A-H]) 队发现 ([A-H][12])$/, 'Team $1 spotted $2'],
    [/^([A-H][12]) 被贴身抓获$/, '$1 caught at close range'],
    [/^([A-H][12]) 连续暴露，被抓获$/, '$1 caught after two sightings'],
    [/^([A-H][12]) 暴露在视野中$/, '$1 spotted'],
    [/^([A-H][12]) 脱离视[野线]$/, '$1 slipped out of sight'],
    [/^([A-H]) 用 2 木向 ([A-H]) 换了 3 粮$/, '$1 traded 2 wood for 3 food with $2'],
    [/^([A-H]) 断粮，损失 1 人$/, '$1 lost one member to hunger'],
    [/^([A-H]) 未能避开风暴，损失 1 人$/, '$1 lost one member in the storm'],
    [/^([A-H]) 队第 (\d+) 天淘汰$/, '$1 eliminated on day $2'],
    [/^([A-H]) 挂单用 2 木换 3 粮$/, '$1 offered 2 wood for 3 food'],
    [/^([A-H]) 挂单用 3 粮换 2 木$/, '$1 offered 3 food for 2 wood'],
    [/^([A-H]) 守住了 ([A-H]) 的袭击$/, '$1 blocked a raid by $2'],
    [/^([A-H]) 从 ([A-H]) 抢走 (\d+) 粮、(\d+) 木$/, '$1 stole $3 food and $4 wood from $2'],
    [/^([A-H、]+) 在([东西]?[南北]?)(渔滩|椰林|果林|绿洲|沉船)(扎营|争采)$/, (_, teams, dir, place, action) =>
      teams.replaceAll('、', ', ') + (action === '扎营' ? ' set up camp at the ' : ' contested supplies at the ') +
      (dir ? bearings[dir] + ' ' : '') + places[place]],
  )
}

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

function applyTheme(theme, persist = false) {
  const next = theme === 'light' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  if (persist) {
    try { localStorage.setItem('arena.theme', next) } catch {}
  }
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', next === 'light' ? '#f8fafc' : '#000001')
  const tip = next === 'light'
    ? (english ? 'Switch to dark mode' : '切换深色模式')
    : (english ? 'Switch to light mode' : '切换浅色模式')
  for (const btn of document.querySelectorAll('[data-theme-toggle]')) {
    btn.setAttribute('aria-pressed', String(next === 'light'))
    btn.setAttribute('aria-label', tip)
    btn.setAttribute('title', tip)
  }
  window.dispatchEvent(new CustomEvent('arena-theme-change', { detail: { theme: next } }))
}

function savedTheme() {
  try { return localStorage.getItem('arena.theme') === 'light' ? 'light' : 'dark' } catch { return 'dark' }
}
applyTheme(savedTheme(), false)
document.addEventListener('click', event => {
  if (!event.target.closest('[data-theme-toggle]')) return
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light', true)
})
window.addEventListener('storage', event => {
  if (event.key === 'arena.theme') applyTheme(event.newValue === 'light' ? 'light' : 'dark', false)
})
