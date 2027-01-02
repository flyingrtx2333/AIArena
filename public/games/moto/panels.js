import { bindGameDialogs, showError } from '/shared/dialog.js'
import { createModelPicker, escHtml as esc, shortModelName } from '/shared/providers-modal.js'
import { clearLineupUndo, lineupRows, openLineupPicker, validateLineup } from '/shared/lineup.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { routeKey } from '/shared/model-names.js'
import { english, localPath } from '/shared/locale.js'
import { replayLink } from '/shared/replay.js'
import { moveLabel, fields, modes, pressRoom, teamBoard, teamOf, tourSettings } from './series.js'
import { paints } from './bike.js'

export const $ = (id) => document.getElementById(id)
export const tr = (zh, en) => (english ? en : zh)
export const seats = [...'ABCDEFGH']
const colors = Object.fromEntries(seats.map((s, i) => [s, paints[i]]))
export const localNames = english
  ? ['Flare', 'Riptide', 'Hornet', 'Violet', 'Viper', 'Ember', 'Arctic', 'Sonic']
  : ['赤焰', '潮汐', '黄蜂', '紫电', '青隼', '流火', '霜刃', '极光']
export const rider = (match, k) => {
  const route = match.config.models[k] ?? match.skipped?.[k] ?? 'local'
  return route === 'local' ? localNames[seats.indexOf(k)] : shortModelName(route.split('|').pop())
}
export const raceName = (m) =>
  m.config.demo
    ? tr('表演赛', 'Exhibition')
    : m.config.max_turns === 1
      ? tr('单站赛', 'Sprint')
      : tr(m.config.max_turns + ' 站锦标赛', m.config.max_turns + ' stages')
export async function api(path, body, signal) {
  const r = await fetch(
    '/api/games/moto/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }
      : { signal },
  )
  const data = await r.json()
  if (!r.ok) throw Error(data.error || tr('无法读取赛事', 'Race unavailable'))
  return data
}

function guard(fn) {
  return async (...args) => {
    try {
      await fn(...args)
    } catch (e) {
      await showError(e.message)
    }
  }
}

const rules = (duels, collisions, reactions, limit, handling) =>
  english
    ? [
        [
          'Championship',
          `Two to eight riders. Finish within ${limit} seconds for 25, 18, 15, 12, 10, 8, 6 or 4 points. Equal times share a place. Ties go to stage wins, then lower cumulative time. Non-finishers receive zero points and ${limit} seconds.`,
        ],
        [
          'Craft',
          (duels
            ? 'Slipstream 2–40 m behind a rider within 2.5 m of their line. The effect lasts 1 s after leaving.'
            : 'Slipstream a rider 2–18 m ahead within 1.3 m of their line.') +
            ' Boost consumes 4 energy per tick. Cut inside bends for a shorter path. Overspeed causes a slide. Keep right.' +
            (collisions
              ? ' Impact depends on closing speed and angle. A glancing blow can deflect a bike. Hard hits against other riders, traffic or rails can throw the rider off.'
              : ' Oncoming traffic in the left lanes costs 48 durability on impact and leaves 46% speed. Rails cost 20 durability.'),
        ],
        [
          'Contact',
          'Kick within 2.25 m laterally and 2.8 m longitudinally. Cooldown is 1.2 s. ' +
            (duels
              ? (handling
                  ? 'A hit pushes the rider sideways and costs 15 durability and 3.5 m/s.'
                  : 'A hit costs 15 durability and 3.5 m/s, pushing the target 0.9 m.') +
                ' A successful guard has a 2 s cooldown.'
              : 'A hit costs 34 durability and speed.') +
            ' Guarding slows you down.' +
            (collisions
              ? ' Zero durability or two simultaneous kicks from the same side also cause a fall. Get back to the bike and remount.' +
                (reactions
                  ? ' Riders can catch a slide with a boot. Repeated hits can cause a tank slapper. Hard crashes require a second start, or a push at 2.25 m/s if the bike stops within 12 m of the line.'
                  : '')
              : ' At zero durability you fall for 1.6 s and recover.'),
        ],
        [
          'Strategy',
          'Each model writes one JavaScript function. One optional revision is available after the trial. Starting the championship locks the code. It sees a simultaneous snapshot every 0.2 s in a fresh QuickJS context. A runtime error retires only that rider for the stage. A failed submission pauses the event. Resume retries missing submissions only.',
        ],
        [
          'AI view',
          'g.me and g.others include seat, distance s (m), lateral x (m, right positive), speed v (m/s), hp, nitro, cooldown and down (seconds). g.t, stage and length describe the race. g.bends covers 320 m with start, end, angle (right positive) and safe speed. g.traffic lists oncoming cars within 320 m, nearest first, with s, x and negative v. At 3.15 m longitudinal separation, keep over 1.31 m lateral clearance.',
        ],
        [
          'Orders',
          (handling ? 'vx is lateral speed in m/s. Grip limits steering and braking. ' : '') +
            'Target x is −6 to 6. Gas is −1 (brake) to 1 (full). Kick is −1, 0 or 1. Guard, kick and boost have descending priority.',
        ],
      ]
    : [
        [
          '赛制',
          `2 至 8 名车手同时发车。${limit} 秒内冲线，按名次得 25、18、15、12、10、8、6、4 分，同秒数并列。未完赛得 0 分，用时按 ${limit} 秒计。总分相同先比夺冠次数，再比累计用时。`,
        ],
        [
          '走线',
          (duels
            ? '跟在前车 2 至 40 米内、横向偏差小于 2.5 米，可借尾流加速补氮，脱离后延续 1 秒。'
            : '跟在前车 2 至 18 米内、横向偏差小于 1.3 米，可借尾流加速、补充氮气。') +
            '氮气加速每步消耗 4 点。弯道内线更短，超速会向外滑。右侧通行，越过双黄线需避让来车。' +
            (collisions
              ? '撞击后果取决于相对速度和角度。轻擦会偏转，重撞护栏、对手或来车可能被甩下车。'
              : '相撞扣 48 点耐久，速度降至 46%。擦碰护栏扣 20 点耐久。'),
        ],
        [
          '交锋',
          '向左或向右踢击横距 2.25 米内、前后相差不超过 2.8 米的最近车手，冷却 1.2 秒。' +
            (duels
              ? '命中扣 15 点耐久，' +
                (handling ? '受到横向冲击' : '横推 0.9 米') +
                '，减速 3.5 米/秒。成功格挡后冷却 2 秒。'
              : '命中扣 34 点耐久，推开对手并减速。') +
            '格挡免踢但会减速。' +
            (collisions
              ? '耐久归零或同时被两人从同侧踢中也会摔车。起身后跑回落点扶车。' +
                (reactions
                  ? '急滑时会下脚救车，连撞可能令车把失控。重摔需二次点火，若停在终点前 12 米内则以 2.25 米/秒推车冲线。'
                  : '重新上车才能继续比赛和冲线。')
              : '耐久归零倒地 1.6 秒后恢复。'),
        ],
        [
          '策略编程',
          '每个模型赛前写一份 JavaScript。锦标赛试跑后可主动修改一次，开赛后整届复用。每 0.2 秒，各车在独立 QuickJS 环境读取同一时刻的局面。生成失败时暂停，继续只重试未交卷模型。运行中指令出错，该车本站退赛。',
        ],
        [
          'AI 能看到什么',
          'g.me 和 g.others 提供席位 seat、里程 s、横坐标 x、速度 v（米/秒）、耐久 hp、氮气 nitro、冷却 cooldown 和倒地剩余秒数 down。另有时间 t、分站 stage、全长 length、前方 320 米弯道 bends（起止里程 start、end，转角 angle，安全速度 safe）及 320 米内对向车辆 traffic（s、x、负速度 v），纵距 3.15 米时横距须大于 1.31 米。',
        ],
        [
          '指令',
          (handling ? 'vx 为横向速度（米/秒），转向和制动受抓地力限制。' : '') +
            'x 为目标横坐标，范围 −6 到 6 米，向右为正。gas 从 −1 刹车到 1 满油门。kick 为 −1 左踢、0 不踢或 1 右踢。格挡、侧踢、氮气依次优先。',
        ],
      ]

export function bindModals(app) {
  bindGameDialogs()
  for (const modal of document.querySelectorAll(
    '#new-modal.ar-modal,#matches-modal,#rules-modal,#thought-modal',
  )) {
    modal.querySelector('.ar-modal-close').onclick = () => {
      modal.hidden = true
    }
    modal.onclick = (e) => {
      if (e.target === modal) modal.hidden = true
    }
  }
  $('btn-rules').onclick = () => {
    const duels = !app?.match || !!app.match.config.duels
    const collisions = !app?.match || !!app.match.config.collisions
    const reactions = !app?.match || !!app.match.config.reactions
    const extended = !app?.match || app.match.config.extended
    const series = app?.match?.config.series || ($('tour-mode') ? tourSettings() : null)
    const rows = rules(
      duels,
      collisions,
      reactions,
      series?.mode === 'endurance' ? 360 : extended ? 120 : 75,
      !app?.match || !!app.match.config.handling,
    )
    if (series || !app?.match)
      rows.push(
        [
          tr('车队赛', 'Teams'),
          tr(
            '同队两名车手共享一份策略。合计积分，同分比胜场和累计用时。g.teammate 为队友席位。返回 radio 发送指令，下一步队友从 g.radio 收到。每两秒最多一次。',
            'Pairs share a strategy and combine points, wins and times. g.teammate identifies your partner. Send radio every 2 s, received via g.radio next tick.',
          ),
        ],
        [
          tr('近身攻防', 'Combat'),
          tr(
            'kick 指定方向，move 可选 kick 侧踢、jab 拳击、ram 侧撞、grab 抓扯、feint 假动作。格挡成功后 0.8 秒内可 counter 反击。狂野赛另有 bat 棍击、chain 甩链。体力不足时无法出招。',
            'Set kick direction and move to kick, jab, ram, grab or feint. Counter within 0.8 s after a block. Bat and chain are available in Wild. Moves cost stamina.',
          ),
        ],
        [
          tr('车辆与路况', 'Machines and road'),
          tr(
            '轻量车加速快，重型车极速高、抗撞。侧风会横推，雨雪会降低抓地力。v 为正的车辆与车手同向。耐力赛在右侧维修区返回 pit: true，停车 4 秒整备。',
            'Light bikes accelerate faster. Power bikes have higher top speed and mass. Wind deflects bikes, rain and snow reduce grip. Positive traffic velocity means same direction. Return pit: true in the right service lane for a four-second stop.',
          ),
        ],
      )
    if (collisions)
      rows.push([
        tr('护栏与来车', 'Rails and traffic'),
        tr(
          'g.rails 给出前方 320 米的护栏区间 start、end 和方向 side（左 −1、右 1）。车心横向到达 ±6.86 米时触栏或驶上路肩。来车受撞后减速，2 秒内恢复。' +
            (reactions ? '来车可能鸣笛、刹车并横移避让最多 0.54 米，后车也会跟刹。' : '') +
            (extended ? '车手回追和扶车时，来车可停车让行。' : ''),
          'g.rails lists rail segments within 320 m by start, end and side (−1 left, 1 right). The bike reaches the rail or shoulder at ±6.86 m. Oncoming cars regain speed within 2 s of a hit.' +
            (reactions
              ? ' Drivers may honk, brake and swerve by up to 0.54 m. Following traffic can brake too.'
              : '') +
            (extended ? ' Drivers can stop for riders returning to their bikes.' : ''),
        ),
      ])
    if (!app?.match || app.match.config.ragdoll)
      rows.push([
        tr('连环碰撞', 'Pile-ups'),
        tr(
          '倒地摩托在扶起前仍会绊倒后车。g.wrecks 给出附近倒地摩托的席位 seat、位置 s、x 和距离扶车的秒数 remaining。',
          'A downed bike can cause another crash until pickup. g.wrecks lists the seat, s, x and seconds remaining until pickup for nearby bikes.',
        ),
      ])
    if (duels)
      rows.push([
        tr('交手记忆', 'Race memory'),
        tr(
          'g.points 为站前积分，g.rivals 按对手记录本届累计命中、受击和格挡，g.recent 为最近 6 秒内自己的 8 次交手。guardCooldown 为格挡剩余冷却秒数。',
          'g.points holds pre-stage points, g.rivals counts hits and blocks per opponent across stages, and g.recent lists up to 8 personal contacts from the last 6 seconds. guardCooldown is in seconds.',
        ),
      ])
    if (!app?.match || series?.arsenal)
      rows.push([
        tr('狂野格斗', 'Wild'),
        tr(
          'elbow 肘击、heel 后蹬（只打身后）、pan 平底锅、mallet 充气锤、chair 折叠椅、cone 路锥、glove 弹簧拳套、broom 扫帚、fan 折扇。plunger 皮搋子拉近对手，wrench 扳手扣 20 氮气，fish 咸鱼扣 16 体力。格挡可防住这些效果。',
          'Try elbow, heel (behind only), pan, mallet, chair, cone, glove, broom or fan. Plunger pulls rivals closer, wrench drains 20 nitro and fish drains 16 stamina. A block stops all three effects.',
        ),
      ])
    if (!app?.match || series?.arsenal === 2) rows.push([
      tr('夺械与陷阱', 'Disarms and traps'),
      tr('格挡武器有 40% 概率夺械，0.4 秒后自动还击。折叠椅蓄力 0.8 秒，命中必倒，挥空自减速。路锥反向操舵、皮搋子牵引各 3 秒。平底锅和 flykick 飞踢可撞向邻车或护栏。向后扔 oil 机油桶或 banana 香蕉皮让追车打转。',
      'Blocks can steal weapons (40%) and return the blow after 0.4 s. Chair winds up for 0.8 s, knocks down on hit and slows you on a miss. Cone reverses steering, plunger tethers for 3 s. Pan and flykick push sideways. Drop oil or banana to spin pursuers.'),
    ])
    if(!app?.match || series?.freight) rows.push([
      tr('货运路况','Cargo'),
      tr('贴近水果车可能让水果掉落。对向重卡遇险会鸣笛减速，超车时遭正面重撞才会侧翻。水果会打滑，货桶会撞偏车身，钢卷压中人或车立即退出本站，得 0 分。','Close passes can spill fruit. Oncoming trucks brake and honk. Only a hard frontal collision during a pass can tip one over. Fruit causes skids, drums knock bikes sideways. A steel coil hitting you or your bike ends the stage with zero points.'),
    ])
    rows.push([
      tr('观战', 'Spectating'),
      tr(
        '开启导播可自动跟拍交锋，原速播放时关键时刻会放慢。点击排名锁定车手。在分站积分榜点名场面可回看。',
        'Auto follows duels and slows key moments at 1×. Pick a rider to follow manually. Replay highlights from the stage standings.',
      ),
    ])
    $('rules').innerHTML =
      rows.map(([heading, body]) => `<h4>${heading}</h4>${body}`).join('') +
      '<code translate="no">function decide(g) { return { x: 0, gas: 1, kick: 0, guard: false, boost: false } }</code>'
    $('rules-modal').hidden = false
  }
}

function recap({ clips, rivals, phone, after }, label) {
  const titles = tr(
    {
      flatten:'钢卷二维化',tip:'大运侧翻',spill:'水果洒落',scatter:'撞上货物',
      photo: '冲线决胜',
      mutual: '同时互击',
      counter: '还击',
      fall: '倒地',
      eject: '迎面撞飞',
      pileup: '连环摔车',
      rail: '撞栏摔车',
      crash: '碰撞甩脱',
      knockdown: '受击摔车',
      lead: '夺得领先',
      steal: '格挡夺械', spin: '失控打转',
      kick: '侧踢',
      block: '格挡',
      pass: '超车',
    },
    {
      flatten:'Flattened',tip:'Truck rollover',spill:'Fruit spill',scatter:'Cargo hit',
      photo: 'Photo finish',
      mutual: 'Trading blows',
      counter: 'Counter',
      fall: 'Crash',
      eject: 'Head-on impact',
      pileup: 'Pile-up',
      rail: 'Rail crash',
      crash: 'Collision',
      knockdown: 'Knockdown',
      lead: 'Lead change',
      steal: 'Disarm', spin: 'Spin',
      kick: 'Kick',
      block: 'Block',
      pass: 'Pass',
    },
  )
  const pair = (a, b) => `${label(a)}${b ? ' / ' + label(b) : ''}`
  let moments = clips
    .map(
      ({ kind, t, a, b, move }, i) =>
        `<button data-clip="${i}"><strong>▶ ${moveLabel[move] || titles[kind]}</strong><span>${pair(a, b)}</span><time>${t.toFixed(1)} s</time></button>`,
    )
    .join('')
  if (phone)
    moments += `<button data-phone><strong>▶ ${tr('观众手机视角', 'Fan camera')}</strong><span>${pair(phone.a, phone.b)}</span><time>${phone.t.toFixed(1)} s</time></button>`
  if (after)
    moments += `<button data-after><strong>▶ ${tr('冲线之后', 'After the flag')}</strong><span>${label(after.a)}</span><time>${after.t.toFixed(1)} s</time></button>`
  const rows = rivals
    .map((p) => {
      const [a, b] = p.keys
      const score = (key) => `<td>${p[a][key]} ∶ ${p[b][key]}</td>`
      return `<tr><td>${pair(a, b)}</td>${score('hits')}${score('counters')}${score('passes')}</tr>`
    })
    .join('')
  return (
    (moments ? `<h4>${tr('本站名场面', 'Stage highlights')}</h4><div class="moments">${moments}</div>` : '') +
    (rows
      ? `<details class="duels"><summary>${tr('宿敌统计', 'Rivalries')} · ${rivals.length}</summary>
      <table><thead><tr><th>${tr('交手车手', 'Riders')}</th><th>${tr('命中', 'Hits')}</th><th>${tr('还击', 'Counters')}</th><th>${tr('超车', 'Passes')}</th></tr></thead><tbody>${rows}</tbody></table>
      <small>${tr('还击计入命中，指在被击中后 3 秒内打回同一对手。超车只计双方前后位置互换且各领先过 2 米。', 'Counters are hits returned within 3 s. Passes require each rider to have led the other by 2 m.')}</small></details>`
      : '')
  )
}

export function panels(app) {
  bindModals(app)
  const picker = createModelPicker()
  const usage = createUsageModal({ game: 'moto', seatColors: colors })
  const setup = $('new-modal'),
    history = $('matches-modal')
  const count = $('count'),
    stages = $('stages'),
    seed = $('nm-seed'),
    launch = $('launch')
  count.replaceChildren(...seats.slice(1).map((_, i) => new Option(i + 2, i + 2)))

  function create() {
    const { match, status } = app
    clearLineupUndo()
    const draft = Object.fromEntries(Object.values(match.config.models).map((key, i) => [seats[i], key]))
    $('tour-select').innerHTML = fields(false)
    count.value = String(match.config.seats.length)
    stages.closest('label').hidden = true
    seed.value = String(Math.floor(Math.random() * 1000000))
    const keys = () => seats.slice(0, +count.value)
    const paired = () => $('tour-mode').value === 'team'
    const models = () =>
      Object.fromEntries(
        keys().flatMap((k, i) =>
          paired()
            ? [
                [seats[2 * i], draft[k]],
                [seats[2 * i + 1], draft[k]],
              ]
            : [[k, draft[k]]],
        ),
      )
    function render() {
      const players = keys()
      tourSettings()
      for (const k of players) draft[k] ??= 'local'
      $('choices').innerHTML = lineupRows(players, draft, status, colors)
      for (const b of $('choices').children) {
        const k = b.dataset.pickSeat
        const i = seats.indexOf(k)
        if (paired()) {
          b.querySelector('b').textContent = seats.slice(i * 2, i * 2 + 2).join('·')
          b.style.setProperty('--seat-color', paints[2 * i])
        }
        if (draft[k] === 'local') {
          b.querySelector('strong').textContent = paired()
            ? localNames.slice(i * 2, i * 2 + 2).join(' / ')
            : localNames[i]
          const face = b.querySelector('img,.model-logo')
          if (face) face.remove()
        }
        b.onclick = () =>
          openLineupPicker({
            picker,
            seat: k,
            seats: players,
            draft,
            status,
            render,
            localName: tr('本地策略', 'Local rider'),
            title: tr('选择车手 · ', 'Rider · ') + k,
          })
      }
      const writers = new Set(
        Object.values(models())
          .filter((k) => k !== 'local')
          .map(routeKey),
      ).size
      $('estimate').textContent = writers
        ? tr(
            `${writers} 个模型各写 1 次 · ${stages.value} 站复用`,
            `${writers} submissions · ${stages.value} stage(s)`,
          )
        : tr('本地策略 · 0 次模型调用', 'Offline · No model calls')
      validate()
    }
    function validate() {
      if (!validateLineup(draft, status)) return false
      const selected = keys()
        .map((k) => draft[k])
        .filter((m) => m !== 'local')
        .map(routeKey)
      if (paired() && new Set(selected).size !== selected.length) {
        const error = $('setup-error')
        error.textContent = tr('每个模型只能组建一支车队', 'Each model can enter one team.')
        error.hidden = false
        error.setAttribute('data-validation', '')
        launch.disabled = true
        return false
      }
      return true
    }
    $('setup-error').hidden = true
    function refreshMode() {
      const pairing = paired()
      const old = +count.value || 4
      count.replaceChildren(...Array.from({ length: pairing ? 3 : 7 }, (_, i) => new Option(i + 2, i + 2)))
      count.value = String(Math.min(pairing ? 4 : 8, old))
      $('count-label').textContent = pairing ? tr('车队', 'Teams') : tr('车手', 'Riders')
      render()
    }
    $('tour-mode').onchange = refreshMode
    count.onchange = () => {
      clearLineupUndo()
      render()
    }
    seed.oninput = validate
    launch.onclick = async () => {
      if (!validate()) return
      launch.disabled = true
      launch.setAttribute('aria-busy', 'true')
      try {
        const riders = models()
        const bikes = Object.fromEntries(Object.keys(riders).map((k) => [k, $('tour-bike').value]))
        await api('control', {
          action: 'new',
          seed: seed.valueAsNumber,
          models: riders,
          stages: 1,
          series: { ...tourSettings(), bikes },
        })
        setup.hidden = true
        await app.active()
      } catch (e) {
        $('setup-error').hidden = false
        $('setup-error').textContent = e.message
      } finally {
        launch.removeAttribute('aria-busy')
        launch.disabled = false
      }
    }
    refreshMode()
    setup.hidden = false
  }

  $('btn-new').onclick = create
  $('cup').onclick = () => location.assign('?cup')
  async function strategy(index = app.follow) {
    const { match } = app
    const codes = await api('strategies?id=' + match.id)
    function select(k) {
      for (const b of $('authors').children) b.setAttribute('aria-selected', b.dataset.seat === k)
      $('code').textContent = codes[k] || tr('尚未交卷', 'No submission yet')
    }
    $('authors').replaceChildren(
      ...match.config.seats.map((k) => {
        const b = document.createElement('button')
        b.textContent = k + ' · ' + rider(match, k)
        b.dataset.seat = k
        b.onclick = () => select(k)
        return b
      }),
    )
    select(match.config.seats[index])
    $('thought-modal').hidden = false
  }
  $('strategy').onclick = guard(() => strategy())

  function view(tab) {
    const { status, match } = app
    $('scores-tab').setAttribute('aria-selected', tab === 'scores')
    $('list-tab').setAttribute('aria-selected', tab === 'list')
    const box = $('archive')
    if (tab === 'list') {
      box.innerHTML = status.matches
        .map((m) => {
          const running = m.id === status.id && (status.running || status.busy)
          const cup = m.config.max_turns > 1
          const action = !cup && !m.result && !running && !status.spectator
          const label = running
            ? tr('进行中', 'Racing')
            : m.result
              ? tr('完赛', 'Finished')
              : tr('已暂停', 'Paused')
          const entrants = m.config.seats.map((k) => esc(rider(m, k))).join(' · ')
          return `<div class="record">
          <div><strong>#${m.id}　${esc(m.config.cup_name || raceName(m))}　${m.latest}/${m.config.max_turns}</strong>
          <small>${entrants}</small><small>${new Date(m.created * 1000).toLocaleString()} · ${label} · ${tr('种子', 'Seed')} ${m.seed}</small></div>
          ${cup && !status.spectator ? `<button data-cup="${m.id}">${tr('赛事详情', 'Details')}</button>` : ''}
          ${m.latest ? `<button data-watch="${m.id}">${tr('回放', 'Replay')}</button>` : ''}
          ${action ? `<button data-resume="${m.id}">${tr('继续', 'Resume')}</button>` : ''}
          ${running && !cup && !status.spectator ? `<button data-pause>${tr('本站后暂停', 'Pause after stage')}</button>` : ''}
        </div>`
        })
        .join('')
    } else if (!match.latest) {
      box.textContent = tr('等待首站结算', 'Waiting for the first result')
    } else {
      const f = app.frame
      const board = f.scores.at(-1) || []
      const label = (k) => `<b style="--bike:${colors[teamOf(match, k)]}">${k}</b>${esc(rider(match, k))}`
      const tabs = Array.from(
        { length: match.latest },
        (_, i) =>
          `<button data-turn="${i + 1}" class="${i + 1 === f.turn ? 'active' : ''}">${tr(`第 ${i + 1} 站`, `Stage ${i + 1}`)}</button>`,
      ).join('')
      box.innerHTML = `<h3>#${match.id}　${f.series ? modes[f.series.mode] : raceName(match)}</h3>
        <div class="stages">${tabs}</div>
        ${teamBoard(f.teamStandings, label)}
        ${recap(app.director, label)}
        <div class="stages">${app.director.clips.length > 1 ? `<button data-reel>▶ ${tr('连播集锦', 'Highlight reel')}</button>` : ''}${status.spectator ? '' : `<button data-drive>${tr('挑战本站 · 计时赛', 'Race the ghosts')}</button>`}</div>
        ${pressRoom(f, label)}
        <table><thead><tr><th>${tr('分站名次', 'Place')}</th><th>${tr('命中', 'Hits')}</th><th>${tr('用时', 'Time')}</th><th>${tr('积分', 'Points')}</th></tr></thead>
        <tbody>${board.map((r) => `<tr><td>${r.place}　${label(r.seat)}</td><td>${r.hits}</td><td>${r.out ? r.cause==='coil' ? tr('二维化退赛','Flattened') : tr('淘汰', 'Out') : r.time ? r.time.toFixed(4) + ' s' : esc(r.fault || tr('超时', 'Timeout'))}</td><td>+${r.points}${r.bonus ? ` (★${r.bonus})` : ''}</td></tr>`).join('')}</tbody></table>
        <h4>${f.result ? tr('最终排名', 'Final results') : tr('截至本站', 'Through this stage')}</h4>
        <table><thead><tr><th>${tr('车手', 'Rider')}</th><th>${tr('分站冠军', 'Wins')}</th><th>${tr('累计用时', 'Time')}</th><th>${tr('总分', 'Total')}</th></tr></thead>
        <tbody>${f.standings
          .map((k) => {
            const r = f.riders[k]
            return `<tr><td>${label(k)}</td><td>${r.wins}</td><td>${r.time.toFixed(4)} s</td><td>${r.points}</td></tr>`
          })
          .join('')}</tbody></table>
        <div class="stages"><button data-replay>${tr('重看本站', 'Replay stage')}</button>
        ${f.turn < match.latest ? `<button data-next>${tr('下一站', 'Next stage')}</button>` : ''}</div>`
    }
    history.hidden = false
  }
  $('archive').onclick = guard(async (e) => {
    const b = e.target.closest('button')
    if (!b) return
    const d = b.dataset
    if (d.cup) return location.assign('?cup=' + d.cup)
    if (d.watch) return location.assign(replayLink('moto', d.watch))
    if (d.turn) {
      await app.load(+d.turn, false)
      view('scores')
      return
    }
    if (d.resume || 'pause' in d) {
      await api('control', d.resume ? { action: 'resume', target: +d.resume } : { action: 'pause' })
      history.hidden = true
      return app.active()
    }
    history.hidden = true
    if ('reel' in d) return app.highlight('reel')
    if ('drive' in d) return app.drive()
    if ('phone' in d) return app.highlight('phone')
    if ('after' in d) return app.highlight('after')
    if ('clip' in d) return app.highlight(+d.clip)
    if ('replay' in d) return app.restart()
    await app.load(app.frame.turn + 1, true)
  })
  $('score').onclick = $('scores-tab').onclick = () => view('scores')
  $('btn-matches').onclick = $('list-tab').onclick = guard(async () => {
    app.status = await api('status')
    view('list')
  })
  async function usageData() {
    const { match } = app
    const status = $('mc') ? await api('status') : app.status
    const { rows } = await api('calls?id=' + match.id)
    return {
      match: status.matches.find((m) => m.id === match.id) || match,
      matches: status.matches,
      models: status.models,
      calls: rows,
      refresh: usageData,
      usageOnly: status.spectator,
      loadDetail: status.spectator
        ? null
        : (seq, signal) => api('traces?id=' + match.id + '&seq=' + seq, null, signal),
    }
  }
  $('usage').onclick = guard(async () => usage.open(await usageData()))
  $('retry').onclick = guard(async () => {
    await api('control', { action: 'resume', target: app.match.id })
    await app.active()
  })
  for (const id of ['btn-new', 'cup', 'strategy']) $(id).hidden = app.status.spectator
  if (location.search.includes('replay')) $('home').href = localPath('/games/moto')
  return { results: () => view('scores'), strategy: guard(strategy) }
}
